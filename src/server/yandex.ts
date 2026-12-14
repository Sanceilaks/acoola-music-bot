import { createHash } from "crypto";
import {
  NotFoundError,
  Track,
  UnauthorizedError,
  YandexMusicClient,
  type Album,
  type DownloadInfo,
  type Playlist,
} from "ya-music-api-ts-lib";
import { userError, userKey } from "../i18n/text";
import { technicalDetail } from "./net/error-detail";
import { directFetch, type ProxyFetch } from "./net/fetch";
import { fetchTrackFile } from "./decrypt";
import {
  blankTrack,
  type LoadedTracks,
  type PlayableOrigin,
  type PlayableTrack,
  type ResolvedAudio,
} from "./sources/types";

const YANDEX_MUSIC_API_BASE_URL = "https://api.music.yandex.net";
const YANDEX_MUSIC_API_HOST = new URL(YANDEX_MUSIC_API_BASE_URL).hostname;
const CLIENT_HEADER = "YandexMusicAndroid/24023621";
const PLAYLIST_LOOKUP_CHUNK = 100;

// Public download-info salt shipped by the unofficial clients. It signs the
// CDN path Yandex already authorized for this token. It is not an account secret.
const DOWNLOAD_SIGN_SALT = "XGRlBW9FXlekgbPrRHuSiA";

const YANDEX_HOST =
  /(?:^|\.)yandex\.(?:ru|com|net|kz|by|uz|ua)$/i;

type PlayableSource = PlayableOrigin;

type DownloadVariant = {
  codec?: string;
  bitrateInKbps?: number;
  downloadInfoUrl?: string;
  preview?: boolean;
};

const createClient = (
  token: string,
  fetchImpl: ProxyFetch = directFetch,
): YandexMusicClient =>
  new YandexMusicClient({
    oauthToken: token,
    fetch: fetchImpl,
    defaultHeaders: {
      Accept: "application/json",
      "X-Yandex-Music-Client": CLIENT_HEADER,
    },
  });

const explainYandexError = (error: unknown): Error => {
  const detail = technicalDetail(error);
  const params = detail ? { detail } : {};

  if (error instanceof UnauthorizedError) return userError("auth.rejected", params);

  if (error instanceof NotFoundError) return userError("track.notFound", params);

  return userError("upstream.failed", params);
};

const assertYandexUrl = (raw: string): URL => {
  const url = new URL(raw);

  if (url.protocol !== "https:") {
    throw userError("audio.https");
  }

  if (!YANDEX_HOST.test(url.hostname)) {
    throw userError("audio.host", { host: url.hostname });
  }

  return url;
};

const xmlText = (xml: string, tag: string): string | null => {
  const match = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  const value = match?.[1]?.trim();

  if (!value) return null;

  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'");
};

const buildMp3Url = (xml: string): string => {
  const host = xmlText(xml, "host");
  const path = xmlText(xml, "path");
  const ts = xmlText(xml, "ts");
  const salt = xmlText(xml, "s");

  if (!host || !path || !ts || !salt) {
    throw userError("audio.xml");
  }

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const sign = createHash("md5")
    .update(DOWNLOAD_SIGN_SALT + normalizedPath.slice(1) + salt)
    .digest("hex");
  const url = `https://${host}/get-mp3/${sign}/${ts}${normalizedPath}`;

  assertYandexUrl(url);

  return url;
};

const isReadyAudioUrl = (raw: string): boolean => {
  try {
    const url = assertYandexUrl(raw);

    // api.music.yandex.net/get-mp3/U2FsdGVkX1… is a download-info gateway.
    // The bytes behind it are not an audio file ffmpeg can open.
    if (url.hostname === YANDEX_MUSIC_API_HOST) return false;
    if (url.pathname.includes("U2FsdGVkX1")) return false;

    return (
      url.pathname.includes("/get-mp3/") ||
      url.pathname.includes("/music-v2/") ||
      /\.(?:mp3|aac|flac|m4a|mp4)$/i.test(url.pathname)
    );
  } catch {
    return false;
  }
};

