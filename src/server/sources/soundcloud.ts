import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveMetadataProxy } from "../config/model";
import { userError } from "../../i18n/text";
import { createFetch, type ProxyFetch } from "../net/fetch";
import { openProviderAudio } from "../stream/deliver";
import { childEnv } from "../stream/ytdlp";
import { resolveYtDlpAudio } from "../stream/ytdlp";
import { createCookieFile } from "../stream/cookies";
import { getYtDlpExecutable } from "../paths";
import { blankTrack, type LoadedTracks, type MusicSource, type PlayableTrack } from "./types";

const runFile = promisify(execFile);

const claimsSoundCloud = (query: string): boolean => {
  try {
    const url = new URL(query.trim());
    const host = url.hostname.toLowerCase();

    return (url.protocol === "https:" || url.protocol === "http:") &&
      (host === "soundcloud.com" || host.endsWith(".soundcloud.com") || host === "snd.sc");
  } catch {
    return false;
  }
};

const isShortUrl = (raw: string): boolean => {
  try {
    const host = new URL(raw).hostname.toLowerCase();

    return host === "on.soundcloud.com" || host === "snd.sc";
  } catch {
    return false;
  }
};

const expandShortUrl = async (raw: string, request: ProxyFetch): Promise<string> => {
  if (!isShortUrl(raw)) return raw;

  let current = raw;

  for (let hop = 0; hop < 5; hop += 1) {
    let response: Response;

    try {
      response = await request(current, {
        method: "HEAD",
        redirect: "manual",
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw userError("soundcloud.failed");
    }

    await response.body?.cancel();

    const location = response.headers.get("location");

    if (response.status < 300 || response.status >= 400 || !location) break;

    let next: string;

    try {
      next = new URL(location, current).href;
    } catch {
      break;
    }

    if (!claimsSoundCloud(next) || new URL(next).protocol !== "https:") break;

    current = next;

    if (!isShortUrl(current)) return current;
  }

  throw userError("soundcloud.failed");
};

type SoundCloudItem = {
  _type?: unknown;
  id?: unknown;
  title?: unknown;
  name?: unknown;
  track?: unknown;
  artist?: unknown;
  artists?: unknown;
  uploader?: unknown;
  thumbnail?: unknown;
  thumbnails?: unknown;
  url?: unknown;
  duration?: unknown;
  album_type?: unknown;
  webpage_url?: unknown;
  entries?: unknown;
};

const isItem = (value: unknown): value is SoundCloudItem =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const trimmed = (value: unknown): string => typeof value === "string" ? value.trim() : "";

const itemUrl = (item: SoundCloudItem): string => trimmed(item.webpage_url) || trimmed(item.url);

const isCollectionUrl = (raw: string): boolean => {
  try {
    const url = new URL(raw);

    if (url.protocol !== "https:" && url.protocol !== "http:") return false;

    const parts = url.pathname.split("/").filter(Boolean);

    return parts.length <= 1 || ["sets", "albums", "tracks", "likes", "reposts", "spotlight"].includes(parts[1] ?? "");
  } catch {
    return false;
  }
};

const artistNames = (item: SoundCloudItem): string[] => {
  const artists = Array.isArray(item.artists)
    ? item.artists.map((artist) => trimmed(isItem(artist) ? artist.name : artist)).filter(Boolean)
    : [];

  const artist = trimmed(item.artist) || trimmed(item.uploader);

  return artists.length > 0 ? artists : artist ? [artist] : [];
};

const trackFromItem = (item: SoundCloudItem, origin: PlayableTrack["source"]): PlayableTrack | null => {
  const url = itemUrl(item);
  const title = trimmed(item.track) || trimmed(item.title);

  if (!claimsSoundCloud(url) || isCollectionUrl(url) || !title) return null;

  const artists = artistNames(item);
  const thumbnail = trimmed(item.thumbnail) ||
    (Array.isArray(item.thumbnails)
      ? trimmed(item.thumbnails.find((image) => isItem(image) && trimmed(image.url))?.url)
      : "");
  const duration = typeof item.duration === "number" && Number.isFinite(item.duration)
    ? Math.max(0, Math.round(item.duration))
    : null;

  return blankTrack({
    sourceId: "soundcloud",
    trackId: trimmed(item.id) || url,
    label: artists.length > 0 ? `${artists.join(", ")} — ${title}` : title,
    coverUrl: thumbnail || null,
    durationSeconds: duration,
    source: origin,
    artists,
    canonicalUrl: url,
  });
};

type MetadataLoader = (url: string) => Promise<unknown>;

const tracksFromMetadata = async (
  metadata: unknown,
  search: boolean,
  load?: MetadataLoader,
  visited = new Set<string>(),
): Promise<LoadedTracks> => {
  if (!isItem(metadata)) throw userError("soundcloud.failed");

  if (Array.isArray(metadata.entries)) {
    const origin = search
      ? "search"
      : ["album", "ep", "single"].includes(trimmed(metadata.album_type).toLowerCase())
        ? "album"
        : "playlist";
    const title = search ? null : trimmed(metadata.title) || null;
    const entries = metadata.entries.slice(0, search ? 1 : 500);
    const tracks: PlayableTrack[] = [];

    for (let offset = 0; offset < entries.length && tracks.length < 500; offset += 8) {
      const batch = await Promise.all(entries.slice(offset, offset + 8).map(async (entry): Promise<PlayableTrack[]> => {
        if (!isItem(entry)) return [];

        const complete = trackFromItem(entry, origin);

        if (complete) {
          return [{ ...complete, album: origin === "album" ? title : complete.album }];
        }

        const url = itemUrl(entry);

        if (!load || !claimsSoundCloud(url) || visited.has(url)) return [];

        visited.add(url);

        try {
          const nested = await tracksFromMetadata(await load(url), false, load, visited);

          return nested.tracks.map((track) => ({
            ...track,
            source: origin,
            album: origin === "album" ? title : track.album,
          }));
        } catch {
          return [];
        }
      }));

      tracks.push(...batch.flat());
    }

    if (tracks.length === 0) {
      throw search ? userError("search.empty") : userError("playlist.empty");
    }

    return { title, tracks: tracks.slice(0, 500) };
  }

  const track = trackFromItem(metadata, search ? "search" : "link");

  if (!track) throw userError(search ? "search.empty" : "track.linkMissing");

  return { title: null, tracks: [track] };
};

const soundcloudSource: MusicSource = {
  id: "soundcloud",
  claim: claimsSoundCloud,
  resolve: async (query, runtime) => {
    if (!runtime.config.providers.soundcloud.enabled) throw userError("source.disabled");

    const search = !claimsSoundCloud(query);
    const proxy = resolveMetadataProxy(runtime.config, "soundcloud");
    const target = search
      ? `scsearch1:${query.trim()}`
      : await expandShortUrl(query.trim(), createFetch(proxy));

    const load = async (url: string): Promise<unknown> => {
      const count = isCollectionUrl(url) ? "500" : "1";
      const args = [
        "--ignore-config", "--use-extractors", "soundcloud.*",
        "--no-warnings", "--ignore-errors", "--skip-download",
        "--flat-playlist", "--dump-single-json", "--playlist-end", count,
        "--proxy", proxy.kind === "direct" ? "" : proxy.endpoint, "--", url,
      ];

      const cookieFile = await createCookieFile(runtime.config.ytDlpCookies);
      if (cookieFile) args.splice(args.length - 2, 0, "--cookies", cookieFile.path);
      let stdout: string;
      try {
        ({ stdout } = await runFile(getYtDlpExecutable(), args, {
          env: childEnv(),
          timeout: count === "1" ? 20_000 : 60_000,
          maxBuffer: 16 * 1024 * 1024,
        }));
      } finally {
        await cookieFile?.remove();
      }

      return JSON.parse(stdout) as unknown;
    };

    try {
      return await tracksFromMetadata(await load(target), search, load, new Set([target]));
    } catch (error) {
      if (error instanceof Error && "userKey" in error) throw error;
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        throw userError("stream.ytdlpMissing");
      }

      throw userError("soundcloud.failed");
    }
  },
  openAudio: (track, runtime, signal, log) => {
    if (!runtime.config.providers.soundcloud.enabled) throw userError("source.disabled");
    if (!track.canonicalUrl || !claimsSoundCloud(track.canonicalUrl)) throw userError("track.linkMissing");

    return openProviderAudio(runtime.config, "soundcloud", track.canonicalUrl, signal, log, {
      resolveRaw: (proxy, child) =>
        resolveYtDlpAudio(track.canonicalUrl!, proxy, child, undefined, runtime.config.ytDlpCookies),
    });
  },
};

export { claimsSoundCloud, expandShortUrl, soundcloudSource, tracksFromMetadata };
