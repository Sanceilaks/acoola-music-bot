type MusicSourceId = "yandex";

type PlayableOrigin = "search" | "link" | "playlist" | "album";

type PlayableTrack = {
  sourceId: MusicSourceId | "local";
  trackId: string;
  label: string;
  coverUrl: string | null;
  durationSeconds: number | null;
  source: PlayableOrigin;
};

type ResolvedAudio = {
  url: string;
  preview: boolean;
  decryptionKey: string | null;
  codec: string | null;
  remove?: (() => Promise<void>) | null;
};

type PlaybackCredentials = {
  bitrate: string;
  token: string;
};

type LoadedTracks = {
  title: string | null;
  tracks: PlayableTrack[];
};

type MusicSource = {
  id: MusicSourceId;
  claim: (query: string) => boolean;
  resolve: (query: string, credentials: PlaybackCredentials) => Promise<LoadedTracks>;
  openAudio: (track: PlayableTrack, credentials: PlaybackCredentials) => Promise<ResolvedAudio>;
};

export type {
  LoadedTracks,
  MusicSource,
  MusicSourceId,
  PlayableOrigin,
  PlayableTrack,
  PlaybackCredentials,
  ResolvedAudio,
};
