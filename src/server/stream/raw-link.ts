import { plansFor, type EffectiveProxy, type MusicProviderId, type StoredConfig } from "../config/model";
import { userError } from "../../i18n/text";
import { createFetch } from "../net/fetch";
import { probeAudio } from "./probe";
import { failureLine, routeLabel, type StreamLog } from "./label";
import { firstAudio } from "./race";
import type { AudioStreamInput, ResolvedAudio } from "../sources/types";

const START_TIMEOUT_MS = 20_000;
const HLS_PREVIEW_BYTES = 256;

type RawLinkAudio = {
  url: string;
  protocol: "http" | "hls" | "unknown";
  headers?: Record<string, string>;
  decryptionKey?: string | null;
  preview?: boolean;
  codec?: string | null;
};

type RawLinkResolver = (
  proxy: EffectiveProxy,
  signal: AbortSignal,
) => Promise<RawLinkAudio>;

type RawAudioWin = {
  id: string;
  stream: ReadableStream<Uint8Array>;
  cancel: () => void;
  codec: string | null;
  audio: ResolvedAudio;
};

const safeHeaders = (headers: Record<string, string> | undefined): Record<string, string> =>
  Object.fromEntries(
    Object.entries(headers ?? {})
      .filter(([name, value]) =>
        /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) &&
        !["host", "content-length", "connection", "transfer-encoding", "keep-alive", "upgrade"].includes(name.toLowerCase()) &&
        !/[\r\n]/.test(value) &&
        value.length <= 4096,
      )
      .map(([name, value]) => [name, value]),
  );

const isHls = (audio: RawLinkAudio): boolean =>
  audio.protocol === "hls" || /\.m3u8(?:[?#]|$)/i.test(audio.url);

const assertHlsPlaylist = async (
  audio: RawLinkAudio,
  proxy: EffectiveProxy,
  signal: AbortSignal,
): Promise<void> => {
  const response = await createFetch(proxy)(audio.url, {
    signal,
    redirect: "follow",
    headers: { Accept: "application/vnd.apple.mpegurl, audio/mpegurl, */*", ...safeHeaders(audio.headers) },
  });

  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    throw userError("stream.invalid", { detail: `HTTP ${response.status}` });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let head = "";

  try {
    while (head.length < HLS_PREVIEW_BYTES) {
      const { done, value } = await reader.read();

      if (done || !value) break;

      head += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  if (!/^#EXTM3U/m.test(head)) throw userError("stream.invalid", { detail: "HLS playlist rejected" });
};

const resolved = (
  audio: RawLinkAudio,
  proxy: EffectiveProxy,
  body: ResolvedAudio["body"],
  resolve: RawLinkResolver,
): ResolvedAudio => {
  const streamInput: AudioStreamInput | null = isHls(audio)
    ? { kind: "hls", headers: safeHeaders(audio.headers), proxy }
    : null;

  return {
    url: audio.url,
    preview: audio.preview === true,
    decryptionKey: audio.decryptionKey ?? null,
    codec: audio.codec ?? null,
    route: routeLabel("Raw link", proxy),
    remove: body ? async () => body.cancel() : null,
    body,
    streamInput,
    fetchImpl: createFetch(proxy),
    reopen: (next) => openRawLinkPlan(proxy, resolve, next),
  };
};

const openRawLinkPlan = async (
  proxy: EffectiveProxy,
  resolve: RawLinkResolver,
  signal: AbortSignal,
): Promise<ResolvedAudio> => {
  const deadline = AbortSignal.timeout(START_TIMEOUT_MS);
  const audio = await resolve(proxy, AbortSignal.any([signal, deadline]));

  if (deadline.aborted && !signal.aborted) throw userError("stream.timeout");

  if (audio.decryptionKey) return resolved(audio, proxy, null, resolve);

  if (isHls(audio)) {
    await assertHlsPlaylist(audio, proxy, AbortSignal.any([signal, deadline]));

    return resolved(audio, proxy, null, resolve);
  }

  const response = await createFetch(proxy)(audio.url, {
    signal,
    redirect: "follow",
    headers: { Accept: "*/*", ...safeHeaders(audio.headers) },
  });

  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    throw userError("stream.invalid", { detail: `HTTP ${response.status}` });
  }

  const body = await probeAudio(response.body, signal);

  return resolved(audio, proxy, body, resolve);
};

const openRawLinkAudio = async (
  config: StoredConfig,
  provider: MusicProviderId,
  resolve: RawLinkResolver,
  signal: AbortSignal,
  log?: StreamLog,
): Promise<ResolvedAudio> => {
  const plans = plansFor(config, provider, "").filter((plan) => plan.mode === "raw-link");

  if (plans.length === 0) throw userError("stream.none");

  const labels = new Map(plans.map((plan) => [plan.id, plan.proxy.kind === "direct" ? "Raw link directly" : `Raw link through proxy ${plan.proxy.name}`]));
  const winner = await firstAudio(
    plans.map((plan) => ({
      id: plan.id,
      start: async (child) => {
        const audio = await openRawLinkPlan(plan.proxy, resolve, child);

        return {
          id: plan.id,
          stream: audio.body?.stream ?? new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }),
          cancel: () => { void audio.remove?.(); },
          codec: audio.codec,
          audio,
        };
      },
    })),
    signal,
    {
      failed: (id, error) => {
        log?.error(`Streaming option failed: ${labels.get(id) ?? id}`, failureLine(error));
      },
    },
  );

  return (winner as RawAudioWin).audio;
};

export { openRawLinkPlan, openRawLinkAudio };
export type { RawLinkAudio, RawLinkResolver };
