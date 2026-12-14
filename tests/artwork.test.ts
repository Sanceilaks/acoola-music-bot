import { afterEach, expect, test } from "bun:test";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { TMusicContext } from "../src/server/context";
import type { PlayerStateSnapshot } from "../src/contract";
import { artworkUrlForTrack, checkedArtworkUrl, clearArtworkCache, serveArtwork } from "../src/server/artwork";
import { defaultConfig } from "../src/server/config/model";
import { replaceConfig } from "../src/server/config/runtime";
import { clearAllChannelStates, getState } from "../src/server/player-state";
import { registerAdminActions } from "../src/server/register-admin";
import { blankTrack } from "../src/server/sources/types";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearArtworkCache();
  clearAllChannelStates();
  replaceConfig(defaultConfig());
});

const callRoute = async (url: string, logger?: Pick<TMusicContext["logger"], "error">) => {
  let status = 0;
  let headers: Record<string, string | number> = {};
  let body: Buffer = Buffer.alloc(0);
  const response = {
    writeHead(code: number, next: Record<string, string | number>) {
      status = code;
      headers = next;
      return this;
    },
    end(value?: Buffer) {
      body = value ?? Buffer.alloc(0);
      return this;
    },
  } as unknown as ServerResponse;

  await serveArtwork({ url } as IncomingMessage, response, logger);
  return { status, headers, body };
};

test("disabled artwork keeps CDN URLs and enabled artwork uses opaque IDs", () => {
  const config = defaultConfig();
  const source = "https://i.scdn.co/image/abc?size=large";
  expect(artworkUrlForTrack(config, "spotify", source)).toBe(source);

  config.globalArtworkProxy = "direct";
  const route = artworkUrlForTrack(config, "spotify", source);
  expect(route).toMatch(/^\/plugins\/yandex-music-bot\/artwork\/[a-f0-9]{48}$/);
  expect(route).not.toContain("scdn.co");
  expect(artworkUrlForTrack(config, "spotify", source)).toBe(route);
  expect(artworkUrlForTrack(config, "spotify", "https://127.0.0.1/private")).toBeNull();
  expect(artworkUrlForTrack(config, "spotify", "http://i.scdn.co/image/abc")).toBeNull();
  expect(artworkUrlForTrack(config, "spotify", "https://i.scdn.co:444/image/abc")).toBeNull();
  expect(artworkUrlForTrack(config, "spotify", "https://user:pass@i.scdn.co/image/abc")).toBeNull();
  expect(checkedArtworkUrl("youtube", "https://i.ytimg.com/vi/abc/hqdefault.jpg")).not.toBeNull();
  expect(checkedArtworkUrl("soundcloud", "https://i1.sndcdn.com/artwork.jpg")).not.toBeNull();
  expect(checkedArtworkUrl("yandex", "https://avatars.yandex.net/get-music-content/a/200x200")).not.toBeNull();
  expect(checkedArtworkUrl("youtube", "https://i.ytimg.com.evil.example/image")).toBeNull();
});

test("concurrent requests share one bounded fetch and cached image", async () => {
  const config = defaultConfig();
  config.globalArtworkProxy = "direct";
  replaceConfig(config);
  const route = artworkUrlForTrack(config, "spotify", "https://i.scdn.co/image/abc")!;
  let calls = 0;
  globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe("https://i.scdn.co/image/abc");
    expect(init?.redirect).toBe("manual");
    expect((init as RequestInit & { proxy?: unknown })?.proxy).toBe(false);
    calls++;
    await Bun.sleep(20);
    return new Response("image-body", { headers: { "Content-Type": "image/png" } });
  }, { preconnect: originalFetch.preconnect });

  const [first, second] = await Promise.all([callRoute(route), callRoute(route)]);
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  expect(first.headers["X-Content-Type-Options"]).toBe("nosniff");
  expect(first.body.toString()).toBe("image-body");
  expect(calls).toBe(1);
  expect((await callRoute(route)).status).toBe(200);
  expect(calls).toBe(1);
  expect((await callRoute("/plugins/yandex-music-bot/artwork/" + "0".repeat(48))).status).toBe(404);
  expect(calls).toBe(1);
});

test("redirects and oversized responses fail without fetching another host", async () => {
  const config = defaultConfig();
  config.globalArtworkProxy = "direct";
  replaceConfig(config);
  const redirect = artworkUrlForTrack(config, "youtube", "https://i.ytimg.com/redirect")!;
  const oversized = artworkUrlForTrack(config, "youtube", "https://i.ytimg.com/oversized")!;
  const requested: string[] = [];
  globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    if (url.endsWith("/redirect")) {
      return new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/latest/meta-data" } });
    }
    return new Response("x".repeat(4 * 1024 * 1024 + 1), { headers: { "Content-Type": "image/png" } });
  }, { preconnect: originalFetch.preconnect });

  expect((await callRoute(redirect)).status).toBe(502);
  expect((await callRoute(oversized)).status).toBe(502);
  expect(requested).toEqual(["https://i.ytimg.com/redirect", "https://i.ytimg.com/oversized"]);
});

