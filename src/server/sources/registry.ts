import type {
  LoadedTracks,
  MusicSourceId,
  PlayableTrack,
  PlaybackCredentials,
  ResolvedAudio,
} from "./types";
import { userError } from "../../i18n/text";
import { yandexSource } from "./yandex";

const sources = [yandexSource];

const selectSource = (query: string, _sourceId: string | undefined): MusicSourceId => {
  const trimmed = query.trim();

  if (!trimmed) throw userError("query.required");

  const owner = sources.find((source) => source.claim(trimmed));

  if (owner) return owner.id;

  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    throw userError("query.unknown");
  }

  return yandexSource.id;
};

const resolveMusic = (
  query: string,
  sourceId: string | undefined,
  credentials: PlaybackCredentials,
): Promise<LoadedTracks> => {
  const id = selectSource(query, sourceId);
  const source = sources.find((candidate) => candidate.id === id) ?? yandexSource;

  return source.resolve(query, credentials);
};

const openTrackAudio = async (
  track: PlayableTrack & { localFilePath?: string },
  credentials: PlaybackCredentials,
): Promise<ResolvedAudio> => {
  if (track.localFilePath) {
    return {
      url: track.localFilePath,
      preview: false,
      decryptionKey: null,
      codec: track.localFilePath.endsWith(".ogg") ? "ogg" : "mp3",
      remove: null,
    };
  }

  const source = sources.find((candidate) => candidate.id === track.sourceId);

  if (!source) throw userError("source.unknown");

  const audio = await source.openAudio(track, credentials);

  return { ...audio, remove: audio.remove ?? null };
};

export { openTrackAudio, resolveMusic, selectSource };
