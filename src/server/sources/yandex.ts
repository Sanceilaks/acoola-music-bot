import {
  albumByLink,
  classifyQuery,
  createClient,
  playlistByLink,
  resolveAudioUrl,
  searchTrack,
  trackByLink,
} from "../yandex";
import { userError } from "../../i18n/text";
import type { MusicSource, PlaybackCredentials } from "./types";

const YANDEX_MUSIC_HOST = /(?:^|\.)music\.yandex\.(?:ru|com|net|kz|by|uz|ua)$/i;

const requireYandexToken = (token: string): string => {
  const trimmed = token.trim();

  if (!trimmed) {
    throw userError("auth.missing");
  }

  return trimmed;
};

const claimsYandex = (query: string): boolean => {
  try {
    return YANDEX_MUSIC_HOST.test(new URL(query.trim()).hostname);
  } catch {
    return false;
  }
};

const yandexSource: MusicSource = {
  id: "yandex",
  claim: claimsYandex,
  resolve: async (query, credentials) => {
    const token = requireYandexToken(credentials.token);
    const client = createClient(token);
    const parsed = classifyQuery(query);

    if (parsed.kind === "search") {
      return { title: null, tracks: [await searchTrack(client, parsed.text)] };
    }

    if (parsed.kind === "track") {
      return {
        title: null,
        tracks: [await trackByLink(client, parsed.trackId, parsed.albumId)],
      };
    }

    if (parsed.kind === "album") {
      return albumByLink(client, parsed.albumId);
    }

    return playlistByLink(client, parsed);
  },
  openAudio: async (track, credentials) => {
    const token = requireYandexToken(credentials.token);

    return resolveAudioUrl(createClient(token), token, track.trackId);
  },
};

export { claimsYandex, yandexSource };
export type { PlaybackCredentials };