test("failed artwork requests log the provider and safe failure reason", async () => {
  const config = defaultConfig();
  config.globalArtworkProxy = "direct";
  replaceConfig(config);
  const networkRoute = artworkUrlForTrack(config, "spotify", "https://i.scdn.co/image/network")!;
  const httpRoute = artworkUrlForTrack(config, "spotify", "https://i.scdn.co/image/forbidden")!;
  const logs: string[] = [];
  const logger = { error: (...parts: unknown[]) => { logs.push(parts.join(" ")); } } as Pick<TMusicContext["logger"], "error">;

  globalThis.fetch = Object.assign(async () => {
    throw Object.assign(new Error("proxy https://user:secret@proxy.example:8080 failed"), {
      cause: { code: "ECONNREFUSED" },
    });
  }, { preconnect: originalFetch.preconnect });
  expect((await callRoute(networkRoute, logger)).status).toBe(502);
  expect(logs[0]).toContain(networkRoute.split("/").at(-1)!.slice(0, 12));
  expect(logs[0]).toContain("spotify i.scdn.co: network ECONNREFUSED");
  expect(logs[0]).not.toContain("proxy.example");
  expect(logs[0]).not.toContain("secret");

  globalThis.fetch = Object.assign(async () => new Response("forbidden", { status: 403 }), {
    preconnect: originalFetch.preconnect,
  });
  expect((await callRoute(httpRoute, logger)).status).toBe(502);
  expect(logs[1]).toContain("spotify i.scdn.co: upstream HTTP 403");
});

test("changing artwork settings invalidates existing artwork IDs", async () => {
  const config = defaultConfig();
  config.globalArtworkProxy = "direct";
  replaceConfig(config);
  const route = artworkUrlForTrack(config, "spotify", "https://i.scdn.co/image/abc")!;
  config.globalArtworkProxy = "disabled";
  replaceConfig(config);
  expect((await callRoute(route)).status).toBe(404);
});

test("image TTL and ID count are bounded", async () => {
  const config = defaultConfig();
  config.globalArtworkProxy = "direct";
  replaceConfig(config);
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  let calls = 0;
  globalThis.fetch = Object.assign(async () => {
    calls++;
    return new Response("image", { headers: { "Content-Type": "image/png" } });
  }, { preconnect: originalFetch.preconnect });

  try {
    const first = artworkUrlForTrack(config, "spotify", "https://i.scdn.co/image/first")!;
    expect((await callRoute(first)).status).toBe(200);
    now += 10 * 60 * 1000 + 1;
    expect((await callRoute(first)).status).toBe(200);
    expect(calls).toBe(2);

    for (let index = 0; index < 256; index++) {
      artworkUrlForTrack(config, "spotify", `https://i.scdn.co/image/${index}`);
    }
    expect((await callRoute(first)).status).toBe(404);
  } finally {
    Date.now = originalNow;
  }
});

test("saving artwork settings refreshes an active thumbnail and stream banner", async () => {
  const channelId = 8172;
  const source = "https://i.scdn.co/image/current";
  const state = getState(channelId);
  state.currentTrack = {
    ...blankTrack({ sourceId: "spotify", trackId: "1", label: "Track", coverUrl: source, durationSeconds: 100, source: "link" }),
    invokerUserId: 1,
  };
  let banner = "";
  const snapshots: PlayerStateSnapshot[] = [];
  state.streamHandle = { update: (options: { bannerUrl?: string }) => { banner = options.bannerUrl ?? ""; } } as typeof state.streamHandle;
  let save: ((invoker: { userId: number }, payload: { bitrate: string; globalProxy: string; globalArtworkProxy: string }) => Promise<unknown>) | undefined;
  const ctx = {
    actions: { register(action: { name: string; executes: unknown }) {
      if (action.name === "saveGeneral") save = action.executes as typeof save;
    } },
    permissions: { userCan: async () => true },
    storage: { set: async () => {} },
    push: { toAll: (update: { channelId: number; player: PlayerStateSnapshot }) => { snapshots.push(update.player); } },
    logger: { error: () => {} },
  } as unknown as TMusicContext;
  registerAdminActions(ctx);

  await save!({ userId: 1 }, { bitrate: "128k", globalProxy: "direct", globalArtworkProxy: "direct" });
  expect(banner).toMatch(/^\/plugins\/yandex-music-bot\/artwork\/[a-f0-9]{48}$/);
  expect(snapshots[0]?.currentThumbnailUrl).toBe(banner);
});
