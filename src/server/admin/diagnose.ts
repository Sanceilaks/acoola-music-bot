import { UnauthorizedError } from "ya-music-api-ts-lib";
import { text, userError, userKey, type MessageParams, type UserText } from "../../i18n/text";
import {
  plansFor,
  resolveMetadataProxy,
  type EffectiveProxy,
  type MusicProviderId,
  type StoredConfig,
  type StreamingPlan,
} from "../config/model";
import { createFetch, proxiedFetch } from "../net/fetch";
import { searchSongItems } from "../sources/youtube";
import { spotifyClient } from "../sources/spotify";
import { assertYandexUrl, createClient, resolveAudioUrl, searchTrack } from "../yandex";
import { openProviderAudio } from "../stream/deliver";
import { parseExitIp } from "./checks";

const SAMPLE_QUERY = "never gonna give you up";
const STREAM_SAMPLE_MS = 3_000;
const EXIT_IP_URL = "https://api.ipify.org";

type Found = {
  count: number;
  title: string;
  mediaUrl: string | null;
  trackId: string | null;
};

type StepOutcome = {
  ok: boolean;
  lines: UserText[];
};

type DiagnosticStep = {
  ok: boolean;
  title: UserText;
  lines: UserText[];
};

type DiagnosticReport = {
  ok: boolean;
  steps: DiagnosticStep[];
};

type DiagnosticDeps = {
  connection: (config: StoredConfig, provider: MusicProviderId) => Promise<StepOutcome>;
  youtubeSearch: (config: StoredConfig) => Promise<Found>;
  spotifyAuth: (config: StoredConfig) => Promise<void>;
  spotifySearch: (config: StoredConfig) => Promise<Found>;
  yandexAuth: (config: StoredConfig) => Promise<void>;
  yandexSearch: (config: StoredConfig) => Promise<Found>;
  stream: (config: StoredConfig, provider: MusicProviderId, found: Found) => Promise<StepOutcome>;
};

const statusOf = (error: unknown): number | null => {
  if (!error || typeof error !== "object" || !("status" in error)) return null;

  return typeof error.status === "number" ? error.status : null;
};

const paramsOf = (error: unknown): MessageParams | undefined =>
  error && typeof error === "object" && "userParams" in error
    ? (error as { userParams?: MessageParams }).userParams
    : undefined;

const failureLines = (error: unknown, provider: MusicProviderId): UserText[] => {
  const key = userKey(error);

  if (key === "stream.allFailed") {
    const reasons = String(paramsOf(error)?.reasons ?? "")
      .split(",")
      .map((reason) => reason.trim())
      .filter(Boolean);

    return reasons.length > 0 ? reasons.map((reason) => text(reason)) : [text("diag.failed")];
  }

  if (key) return [text(key, paramsOf(error))];
  if (error instanceof UnauthorizedError) return [text("auth.rejected")];

  const status = statusOf(error);

  if (provider === "spotify" && (status === 401 || status === 403)) return [text("spotify.forbidden")];
  if (provider === "spotify" && status === 404) return [text("spotify.missing")];
  if (status) return [text("diag.http", { status })];
  if (provider === "youtube") return [text("youtube.failed")];
  if (provider === "spotify") return [text("spotify.failed")];

  return [text("diag.failed")];
};

const routeLine = (proxy: EffectiveProxy): UserText =>
  proxy.kind === "direct" ? text("diag.viaDirect") : text("diag.viaProxy", { name: proxy.name });

const entryLine = (config: StoredConfig, provider: "youtube" | "spotify", plan: StreamingPlan): UserText => {
  const saved = config.providers[provider].streaming?.find((entry) => entry.id === plan.id) ?? null;
  const streamer = saved?.streamerId
    ? config.streamers.find((item) => item.id === saved.streamerId)
    : null;
  const proxy = plan.proxy.kind === "proxy" ? plan.proxy.name : null;

  if (plan.mode === "ydls") {
    const name = streamer?.name || "YDLS";

    return proxy
      ? text("diag.entryYdlsProxy", { name, proxy })
      : text("diag.entryYdlsDirect", { name });
  }

  return proxy ? text("diag.entryYtdlpProxy", { proxy }) : text("diag.entryYtdlpDirect");
};

const describeFound = (proxy: EffectiveProxy, found: Found): StepOutcome => {
  const lines = [routeLine(proxy)];

  if (found.count <= 0) {
    lines.push(text("diag.apiEmpty"));

    return { ok: false, lines };
  }

  lines.push(text("diag.apiOk", { count: found.count, title: found.title || "—" }));

  return { ok: true, lines };
};