const pickDownloadVariant = (
  variants: readonly DownloadVariant[],
): DownloadVariant => {
  const withUrl = variants.filter(
    (variant) =>
      typeof variant.downloadInfoUrl === "string" &&
      variant.downloadInfoUrl.length > 0,
  );

  if (withUrl.length === 0) {
    throw userError("audio.noVariants");
  }

  const full = withUrl.filter((variant) => variant.preview !== true);
  const pool = full.length > 0 ? full : withUrl;
  const mp3 = pool.filter(
    (variant) => (variant.codec ?? "").toLowerCase() === "mp3",
  );
  const ranked = (mp3.length > 0 ? mp3 : pool)
    .slice()
    .sort((left, right) => (right.bitrateInKbps ?? 0) - (left.bitrateInKbps ?? 0));
  const best = ranked[0];

  if (!best?.downloadInfoUrl) {
    throw userError("audio.noVariants");
  }

  return best;
};

const coverUrlFromUri = (coverUri: string): string => {
  const source = coverUri.startsWith("http://") || coverUri.startsWith("https://")
    ? coverUri
    : coverUri.startsWith("//")
      ? `https:${coverUri}`
      : `https://${coverUri}`;

  return source.includes("%%") ? source.replace("%%", "200x200") : source;
};

const asRecord = (value: unknown): Record<string, unknown> | null => {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  return null;
};

// fromAlbumId is the album the track is played from. Album listings may omit
// the track's own `albums`, and availability was checked against that album.
const playableFromTrack = (
  track: Track,
  source: PlayableSource,
  fromAlbumId?: string | number | null,
): PlayableTrack | null => {
  if (track.available === false) return null;

  const id = track.id ?? track.realId;

  if (id === undefined || id === null) return null;

  const albumId = fromAlbumId ?? track.albums?.[0]?.id;
  const trackId =
    albumId !== undefined && albumId !== null ? `${id}:${albumId}` : String(id);
  const artists = track.artistsNames.join(", ");
  const title = track.displayTitle ?? "Untitled";

  return blankTrack({
    sourceId: "yandex",
    trackId,
    label: artists ? `${artists} — ${title}` : title,
    coverUrl: track.getCoverUrl("200x200"),
    durationSeconds: track.durationSeconds,
    source,
    artists: [...track.artistsNames],
    album: track.albums?.[0]?.title ?? null,
  });
};

const playableFromRaw = (
  value: unknown,
  source: PlayableSource,
): PlayableTrack | null => {
  if (value instanceof Track) return playableFromTrack(value, source);

  const record = asRecord(value);

  if (!record) return null;

  const nested = asRecord(record.track);
  const track = nested ?? record;

  if (track.available === false) return null;

  const id = track.id ?? track.realId ?? record.id;

  if (typeof id !== "string" && typeof id !== "number") return null;

  const albums = Array.isArray(track.albums) ? track.albums : [];
  const album = asRecord(albums[0]);
  const directAlbumId = album?.id ?? track.albumId ?? record.albumId;
  const trackId =
    typeof directAlbumId === "string" || typeof directAlbumId === "number"
      ? `${id}:${directAlbumId}`
      : String(id);
  const title =
    typeof track.title === "string" && track.title.trim()
      ? track.title.trim()
      : "Untitled";
  const artists = Array.isArray(track.artists)
    ? track.artists
        .map((artist) => {
          const entry = asRecord(artist);

          return typeof entry?.name === "string" ? entry.name.trim() : "";
        })
        .filter(Boolean)
        .join(", ")
    : "";
  const coverUri = typeof track.coverUri === "string" ? track.coverUri : null;
  const durationMs =
    typeof track.durationMs === "number" && Number.isFinite(track.durationMs)
      ? track.durationMs
      : null;

  return blankTrack({
    sourceId: "yandex",
    trackId,
    label: artists ? `${artists} — ${title}` : title,
    coverUrl: coverUri ? coverUrlFromUri(coverUri) : null,
    durationSeconds: durationMs === null ? null : Math.max(0, Math.floor(durationMs / 1000)),
    source,
    artists: artists ? artists.split(", ") : [],
    album: typeof album?.title === "string" ? album.title : null,
  });
};

const tracksFromPlaylistItems = (items: readonly unknown[]): PlayableTrack[] =>
  items.flatMap((item) => {
    const playable = playableFromRaw(item, "playlist");

    return playable ? [playable] : [];
  });

