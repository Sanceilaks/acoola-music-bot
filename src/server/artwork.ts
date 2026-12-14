import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { TMusicContext } from "./context";
import { resolveArtworkProxy, type MusicProviderId, type StoredConfig } from "./config/model";
import { getConfig } from "./config/runtime";
import { createFetch, proxyKey } from "./net/fetch";

const ROUTE_PREFIX = "/plugins/yandex-music-bot/artwork/";
const MAX_ENTRIES = 256;
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IN_FLIGHT = 8;
const ID_TTL_MS = 24 * 60 * 60 * 1000;
const IMAGE_TTL_MS = 10 * 60 * 1000;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);

type Image = { bytes: Buffer; type: string };
class ArtworkFailure extends Error {}

const failureDetail = (error: unknown): string => {
  if (error instanceof ArtworkFailure) return error.message;

  let current: unknown = error;
  for (let depth = 0; depth < 3 && current && typeof current === "object"; depth++) {
    const record = current as { name?: unknown; code?: unknown; status?: unknown; cause?: unknown };
    if (record.name === "TimeoutError" || record.name === "AbortError") return "request timed out or was cancelled";
    if (typeof record.status === "number" && record.status >= 100 && record.status <= 599) {
      return `network HTTP ${record.status}`;
    }
    if (typeof record.code === "string" && /^[A-Z][A-Z0-9_]{1,39}$/.test(record.code)) {
      return `network ${record.code}`;
    }
    current = record.cause;
  }

  return "network or response read failed";
};

type Entry = {
  id: string;
  key: string;
  provider: MusicProviderId;
  sourceUrl: string;
  routeKey: string;
  expiresAt: number;
  image: Image | null;
  imageExpiresAt: number;
  pending: Promise<Image> | null;
  abort: AbortController | null;
};

const byId = new Map<string, Entry>();
const byKey = new Map<string, Entry>();
let cachedBytes = 0;
let inFlight = 0;

const allowedHost = (provider: MusicProviderId, host: string): boolean => {
  if (provider === "youtube") {
    return host === "img.youtube.com" || host.endsWith(".ytimg.com") ||
      host === "lh3.googleusercontent.com" || host === "yt3.googleusercontent.com" || host === "yt3.ggpht.com";
  }
  if (provider === "spotify") {
    return host === "i.scdn.co" || host === "mosaic.scdn.co" || host === "image-cdn-ak.spotifycdn.com";
  }
  if (provider === "soundcloud") return host.endsWith(".sndcdn.com");

  return host === "avatars.yandex.net" || host === "avatars.mds.yandex.net";
};

const checkedArtworkUrl = (provider: MusicProviderId, raw: string): URL | null => {
  if (raw.length > 4096) return null;
  try {
    const url = new URL(raw);

    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
    if (!allowedHost(provider, url.hostname.toLowerCase())) return null;

    url.hash = "";
    return url;
  } catch {
    return null;
  }
};

const forget = (entry: Entry): void => {
  if (byId.get(entry.id) !== entry) return;
  byId.delete(entry.id);
  byKey.delete(entry.key);
  cachedBytes -= entry.image?.bytes.byteLength ?? 0;
  entry.abort?.abort();
};

const prune = (now: number): void => {
  for (const entry of byId.values()) {
    if (entry.expiresAt <= now) forget(entry);
  }
};

const artworkUrlForTrack = (
  config: StoredConfig,
  provider: MusicProviderId | "local",
  raw: string | null,
): string | null => {
  if (!raw || provider === "local") return raw;

  let proxy: ReturnType<typeof resolveArtworkProxy>;
  try {
    proxy = resolveArtworkProxy(config, provider);
  } catch {
    return null;
  }
  if (!proxy) return raw;

  const url = checkedArtworkUrl(provider, raw);
  if (!url) return null;

  const routeKey = proxyKey(proxy);
  const key = `${provider}\0${routeKey}\0${url.href}`;
  const now = Date.now();
  prune(now);
  let entry = byKey.get(key);

  if (!entry) {
    while (byId.size >= MAX_ENTRIES) {
      const oldest = byId.values().next().value;
      if (!oldest) break;
      forget(oldest);
    }
    entry = {
      id: randomBytes(24).toString("hex"),
      key,
      provider,
      sourceUrl: url.href,
      routeKey,
      expiresAt: now + ID_TTL_MS,
      image: null,
      imageExpiresAt: 0,
      pending: null,
      abort: null,
    };
    byId.set(entry.id, entry);
    byKey.set(key, entry);
  } else {
    entry.expiresAt = now + ID_TTL_MS;
    byId.delete(entry.id);
    byId.set(entry.id, entry);
  }

  return `${ROUTE_PREFIX}${entry.id}`;
};