const readFor = async (stream: ReadableStream<Uint8Array>, ms: number): Promise<number> => {
  const reader = stream.getReader();
  const deadline = Date.now() + ms;
  let bytes = 0;

  try {
    while (Date.now() < deadline) {
      const remaining = Math.max(1, deadline - Date.now());
      const result = await new Promise<
        | { kind: "timeout" }
        | { kind: "chunk"; chunk: Awaited<ReturnType<typeof reader.read>> }
        | { kind: "error"; error: unknown }
      >((resolve) => {
        const timer = setTimeout(() => resolve({ kind: "timeout" }), remaining);

        reader.read().then(
          (chunk) => {
            clearTimeout(timer);
            resolve({ kind: "chunk", chunk });
          },
          (error: unknown) => {
            clearTimeout(timer);
            resolve({ kind: "error", error });
          },
        );
      });

      if (result.kind === "timeout") break;
      if (result.kind === "error") throw result.error;
      if (result.chunk.done) break;

      bytes += result.chunk.value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  return bytes;
};

const requireSpotifyCredentials = (config: StoredConfig): void => {
  const provider = config.providers.spotify;

  if (!provider.clientId.trim() || !provider.clientSecret.trim()) throw userError("spotify.credentials");
};

const liveDeps = (): DiagnosticDeps => ({
  connection: async (config, provider) => {
    const proxy = resolveMetadataProxy(config, provider);
    const route = routeLine(proxy);

    if (proxy.kind === "proxy" && proxy.protocol !== "http" && proxy.protocol !== "https") {
      return { ok: false, lines: [route, text("admin.proxyTransport")] };
    }

    try {
      const response = await proxiedFetch(proxy, EXIT_IP_URL, { signal: AbortSignal.timeout(8_000) });
      const ip = parseExitIp((await response.text()).slice(0, 64));

      if (!response.ok) return { ok: false, lines: [route, text("diag.http", { status: response.status })] };
      if (!ip) return { ok: false, lines: [route, text("diag.exitUnexpected")] };

      return { ok: true, lines: [route, text("admin.testExitIp", { ip })] };
    } catch {
      return { ok: false, lines: [route, text("diag.unreachable")] };
    }
  },
  youtubeSearch: async (config) => {
    const songs = await searchSongItems(config, SAMPLE_QUERY);
    const first = songs[0];

    return {
      count: songs.length,
      title: first?.recording.title ?? "",
      mediaUrl: first ? `https://www.youtube.com/watch?v=${first.id}` : null,
      trackId: first?.id ?? null,
    };
  },
  spotifyAuth: async (config) => {
    requireSpotifyCredentials(config);

    const authenticated = await spotifyClient(config).authenticate();

    if (!authenticated.authenticated) throw userError("spotify.forbidden");
  },
  spotifySearch: async (config) => {
    requireSpotifyCredentials(config);

    const found = await spotifyClient(config).search(SAMPLE_QUERY, ["track"], undefined, 5);
    const items = found.tracks.items.filter((item) => item.id);
    const first = items[0];

    return {
      count: items.length,
      title: first?.name ?? "",
      mediaUrl: null,
      trackId: first?.id ?? null,
    };
  },
  yandexAuth: async (config) => {
    const token = config.providers.yandex.token.trim();

    if (!token) throw userError("auth.missing");

    await createClient(token, createFetch(resolveMetadataProxy(config, "yandex"))).account.status();
  },
  yandexSearch: async (config) => {
    const token = config.providers.yandex.token.trim();

    if (!token) throw userError("auth.missing");

    const fetchImpl = createFetch(resolveMetadataProxy(config, "yandex"));
    const track = await searchTrack(createClient(token, fetchImpl), SAMPLE_QUERY);

    return { count: 1, title: track.label, mediaUrl: null, trackId: track.trackId };
  },
  stream: async (config, provider, found) => {
    if (provider === "yandex") {
      const token = config.providers.yandex.token.trim();

      if (!token || !found.trackId) throw userError("diag.skippedNoMedia");

      const fetchImpl = createFetch(resolveMetadataProxy(config, "yandex"));
      const audio = await resolveAudioUrl(createClient(token, fetchImpl), token, found.trackId, fetchImpl);

      assertYandexUrl(audio.url);

      const response = await fetchImpl(audio.url, {
        signal: AbortSignal.timeout(15_000),
        headers: { Accept: "*/*" },
      });

      assertYandexUrl(response.url || audio.url);

      try {
        if (!response.ok || !response.body) throw userError("audio.downloadHttp", { status: response.status });

        const bytes = await readFor(response.body, STREAM_SAMPLE_MS);

        if (bytes <= 0) throw userError("diag.streamEmpty");

        return { ok: true, lines: [text("diag.yandexStopped")] };
      } finally {
        await response.body?.cancel().catch(() => undefined);
      }
    }

    if (!found.mediaUrl) throw userError("diag.skippedNoMedia");

    const audio = await openProviderAudio(
      config,
      provider,
      found.mediaUrl,
      AbortSignal.timeout(20_000),
    );

    try {
      const bytes = audio.body ? await readFor(audio.body.stream, STREAM_SAMPLE_MS) : 0;

      if (bytes <= 0) throw userError("diag.streamEmpty");

      return { ok: true, lines: [text("diag.streamStopped")] };
    } finally {
      audio.body?.cancel();
      await audio.remove?.().catch(() => undefined);
    }
  },
});

const pushFailure = (
  steps: DiagnosticStep[],
  title: string,
  error: unknown,
  provider: MusicProviderId,
): void => {
  steps.push({ ok: false, title: text(title), lines: failureLines(error, provider) });
};

const runDiagnostic = async (
  config: StoredConfig,
  provider: MusicProviderId,
  deps: DiagnosticDeps = liveDeps(),
): Promise<DiagnosticReport> => {
  const steps: DiagnosticStep[] = [];

  if (!config.providers[provider].enabled) {
    steps.push({ ok: false, title: text("diag.step.disabled"), lines: [text("diag.disabled")] });
  }

  try {
    const connection = await deps.connection(config, provider);

    steps.push({ ok: connection.ok, title: text("diag.step.connection"), lines: connection.lines });
  } catch (error) {
    pushFailure(steps, "diag.step.connection", error, provider);
  }

  const search = async (
    title: string,
    routeProvider: MusicProviderId,
    load: () => Promise<Found>,
  ): Promise<Found | null> => {
    try {
      const found = await load();
      const outcome = describeFound(resolveMetadataProxy(config, routeProvider), found);

      steps.push({ ok: outcome.ok, title: text(title), lines: outcome.lines });

      return outcome.ok ? found : null;
    } catch (error) {
      pushFailure(steps, title, error, routeProvider);

      return null;
    }
  };

  let playable: Found | null = null;

  if (provider === "youtube") {
    playable = await search("diag.step.api", "youtube", () => deps.youtubeSearch(config));
  } else if (provider === "spotify") {
    try {
      await deps.spotifyAuth(config);
      steps.push({
        ok: true,
        title: text("diag.step.auth"),
        lines: [routeLine(resolveMetadataProxy(config, "spotify")), text("diag.spotifyAuth")],
      });
    } catch (error) {
      pushFailure(steps, "diag.step.auth", error, "spotify");
    }

    await search("diag.step.api", "spotify", () => deps.spotifySearch(config));
    playable = await search("diag.step.match", "youtube", () => deps.youtubeSearch(config));
  } else {
    try {
      await deps.yandexAuth(config);
      steps.push({
        ok: true,
        title: text("diag.step.auth"),
        lines: [routeLine(resolveMetadataProxy(config, "yandex")), text("diag.yandexAuth")],
      });
    } catch (error) {
      pushFailure(steps, "diag.step.auth", error, "yandex");
    }

    playable = await search("diag.step.api", "yandex", () => deps.yandexSearch(config));
  }

  try {
    if (provider === "yandex") {
      if (!playable?.trackId) {
        steps.push({ ok: false, title: text("diag.step.stream"), lines: [text("diag.skippedNoMedia")] });
      } else {
        const route = routeLine(resolveMetadataProxy(config, "yandex"));

        try {
          const outcome = await deps.stream(config, provider, playable);

          steps.push({ ok: outcome.ok, title: text("diag.step.stream"), lines: [route, ...outcome.lines] });
        } catch (error) {
          steps.push({
            ok: false,
            title: text("diag.step.stream"),
            lines: [route, ...failureLines(error, provider)],
          });
        }
      }
    } else if (!playable?.mediaUrl) {
      steps.push({ ok: false, title: text("diag.step.stream"), lines: [text("diag.skippedNoMedia")] });
    } else {
      const plans = plansFor(config, provider, playable.mediaUrl);
      const described = plans.map((plan) => entryLine(config, provider, plan));

      if (plans.length === 0) {
        steps.push({ ok: false, title: text("diag.step.stream"), lines: [text("stream.none")] });
      } else {
        try {
          const outcome = await deps.stream(config, provider, playable);

          steps.push({
            ok: outcome.ok,
            title: text("diag.step.stream"),
            lines: [...described, ...outcome.lines],
          });
        } catch (error) {
          steps.push({
            ok: false,
            title: text("diag.step.stream"),
            lines: [...described, ...failureLines(error, provider)],
          });
        }
      }
    }
  } catch (error) {
    pushFailure(steps, "diag.step.stream", error, provider);
  }

  return { ok: steps.every((step) => step.ok), steps };
};

export { runDiagnostic };
export type { DiagnosticReport, DiagnosticStep };