const playlistSource = (item: unknown): Record<string, unknown> | null => {
  const record = asRecord(item);

  if (!record) return null;

  return asRecord(record.track) ?? record;
};

const itemHasTitle = (item: unknown): boolean => {
  const source = playlistSource(item);

  return typeof source?.title === "string" && source.title.trim().length > 0;
};

const isExplicitlyUnavailable = (item: unknown): boolean => {
  const source = playlistSource(item);

  return source?.available === false;
};

const playlistItemId = (item: unknown): string | null => {
  const record = asRecord(item);
  const source = playlistSource(item);

  if (!record || !source) return null;

  const id = source.id ?? source.realId ?? record.id;

  if (typeof id !== "string" && typeof id !== "number") return null;

  const albums = Array.isArray(source.albums) ? source.albums : [];
  const album = asRecord(albums[0]);
  const albumId = album?.id ?? source.albumId ?? record.albumId;

  return typeof albumId === "string" || typeof albumId === "number"
    ? `${id}:${albumId}`
    : String(id);
};

const loadPlaylistTracks = async (
  client: YandexMusicClient,
  items: readonly unknown[],
): Promise<PlayableTrack[]> => {
  const richEnough = items.every(
    (item) => itemHasTitle(item) || isExplicitlyUnavailable(item),
  );

  if (richEnough) return tracksFromPlaylistItems(items);

  const ids = items.flatMap((item) => {
    if (isExplicitlyUnavailable(item)) return [];

    const id = playlistItemId(item);

    return id ? [id] : [];
  });
  const found: Track[] = [];

  for (let offset = 0; offset < ids.length; offset += PLAYLIST_LOOKUP_CHUNK) {
    try {
      const chunk = await client.tracks.byIds(
        ids.slice(offset, offset + PLAYLIST_LOOKUP_CHUNK),
      );

      found.push(...chunk);
    } catch (error) {
      throw explainYandexError(error);
    }
  }

  const byId = new Map<string, PlayableTrack>();

  for (const track of found) {
    const playable = playableFromTrack(track, "playlist");

    if (!playable) continue;

    byId.set(playable.trackId, playable);
    byId.set(playable.trackId.split(":")[0] ?? playable.trackId, playable);
  }

  return ids.flatMap((id) => {
    const playable = byId.get(id) ?? byId.get(id.split(":")[0] ?? id);

    return playable ? [playable] : [];
  });
};

type ParsedQuery =
  | { kind: "search"; text: string }
  | { kind: "track"; trackId: string; albumId: string | null }
  | { kind: "album"; albumId: string }
  | { kind: "playlist"; owner: string; playlistKind: string }
  | { kind: "playlistUuid"; uuid: string };

const TRACK_HOST = /^music\.yandex\.(?:ru|com|by|kz|uz)$/i;

const parseTrackLink = (
  input: string,
): { trackId: string; albumId: string | null } | null => {
  let url: URL;

  try {
    url = new URL(input);
  } catch {
    return null;
  }

  if (!TRACK_HOST.test(url.hostname)) return null;

  const parts = url.pathname.split("/").filter(Boolean);
  const albumIndex = parts.indexOf("album");
  const trackIndex = parts.indexOf("track");
  const trackId = trackIndex === -1 ? undefined : parts[trackIndex + 1];

  if (!trackId || !/^\d+$/.test(trackId)) return null;

  const albumCandidate = albumIndex === -1 ? undefined : parts[albumIndex + 1];
  const albumId =
    albumCandidate && /^\d+$/.test(albumCandidate) ? albumCandidate : null;

  return { trackId, albumId };
};

const parseAlbumLink = (input: string): { albumId: string } | null => {
  let url: URL;

  try {
    url = new URL(input);
  } catch {
    return null;
  }

  if (!TRACK_HOST.test(url.hostname)) return null;

  const parts = url.pathname.split("/").filter(Boolean);
  const albumIndex = parts.indexOf("album");

  if (albumIndex === -1) return null;

  const albumId = parts[albumIndex + 1];

  // A path with something after the id (a track, for one) is not the album.
  if (!albumId || !/^\d+$/.test(albumId) || parts.length !== albumIndex + 2) {
    return null;
  }

  return { albumId };
};

