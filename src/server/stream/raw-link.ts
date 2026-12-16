import type { EffectiveProxy } from "../config/model";
import { userError } from "../../i18n/text";
import { createFetch } from "../net/fetch";
import { probeAudio } from "./probe";
import { routeLabel } from "./label";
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
    reopen: (next) => openRawLinkPlan(proxy, resolve, AbortSignal.any([next, AbortSignal.timeout(START_TIMEOUT_MS)]), next),
  };
};

const openRawLinkPlan = async (
  proxy: EffectiveProxy,
  resolve: RawLinkResolver,
  startup: AbortSignal,
  lifetime: AbortSignal = startup,
): Promise<ResolvedAudio> => {
  const audio = await resolve(proxy, startup);
  startup.throwIfAborted();

  if (audio.decryptionKey) return resolved(audio, proxy, null, resolve);

  if (isHls(audio)) {
    await assertHlsPlaylist(audio, proxy, startup);
    return resolved(audio, proxy, null, resolve);
  }

  const request = new AbortController();
  const cancel = (): void => {
    lifetime.removeEventListener("abort", cancel);
    request.abort();
  };
  startup.addEventListener("abort", cancel, { once: true });
  try {
    const response = await createFetch(proxy)(audio.url, {
      signal: request.signal,
      redirect: "follow",
      headers: { Accept: "*/*", ...safeHeaders(audio.headers) },
    });

    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw userError("stream.invalid", { detail: `HTTP ${response.status}` });
    }

    const body = await probeAudio(response.body, request.signal);
    startup.throwIfAborted();
    lifetime.addEventListener("abort", cancel, { once: true });
    return resolved(audio, proxy, {
      stream: body.stream,
      cancel: () => { body.cancel(); cancel(); },
    }, resolve);
  } catch (error) {
    cancel();
    throw error;
  } finally {
    startup.removeEventListener("abort", cancel);
  }
};

export { openRawLinkPlan };
export type { RawLinkAudio, RawLinkResolver };
