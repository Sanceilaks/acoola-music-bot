import { describe, expect, test } from "bun:test";
import {
  availability, defaultConfig, deleteStreamer, normalizeConfig, plansFor, publicConfig,
  resolveMetadataStreamerId, saveGeneral, saveProvider, upsertProxy, upsertStreamer,
  resolveStreamerProxy,
} from "../src/server/config/model";
import { checkVolna, openVolna } from "../src/server/net/volna";
import { openTrackAudio, resolveMusic } from "../src/server/sources/registry";

const sourceUrl = "https://open.spotify.com/track/Spotify123";
const yandexUrl = "https://music.yandex.ru/album/10/track/20";

describe("Volna metadata and audio routing", () => {
  test("inherits the global metadata source dynamically and preserves explicit provider choices", () => {
    let config = upsertStreamer(defaultConfig(), { name: "One", kind: "volna", baseUrl: "https://one.example" });
    config = upsertStreamer(config, { name: "Two", kind: "volna", baseUrl: "https://two.example" });
    const [one, two] = config.streamers;
    config = saveGeneral(config, { bitrate: "128k", globalProxy: "direct", globalMetadataStreamerId: one!.id });
    expect(resolveMetadataStreamerId(config, "spotify")).toBe(one!.id);
    expect(availability(config).spotify).toBe(true);
    expect(publicConfig(config).providers.find(({ id }) => id === "spotify")?.available).toBe(true);
    expect(() => deleteStreamer(config, one!.id)).toThrow(/admin\.streamerInUse/);
    config = saveProvider(config, { id: "youtube", enabled: true, proxy: "inherit", metadataStreamerId: null });
    config = saveProvider(config, { id: "soundcloud", enabled: true, proxy: "inherit", metadataStreamerId: one!.id });
    config = saveGeneral(config, { bitrate: "128k", globalProxy: "direct", globalMetadataStreamerId: two!.id });
    config = normalizeConfig(config);
    expect(resolveMetadataStreamerId(config, "spotify")).toBe(two!.id);
    expect(resolveMetadataStreamerId(config, "youtube")).toBeNull();
    expect(resolveMetadataStreamerId(config, "soundcloud")).toBe(one!.id);
    expect(publicConfig(config).globalMetadataStreamerId).toBe(two!.id);
    expect(publicConfig(config).providers.find(({ id }) => id === "spotify")?.metadataStreamerId).toBe("inherit");
    expect(normalizeConfig({ version: 1, providers: { spotify: { metadataStreamerId: null } } }).providers.spotify.metadataStreamerId).toBeNull();
    expect(normalizeConfig({ version: 1 }).providers.spotify.metadataStreamerId).toBe("inherit");
    config = saveProvider(config, { id: "youtube", enabled: true, proxy: "inherit", metadataStreamerId: "inherit" });
    expect(resolveMetadataStreamerId(normalizeConfig(config), "youtube")).toBe(two!.id);
    config = saveGeneral(config, { bitrate: "128k", globalProxy: "direct", globalMetadataStreamerId: null });
    expect(availability(config).spotify).toBe(false);
    expect(() => saveGeneral(config, { bitrate: "128k", globalProxy: "direct", globalMetadataStreamerId: "missing" }))
      .toThrow(/admin\.streamerMissing/);
  });

  test("resolves metadata through the global Volna selection for all four providers", async () => {
    let calls = 0;
    const gateway = Bun.serve({ port: 0, fetch(request) {
      const url = new URL(request.url);
      const mediaUrl = new URL(url.searchParams.get("url")!);
      expect(url.pathname).toBe("/api/v1/metadata");
      calls++;
      const source = mediaUrl.hostname.includes("spotify") ? "spotify"
        : mediaUrl.hostname.includes("soundcloud") ? "soundcloud"
        : mediaUrl.hostname.includes("yandex") ? "yandex-music" : "youtube";
      expect(request.headers.get("X-Yandex-Music-Token")).toBe(source === "yandex-music" ? "listener-secret" : null);
      const id = source === "spotify" ? "Spotify123" : source === "youtube" ? "Video123" : "20";
      return Response.json({ id, source, title: "Title", artist: "Artist", duration_ms: 123000 });
    } });
    try {
      let config = upsertStreamer(defaultConfig(), {
        name: "Gateway", kind: "volna", baseUrl: `http://127.0.0.1:${gateway.port}`, trustYandex: true,
      });
      config = saveProvider(config, { id: "yandex", enabled: true, proxy: "inherit", token: "listener-secret" });
      config = saveGeneral(config, {
        bitrate: "128k", globalProxy: "direct", globalMetadataStreamerId: config.streamers[0]!.id,
      });
      const rows = [
        { provider: "youtube", url: "https://www.youtube.com/watch?v=Video123", id: "Video123" },
        { provider: "soundcloud", url: "https://soundcloud.com/artist/track", id: "20" },
        { provider: "spotify", url: sourceUrl, id: "Spotify123" },
        { provider: "yandex", url: yandexUrl, id: "20" },
      ] as const;
      for (const row of rows) {
        const { tracks } = await resolveMusic(row.url, undefined, { config, bitrate: config.bitrate });
        expect(tracks[0]).toMatchObject({ sourceId: row.provider, trackId: row.id, durationSeconds: 123, label: "Artist — Title" });
      }
      expect(calls).toBe(4);
    } finally {
      gateway.stop(true);
    }
  });

  test("routes real metadata and audio HTTP requests through independent proxies", async () => {
    const paths: string[] = [];
    const gateway = Bun.serve({ port: 0, fetch(request) {
      const path = new URL(request.url).pathname;
      paths.push(path);
      if (path === "/healthz") return new Response("ok");
      return path.endsWith("/metadata")
        ? Response.json({ id: "Spotify123", source: "spotify", title: "Title" })
        : new Response("ID3audio");
    } });
    const proxyCalls = [0, 0];
    const proxies = proxyCalls.map((_, index) => Bun.serve({ port: 0, async fetch(request) {
      proxyCalls[index] = proxyCalls[index]! + 1;
      return fetch(request.url, { headers: request.headers, proxy: false } as RequestInit);
    } }));
    try {
      let config = upsertStreamer(defaultConfig(), {
        name: "Gateway", kind: "volna", baseUrl: `http://127.0.0.1:${gateway.port}`,
      });
      for (const [index, proxy] of proxies.entries()) {
        config = upsertProxy(config, { name: `Proxy ${index}`, url: `http://127.0.0.1:${proxy.port}` });
      }
      const [metadataProxy, audioProxy] = config.proxies;
      const streamerId = config.streamers[0]!.id;
      config = upsertStreamer(config, {
        id: streamerId, name: "Gateway", baseUrl: config.streamers[0]!.baseUrl, proxy: audioProxy!.id,
      });
      config = saveGeneral(config, {
        bitrate: "128k", globalProxy: metadataProxy!.id, globalMetadataStreamerId: streamerId,
      });
      config = saveProvider(config, {
        id: "spotify", enabled: true, proxy: "inherit",
        streaming: [{ mode: "volna", proxy: audioProxy!.id, streamerId }],
      });
      const play = async () => {
        const runtime = { config, bitrate: config.bitrate };
        const { tracks } = await resolveMusic(sourceUrl, undefined, runtime);
        const audio = await openTrackAudio(tracks[0]!, runtime);
        await audio.remove?.();
      };
      await play();
      expect(proxyCalls).toEqual([1, 1]);
      config = saveProvider(config, {
        id: "spotify", enabled: true, proxy: "direct",
        streaming: [{ mode: "volna", proxy: "direct", streamerId }],
      });
      await play();
      expect(proxyCalls).toEqual([1, 1]);
      config = saveProvider(config, { id: "spotify", enabled: true, proxy: audioProxy!.id });
      await play();
      expect(proxyCalls).toEqual([1, 2]);
      expect(paths).toEqual(Array.from({ length: 3 }, () => ["/api/v1/metadata", "/api/v1/stream"]).flat());
      expect(plansFor(normalizeConfig(config), "spotify", sourceUrl)[0]?.proxy).toEqual({ kind: "direct" });
      const connection = config.streamers[0]!;
      expect((await checkVolna(connection, resolveStreamerProxy(config, connection))).ok).toBe(true);
      expect(proxyCalls).toEqual([1, 3]);
    } finally {
      gateway.stop(true);
      proxies.forEach((proxy) => proxy.stop(true));
    }
  });

  test("rejects SOCKS streaming proxies and protects loopback Yandex tokens on the actual request route", async () => {
    let config = upsertStreamer(defaultConfig(), {
      name: "Gateway", kind: "volna", baseUrl: "http://127.0.0.1:8080", trustYandex: true,
    });
    const streamerId = config.streamers[0]!.id;
    config = saveProvider(config, {
      id: "yandex", enabled: true, proxy: "direct", token: "listener-secret", metadataStreamerId: streamerId,
    });
    config = upsertProxy(config, { name: "HTTP", url: "http://proxy.example:8080" });
    const proxy = config.proxies[0]!.id;
    expect(() => saveProvider(config, { id: "yandex", enabled: true, proxy }))
      .toThrow(/admin\.volnaTrustRequired/);
    expect(() => saveProvider(config, {
      id: "yandex", enabled: true, proxy: "direct",
      streaming: [{ mode: "volna", proxy, streamerId }],
    })).toThrow(/admin\.volnaTrustRequired/);
    await expect(openVolna(config.streamers[0]!, {
      kind: "proxy", id: proxy, name: "HTTP", endpoint: "http://proxy.example:8080", protocol: "http",
    }, yandexUrl, new AbortController().signal, new AbortController().signal, "listener-secret"))
      .rejects.toMatchObject({ userKey: "admin.volnaTrustRequired" });
    config = upsertProxy(config, { name: "SOCKS", url: "socks5://proxy.example:1080" });
    expect(() => saveProvider(config, {
      id: "youtube", enabled: true, proxy: "direct",
      streaming: [{ mode: "volna", proxy: config.proxies[1]!.id, streamerId }],
    })).toThrow(/admin\.proxyTransport/);
  });
});