const decodePathPart = (value: string | undefined): string | null => {
  if (!value) return null;

  try {
    const decoded = decodeURIComponent(value).trim();

    return decoded || null;
  } catch {
    return null;
  }
};

const parsePlaylistLink = (input: string): ParsedQuery | null => {
  let url: URL;

  try {
    url = new URL(input);
  } catch {
    return null;
  }

  if (!TRACK_HOST.test(url.hostname)) return null;

  const parts = url.pathname.split("/").filter(Boolean);
  const usersIndex = parts.indexOf("users");
  const playlistsIndex = parts.indexOf("playlists");

  if (usersIndex !== -1 && playlistsIndex === usersIndex + 2) {
    const owner = decodePathPart(parts[usersIndex + 1]);
    const playlistKind = decodePathPart(parts[playlistsIndex + 1]);
    const tail = parts.slice(playlistsIndex + 2);

    if (owner && playlistKind && /^\d+$/.test(playlistKind) && tail.length === 0) {
      return { kind: "playlist", owner, playlistKind };
    }
  }

  if (
    parts.length === 2 &&
    (parts[0] === "playlists" || parts[0] === "playlist")
  ) {
    const uuid = decodePathPart(parts[1]);

    if (uuid && /^[\w.-]{1,200}$/.test(uuid)) {
      return { kind: "playlistUuid", uuid };
    }
  }

  return null;
};

const classifyQuery = (query: string): ParsedQuery => {
  const trimmed = query.trim();

  if (!trimmed) {
    throw userError("query.required");
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const track = parseTrackLink(trimmed);

    if (track) return { kind: "track", ...track };

    const album = parseAlbumLink(trimmed);

    if (album) return { kind: "album", ...album };

    const playlist = parsePlaylistLink(trimmed);

    if (playlist) return playlist;

    throw userError("query.needLink");
  }

  return { kind: "search", text: trimmed };
};

const apiTrackId = (trackId: string, albumId: string | null): string =>
  albumId ? `${trackId}:${albumId}` : trackId;

const fetchDownloadXml = async (
  infoUrl: string,
  token: string,
  fetchImpl: ProxyFetch = directFetch,
  signal?: AbortSignal,
): Promise<string> => {
  const url = assertYandexUrl(infoUrl);
  const response = await fetchImpl(url, {
    signal,
    headers: {
      Accept: "application/xml, text/xml, */*",
      Authorization: `OAuth ${token}`,
    },
  });

  if (!response.ok) {
    throw userError("audio.infoHttp", { status: response.status });
  }

  return response.text();
};

const resolveDownloadInfoAudio = async (
  client: YandexMusicClient,
  token: string,
  trackId: string,
  fetchImpl: ProxyFetch = directFetch,
  signal?: AbortSignal,
): Promise<ResolvedAudio> => {
  let variants: readonly DownloadInfo[];

  try {
    variants = await client.tracks.downloadInfo(trackId);
  } catch (error) {
    throw explainYandexError(error);
  }

  const variant = pickDownloadVariant(variants);
  const infoUrl = variant.downloadInfoUrl;

  if (!infoUrl) {
    throw userError("audio.noUrl");
  }

  if (isReadyAudioUrl(infoUrl)) {
    return {
      url: infoUrl,
      preview: variant.preview === true,
      decryptionKey: null,
      codec: variant.codec ?? null,
    };
  }

  const xml = await fetchDownloadXml(infoUrl, token, fetchImpl, signal);

  return {
    url: buildMp3Url(xml),
    preview: variant.preview === true,
    decryptionKey: null,
    codec: variant.codec ?? null,
  };
};

const hostViolation = (error: unknown): boolean => {
  const key = userKey(error);

  return key === "audio.https" || key === "audio.host";
};

const resolveAudioUrl = async (
  client: YandexMusicClient,
  token: string,
  trackId: string,
  fetchImpl: ProxyFetch = directFetch,
  signal?: AbortSignal,
): Promise<ResolvedAudio> => {
  try {
    const file = await fetchTrackFile(token, trackId, fetchImpl, signal);

    return {
      url: file.url,
      preview: false,
      decryptionKey: file.decryptionKey,
      codec: file.codec,
    };
  } catch (fileError) {
    if (hostViolation(fileError)) throw fileError;

    try {
      return await resolveDownloadInfoAudio(client, token, trackId, fetchImpl, signal);
    } catch (downloadError) {
      if (
        fileError instanceof Error &&
        userKey(fileError) === "auth.rejected" &&
        downloadError instanceof Error
      ) {
        throw fileError;
      }

      throw downloadError;
    }
  }
};

