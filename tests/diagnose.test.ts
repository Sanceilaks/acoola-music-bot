import { describe, expect, test } from "bun:test";
import { technicalDetail } from "../src/server/net/error-detail";
import { runDiagnostic } from "../src/server/admin/diagnose";
import type { UserText } from "../src/contract";
import { defaultConfig, saveProvider, upsertProxy, type StoredConfig } from "../src/server/config/model";
import { userError } from "../src/i18n/text";

type Found = {
  count: number;
  title: string;
  mediaUrl: string | null;
  trackId: string | null;
};

const found = (title: string, mediaUrl: string | null = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"): Found => ({
  count: 1,
  title,
  mediaUrl,
    trackId: null,
});

const connection = async (): Promise<{ ok: boolean; lines: UserText[] }> => ({
  ok: true,
  lines: [
    { key: "diag.viaProxy", params: { name: "Home" } },
    { key: "admin.testExitIp", params: { ip: "203.0.113.8" } },
  ],
});

const depsFor = (
  overrides: {
    youtubeSearch?: (config: StoredConfig) => Promise<Found>;
    spotifyAuth?: (config: StoredConfig) => Promise<void>;
    spotifySearch?: (config: StoredConfig) => Promise<Found>;
    soundcloudSearch?: (config: StoredConfig) => Promise<Found>;
    yandexAuth?: (config: StoredConfig) => Promise<void>;
    yandexSearch?: (config: StoredConfig) => Promise<Found>;
    stream?: (config: StoredConfig, provider: string, found: Found) => Promise<{ ok: boolean; lines: UserText[] }>;
    connection?: typeof connection;
  } = {},
) => ({
  connection: overrides.connection ?? connection,
  youtubeSearch: overrides.youtubeSearch ?? (async () => found("Rick Astley")),
  spotifyAuth: overrides.spotifyAuth ?? (async () => undefined),
  spotifySearch: overrides.spotifySearch ?? (async () => found("Rick Astley", null)),
  soundcloudSearch: overrides.soundcloudSearch ?? (async () => found("Flickermood", "https://soundcloud.com/forss/flickermood")),
  yandexAuth: overrides.yandexAuth ?? (async () => undefined),
  yandexSearch: overrides.yandexSearch ?? (async () => ({ ...found("Rick Astley", null), trackId: "track-1" })),
  stream:
    overrides.stream ??
    (async () => ({
      ok: true,
      lines: [{ key: "diag.streamStopped" }],
    })),
});

const titles = (report: { steps: { title: UserText }[] }): string[] => report.steps.map((step) => step.title.key);

