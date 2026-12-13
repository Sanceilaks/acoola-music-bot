import { describe, expect, test } from "bun:test";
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
  trackId: "track-1",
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
  yandexAuth: overrides.yandexAuth ?? (async () => undefined),
  yandexSearch: overrides.yandexSearch ?? (async () => found("Rick Astley", null)),
  stream:
    overrides.stream ??
    (async () => ({
      ok: true,
      lines: [{ key: "diag.streamStopped" }],
    })),
});

const titles = (report: { steps: { title: UserText }[] }): string[] => report.steps.map((step) => step.title.key);

describe("provider diagnostics", () => {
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

  test("a disabled service is reported and the remaining checks still run", async () => {
    const config = saveProvider(defaultConfig(), { id: "youtube", enabled: false, proxy: "direct" });
    const report = await runDiagnostic(config, "youtube", depsFor());

    expect(report.ok).toBe(false);
    expect(titles(report)[0]).toBe("diag.step.disabled");
    expect(titles(report)).toContain("diag.step.stream");
  });

  test("an empty search does not start streaming and hides thrown secrets", async () => {
    let streamed = false;
    const report = await runDiagnostic(
      defaultConfig(),
      "youtube",
      depsFor({
        youtubeSearch: async () => {
          throw new Error("session secret-token");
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
        youtubeSearch: async () => found("", null),
        stream: async () => {
          streamed = true;

          return { ok: true, lines: [] };
        },
      }),
    );

    expect(report.steps.find((step) => step.title.key === "diag.step.api")?.lines[0]?.key).toBe("youtube.failed");
    expect(JSON.stringify(report)).not.toContain("secret-token");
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
