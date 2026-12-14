import { createDecipheriv, createHmac } from "crypto";
import { userError } from "../i18n/text";
import { directFetch, type ProxyFetch } from "./net/fetch";

// Public desktop-app values from yandex_music.utils.sign_request.
// They sign get-file-info. They are not an account secret.
const FILE_INFO_SIGN_KEY = "kzqU4XhfCaY6B6JTHODeq5";
const FILE_INFO_CLIENT = "YandexMusicDesktopAppWindows/5.95.0";
const FILE_QUALITY = "hq";
const FILE_CODECS = ["mp3", "aac", "he-aac"] as const;

const YANDEX_HOST = /(?:^|\.)yandex\.(?:ru|com|net|kz|by|uz|ua)$/i;

type TrackFile = {
  url: string;
  codec: string | null;
  decryptionKey: string | null;
};

type SignOptions = {
  key?: string;
  timestamp?: number;
};

const assertYandexFileUrl = (raw: string): URL => {
  const url = new URL(raw);

  if (url.protocol !== "https:") {
    throw userError("audio.https");
  }

  if (!YANDEX_HOST.test(url.hostname)) {
    throw userError("audio.host", { host: url.hostname });
  }

  return url;
};

// AES-CTR with a zero counter block. Same as yandex_music.utils.decrypt.decrypt_track.
const createTrackDecipher = (keyHex: string) => {
  const normalized = keyHex.trim();

  if (!/^[0-9a-f]+$/i.test(normalized) || normalized.length % 2 !== 0) {
    throw userError("audio.key");
  }

  const key = Buffer.from(normalized, "hex");

  if (key.length !== 16 && key.length !== 24 && key.length !== 32) {
    throw userError("audio.key");
  }

  return createDecipheriv(`aes-${key.length * 8}-ctr`, key, Buffer.alloc(16, 0));
};

const decryptTrack = (data: Uint8Array, keyHex: string): Buffer => {
  const decipher = createTrackDecipher(keyHex);

  return Buffer.concat([decipher.update(data), decipher.final()]);
};

const getFileInfoSign = (
  trackId: string,
  quality: string,
  codecs: readonly string[],
  transport: string,
  options: SignOptions = {},
): { timestamp: number; value: string } => {
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
  const key = options.key ?? FILE_INFO_SIGN_KEY;
  const message = `${timestamp}${trackId}${quality}${codecs.join("")}${transport}`;
  const value = createHmac("sha256", key).update(message).digest("base64").slice(0, -1);

  return { timestamp, value };
};

const asRecord = (value: unknown): Record<string, unknown> | null => {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  return null;
};

const readDownloadInfo = (payload: unknown): Record<string, unknown> | null => {
  const root = asRecord(payload);

  if (!root) return null;

  const result = asRecord(root.result) ?? root;
  const nested = asRecord(result.downloadInfo) ?? asRecord(result.download_info);

  if (nested) return nested;

  if (typeof result.url === "string" || typeof result.transport === "string") {
    return result;
  }

  return null;
};

const readFileUrl = (info: Record<string, unknown>): string => {
  if (typeof info.url === "string" && info.url.trim()) return info.url.trim();

  const urls = Array.isArray(info.urls) ? info.urls : [];
  const first = urls.find((entry) => typeof entry === "string" && entry.trim());

  if (typeof first === "string") return first.trim();

  throw userError("audio.noUrl");
};

const parseFileInfo = (payload: unknown): TrackFile => {
  const info = readDownloadInfo(payload);

  if (!info) {
    throw userError("audio.fileXml");
  }

  const url = readFileUrl(info);

  assertYandexFileUrl(url);

  const transport = typeof info.transport === "string" ? info.transport : "";
  const key = typeof info.key === "string" ? info.key.trim() : "";
  const codec = typeof info.codec === "string" && info.codec.trim() ? info.codec.trim() : null;

  if (transport === "encraw") {
    if (!key) {
      throw userError("audio.noKey");
    }

    return { url, codec, decryptionKey: key };
  }

  return { url, codec, decryptionKey: null };
};

const requestFileInfo = (
  token: string,
  trackId: string,
  transport: string,
  fetchImpl: ProxyFetch = directFetch,
  signal?: AbortSignal,
): Promise<Response> => {
  const sign = getFileInfoSign(trackId, FILE_QUALITY, FILE_CODECS, transport);
  const url = new URL("/get-file-info", "https://api.music.yandex.net");

  url.searchParams.set("ts", String(sign.timestamp));
  url.searchParams.set("trackId", trackId);
  url.searchParams.set("quality", FILE_QUALITY);
  url.searchParams.set("codecs", FILE_CODECS.join(","));
  url.searchParams.set("transports", transport);
  url.searchParams.set("sign", sign.value);

  return fetchImpl(url, {
    signal,
    headers: {
      Accept: "application/json",
      Authorization: `OAuth ${token}`,
      "X-Yandex-Music-Client": FILE_INFO_CLIENT,
    },
  });
};

const readJson = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    throw userError("audio.fileXml");
  }
};

const fetchTrackFile = async (
  token: string,
  trackId: string,
  fetchImpl: ProxyFetch = directFetch,
  signal?: AbortSignal,
): Promise<TrackFile> => {
  const encraw = await requestFileInfo(token, trackId, "encraw", fetchImpl, signal);

  if (encraw.ok) {
    return parseFileInfo(await readJson(encraw));
  }

  if (encraw.status !== 401 && encraw.status !== 403) {
    throw userError("audio.fileHttp", { status: encraw.status });
  }

  const raw = await requestFileInfo(token, trackId, "raw", fetchImpl, signal);

  if (raw.status === 401 || raw.status === 403) {
    throw userError("auth.rejected");
  }

  if (!raw.ok) {
    throw userError("audio.fileHttp", { status: raw.status });
  }

  return parseFileInfo(await readJson(raw));
};

const downloadTrackBytes = async (
  url: string,
  signal: AbortSignal,
  fetchImpl: ProxyFetch = directFetch,
): Promise<Uint8Array> => {
  assertYandexFileUrl(url);

  const response = await fetchImpl(url, {
    signal,
    headers: { Accept: "*/*" },
  });

  assertYandexFileUrl(response.url || url);

  if (!response.ok) {
    throw userError("audio.downloadHttp", { status: response.status });
  }

  return new Uint8Array(await response.arrayBuffer());
};

export {
  assertYandexFileUrl,
  createTrackDecipher,
  decryptTrack,
  downloadTrackBytes,
  fetchTrackFile,
  FILE_INFO_CLIENT,
  getFileInfoSign,
};
export type { TrackFile };