describe("provider diagnostics", () => {
  test("technical failures keep the error and hide credentials", () => {
    const refused = technicalDetail(
      Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), {
        code: "ECONNREFUSED",
        address: "127.0.0.1",
        port: 443,
      }),
    );
    const secret = technicalDetail(new Error("Authorization: Bearer secret-token https://user:secret-token@proxy.example/path"));

    expect(refused).toContain("ECONNREFUSED");
    expect(refused).toContain("127.0.0.1:443");
    expect(secret).not.toContain("secret-token");
    expect(secret).toContain("[redacted]");
  });

  test("one run checks youtube search and then youtube streaming", async () => {
    const seen: string[] = [];
    const report = await runDiagnostic(
      defaultConfig(),
      "youtube",
      depsFor({
        stream: async (_config, provider) => {
          seen.push(provider);

          return { ok: true, lines: [{ key: "diag.streamStopped" }] };
        },
      }),
    );

    expect(titles(report)).toEqual(["diag.step.connection", "diag.step.api", "diag.step.stream"]);
    expect(seen).toEqual(["youtube"]);
    expect(report.ok).toBe(true);
    expect(report.steps[0]?.lines[1]).toEqual({ key: "admin.testExitIp", params: { ip: "203.0.113.8" } });
    expect(report.steps[2]?.lines.at(-1)?.key).toBe("diag.streamStopped");
  });

  test("spotify uses its own proxy, then youtube's proxy, then its streaming entries", async () => {
    const stored = upsertProxy(defaultConfig(), { name: "Home", url: "http://127.0.0.1:8080" });
    const proxyId = stored.proxies[0]!.id;
    const config = saveProvider(stored, {
      id: "spotify",
      enabled: true,
      proxy: proxyId,
    });
    const streamed: string[] = [];
    const report = await runDiagnostic(
      config,
      "spotify",
      depsFor({
        stream: async (_config, provider) => {
          streamed.push(provider);

          return { ok: true, lines: [{ key: "diag.streamStopped" }] };
        },
      }),
    );

    expect(titles(report)).toEqual([
      "diag.step.connection",
      "diag.step.auth",
      "diag.step.api",
      "diag.step.match",
      "diag.step.stream",
    ]);
    expect(report.steps[2]?.lines[0]).toEqual({ key: "diag.viaProxy", params: { name: "Home" } });
    expect(report.steps[3]?.lines[0]).toEqual({ key: "diag.viaDirect" });
    expect(report.steps[4]?.lines[0]).toEqual({ key: "diag.entryYtdlpProxy", params: { proxy: "Home" } });
    expect(streamed).toEqual(["spotify"]);
  });

  test("yandex checks auth, search, and a native download", async () => {
    const report = await runDiagnostic(defaultConfig(), "yandex", depsFor());

    expect(titles(report)).toEqual([
      "diag.step.connection",
      "diag.step.auth",
      "diag.step.api",
      "diag.step.stream",
    ]);
    expect(report.steps[3]?.lines.at(-1)?.key).toBe("diag.streamStopped");
  });

  test("soundcloud searches without auth and streams the found track", async () => {
    const streamed: string[] = [];
    const report = await runDiagnostic(defaultConfig(), "soundcloud", depsFor({
      stream: async (_config, provider) => {
        streamed.push(provider);

        return { ok: true, lines: [{ key: "diag.streamStopped" }] };
      },
    }));

    expect(titles(report)).toEqual(["diag.step.connection", "diag.step.api", "diag.step.stream"]);
    expect(streamed).toEqual(["soundcloud"]);
    expect(report.ok).toBe(true);
  });

  test("a disabled service is reported and the remaining checks still run", async () => {
    const config = saveProvider(defaultConfig(), { id: "youtube", enabled: false, proxy: "direct" });
    const report = await runDiagnostic(config, "youtube", depsFor());

    expect(report.ok).toBe(false);
    expect(titles(report)[0]).toBe("diag.step.disabled");
    expect(titles(report)).toContain("diag.step.stream");
  });

  test("an empty search does not start streaming and reports the technical error", async () => {
    let streamed = false;
    const report = await runDiagnostic(
      defaultConfig(),
      "youtube",
      depsFor({
        youtubeSearch: async () => {
          throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), { code: "ECONNREFUSED" });
        },
        stream: async () => {
          streamed = true;

          return { ok: true, lines: [{ key: "diag.streamStopped" }] };
        },
      }),
    );
    const empty = await runDiagnostic(
      defaultConfig(),
      "spotify",
      depsFor({
        spotifySearch: async () => ({ count: 0, title: "", mediaUrl: null, trackId: null }),
        stream: async () => {
          streamed = true;

          return { ok: true, lines: [] };
        },
      }),
    );

    const api = report.steps.find((step) => step.title.key === "diag.step.api");

    expect(api?.lines[0]).toEqual({
      key: "diag.detail",
      params: { detail: "ECONNREFUSED connect ECONNREFUSED 127.0.0.1:443" },
    });
    expect(JSON.stringify(report)).not.toContain("youtube.failed");
    expect(empty.steps.at(-1)?.lines[0]?.key).toBe("diag.skippedNoMedia");
    expect(streamed).toBe(false);
  });

  test("a streaming failure keeps the entry list and explains each reason", async () => {
    const report = await runDiagnostic(
      defaultConfig(),
      "youtube",
      depsFor({
        stream: async () => {
          throw userError("stream.allFailed", { reasons: "stream.timeout, stream.ytdlpMissing" });
        },
      }),
    );
    const stream = report.steps.at(-1);

    expect(stream?.ok).toBe(false);
    expect(stream?.lines.map((line) => line.key)).toEqual([
      "diag.entryYtdlpDirect",
      "stream.timeout",
      "stream.ytdlpMissing",
    ]);
  });
});