const searchTrack = async (
  client: YandexMusicClient,
  text: string,
): Promise<PlayableTrack> => {
  let found;

  try {
    found = await client.search.search(text, { type: "track", page: 0 });
  } catch (error) {
    throw explainYandexError(error);
  }

  const items = found.tracks?.items ?? [];
  const track = items.find((item) => item.available !== false) ?? items[0];

  if (!track) {
    throw userError("search.empty", { text });
  }

  const playable = playableFromTrack(track, "search");

  if (!playable) {
    throw userError("search.unavailable", { text });
  }

  return playable;
};

const trackByLink = async (
  client: YandexMusicClient,
  trackId: string,
  albumId: string | null,
): Promise<PlayableTrack> => {
  let tracks: readonly Track[];

  try {
    tracks = await client.tracks.byIds([apiTrackId(trackId, albumId)]);
  } catch (error) {
    throw explainYandexError(error);
  }

  const track = tracks[0];

  if (!track) {
    throw userError("track.linkMissing");
  }

  const playable = playableFromTrack(track, "link");

  if (!playable) {
    throw userError("track.linkUnavailable");
  }

  return playable;
};

const playlistByLink = async (
  client: YandexMusicClient,
  parsed: Extract<ParsedQuery, { kind: "playlist" | "playlistUuid" }>,
): Promise<{ title: string | null; tracks: PlayableTrack[] }> => {
  let playlist: Playlist;

  try {
    playlist =
      parsed.kind === "playlist"
        ? await client.playlists.get(parsed.owner, parsed.playlistKind, {
            richTracks: true,
          })
        : await client.playlists.byUuid(parsed.uuid);
  } catch (error) {
    if (error instanceof NotFoundError) {
      const detail = technicalDetail(error);

      throw userError("playlist.missing", detail ? { detail } : {});
    }

    throw explainYandexError(error);
  }

  const title = playlist.title?.trim() || null;
  const tracks = await loadPlaylistTracks(client, playlist.tracks ?? []);

  if (tracks.length === 0) {
    throw title
      ? userError("playlist.emptyTitled", { title })
      : userError("playlist.empty");
  }

  return { title, tracks };
};

// Discs arrive as separate volumes and play in order.
const albumTracks = (album: Album): readonly Track[] => {
  const { tracks, volumes } = album;

  if (volumes && volumes.length > 0) return volumes.flat();

  return tracks ?? [];
};

const albumByLink = async (
  client: YandexMusicClient,
  albumId: string,
): Promise<LoadedTracks> => {
  let album: Album;

  try {
    album = await client.albums.withTracks(albumId);
  } catch (error) {
    if (error instanceof NotFoundError) {
      const detail = technicalDetail(error);

      throw userError("album.missing", detail ? { detail } : {});
    }

    throw explainYandexError(error);
  }

  const title = album.title?.trim() || null;
  const albumCoverUrl = album.getCoverUrl("200x200");
  const tracks = albumTracks(album).flatMap((track) => {
    const playable = playableFromTrack(track, "album", album.id);

    // Tracks in an album listing usually have no cover of their own.
    if (!playable) return [];

    return [{ ...playable, coverUrl: playable.coverUrl ?? albumCoverUrl }];
  });

  if (tracks.length === 0) {
    throw title
      ? userError("album.emptyTitled", { title })
      : userError("album.empty");
  }

  return { title, tracks };
};

export {
  albumByLink,
  assertYandexUrl,
  buildMp3Url,
  classifyQuery,
  createClient,
  explainYandexError,
  isReadyAudioUrl,
  parseAlbumLink,
  parsePlaylistLink,
  parseTrackLink,
  pickDownloadVariant,
  playableFromRaw,
  playableFromTrack,
  playlistByLink,
  resolveAudioUrl,
  searchTrack,
  trackByLink,
  tracksFromPlaylistItems,
};
export type { PlayableSource, PlayableTrack, ResolvedAudio };
