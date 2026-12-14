import { userError } from "../../i18n/text";
import { resolveMetadataProxy } from "../config/model";
import { createFetch } from "../net/fetch";
import { openRawLinkAudio } from "../stream/raw-link";
import {
  albumByLink,
  classifyQuery,
  createClient,
  playlistByLink,
  resolveAudioUrl,
  searchTrack,
  trackByLink,
} from "../yandex";
import type { MusicSource, PlaybackRuntime } from "./types";

const YANDEX_MUSIC_HOST = /(?:^|\.)music\.yandex\.(?:ru|com|net|kz|by|uz|ua)$/i;

const requireYandex = (runtime: PlaybackRuntime): { token: string; fetchImpl: ReturnType<typeof createFetch> } => {
  const provider = runtime.config.providers.yandex;

  if (!provider.enabled) throw userError("source.disabled");

  const token = provider.token.trim();

  if (!token) throw userError("auth.missing");

  return {
    token,
    fetchImpl: createFetch(resolveMetadataProxy(runtime.config, "yandex")),
  };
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
  resolve: async (query, runtime) => {
    const { token, fetchImpl } = requireYandex(runtime);
    const client = createClient(token, fetchImpl);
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
  openAudio: async (track, runtime, signal, log) => {
    const { token } = requireYandex(runtime);

    return openRawLinkAudio(runtime.config, "yandex", async (proxy, child) => {
      const fetchImpl = createFetch(proxy);
      const audio = await resolveAudioUrl(createClient(token, fetchImpl), token, track.trackId, fetchImpl, child);

      return {
        url: audio.url,
        protocol: "unknown",
        headers: {},
        decryptionKey: audio.decryptionKey,
        preview: audio.preview,
        codec: audio.codec,
      };
    }, signal, log);
  },
};

export { claimsYandex, yandexSource };