const fetchImage = async (entry: Entry, signal: AbortSignal): Promise<Image> => {
  const proxy = resolveArtworkProxy(getConfig(), entry.provider);
  if (!proxy || proxyKey(proxy) !== entry.routeKey) throw new ArtworkFailure("artwork route changed");

  const request = createFetch(proxy);
  let current = entry.sourceUrl;

  for (let redirects = 0; redirects <= 3; redirects++) {
    const checked = checkedArtworkUrl(entry.provider, current);
    if (!checked) throw new ArtworkFailure("CDN host rejected");

    const response = await request(checked, {
      redirect: "manual",
      signal,
      headers: { Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif" },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location || redirects === 3) throw new ArtworkFailure("redirect rejected");
      current = new URL(location, checked).href;
      continue;
    }

    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new ArtworkFailure(response.ok ? "upstream response has no body" : `upstream HTTP ${response.status}`);
    }
    const type = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    if (!IMAGE_TYPES.has(type)) {
      await response.body.cancel();
      throw new ArtworkFailure("unsupported content type");
    }
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > MAX_IMAGE_BYTES) {
      await response.body.cancel();
      throw new ArtworkFailure("image exceeds 4 MiB");
    }

    const chunks: Buffer[] = [];
    let size = 0;
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_IMAGE_BYTES) throw new ArtworkFailure("image exceeds 4 MiB");
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (size === 0) throw new ArtworkFailure("empty image");

    return { bytes: Buffer.concat(chunks, size), type };
  }

  throw new ArtworkFailure("redirect rejected");
};

const loadImage = (entry: Entry): Promise<Image> => {
  const now = Date.now();
  if (entry.image && entry.imageExpiresAt > now) return Promise.resolve(entry.image);
  if (entry.pending) return entry.pending;
  if (inFlight >= MAX_IN_FLIGHT) return Promise.reject(new ArtworkFailure("too many concurrent artwork requests"));

  if (entry.image) {
    cachedBytes -= entry.image.bytes.byteLength;
    entry.image = null;
  }
  const abort = new AbortController();
  entry.abort = abort;
  inFlight++;
  entry.pending = fetchImage(entry, AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]))
    .then((image) => {
      if (byId.get(entry.id) === entry) {
        while (cachedBytes + image.bytes.byteLength > MAX_CACHE_BYTES) {
          const victim = Array.from(byId.values()).find((candidate) => candidate !== entry && candidate.image);
          if (!victim) break;
          cachedBytes -= victim.image!.bytes.byteLength;
          victim.image = null;
        }
        entry.image = image;
        entry.imageExpiresAt = Date.now() + IMAGE_TTL_MS;
        cachedBytes += image.bytes.byteLength;
      }
      return image;
    })
    .finally(() => {
      inFlight--;
      entry.pending = null;
      entry.abort = null;
    });

  return entry.pending;
};

const serveArtwork = async (
  req: IncomingMessage,
  res: ServerResponse,
  logger?: Pick<TMusicContext["logger"], "error">,
): Promise<void> => {
  const id = req.url?.split("?", 1)[0]?.split("/").at(-1) ?? "";
  const entry = /^[a-f0-9]{48}$/.test(id) ? byId.get(id) : undefined;
  let validRoute = false;
  if (entry && entry.expiresAt > Date.now()) {
    try {
      const proxy = resolveArtworkProxy(getConfig(), entry.provider);
      validRoute = proxy !== null && proxyKey(proxy) === entry.routeKey;
    } catch {}
  }
  if (!entry || !validRoute) {
    res.writeHead(404, { "Cache-Control": "no-store" });
    res.end();
    return;
  }

  try {
    const image = await loadImage(entry);
    res.writeHead(200, {
      "Content-Type": image.type,
      "Content-Length": image.bytes.byteLength,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(image.bytes);
  } catch (error) {
    logger?.error(
      "Artwork proxy request failed",
      `${entry.id.slice(0, 12)} ${entry.provider} ${new URL(entry.sourceUrl).hostname}: ${failureDetail(error)}`,
    );
    res.writeHead(502, { "Cache-Control": "no-store" });
    res.end();
  }
};

const registerArtworkRoute = (ctx: TMusicContext): void => {
  ctx.http.get("/artwork/*", (req, res) => serveArtwork(req, res, ctx.logger));
};

const clearArtworkCache = (): void => {
  for (const entry of byId.values()) entry.abort?.abort();
  byId.clear();
  byKey.clear();
  cachedBytes = 0;
};

export { artworkUrlForTrack, checkedArtworkUrl, clearArtworkCache, registerArtworkRoute, serveArtwork };
