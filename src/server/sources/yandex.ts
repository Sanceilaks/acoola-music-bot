import { userError } from "../../i18n/text";
import { resolveMetadataProxy } from "../config/model";
import { createFetch } from "../net/fetch";
import { failureLine, routeLabel } from "../stream/label";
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
  openAudio: async (track, runtime, _signal, log) => {
    const { token, fetchImpl } = requireYandex(runtime);
    const route = routeLabel("Yandex download", resolveMetadataProxy(runtime.config, "yandex"));

    try {
      const audio = await resolveAudioUrl(createClient(token, fetchImpl), token, track.trackId, fetchImpl);

      return { ...audio, route };
    } catch (error) {
      log?.error(`Streaming option failed: ${route}`, failureLine(error));
      throw error;
    }
  },
};

export { claimsYandex, yandexSource };
