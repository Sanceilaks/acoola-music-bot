type MusicSourceId = "yandex";

type PlayerQueueEntry = {
  position: number;
  label: string;
  invokerUserId: number;
};

type UserText = {
  key: string;
  params?: Record<string, string | number>;
};

type PlayerStateSnapshot = {
  currentSong: string | null;
  currentLabelKey: string | null;
  currentPreview: boolean;
  currentInvokerUserId: number | null;
  currentThumbnailUrl: string | null;
  streamActive: boolean;
  streamStarting: boolean;
  paused: boolean;
  pausedAtEpochMs: number | null;
  playbackStartedAtEpochMs: number | null;
  currentTrackDurationSeconds: number | null;
  queue: PlayerQueueEntry[];
};

type PlayerActionResponse = {
  message: UserText;
  title: string | null;
  player: PlayerStateSnapshot;
};

type TSharkord = {
  actions: {
    getPlayerState: {
      payload: void;
      response: PlayerStateSnapshot;
    };
    playMusic: {
      payload: { query: string; source?: MusicSourceId };
      response: PlayerActionResponse;
    };
    removeQueueItem: {
      payload: { position: number };
      response: PlayerActionResponse;
    };
    nextMusic: {
      payload: void;
      response: PlayerActionResponse;
    };
    jumpToQueueItem: {
      payload: { position: number };
      response: PlayerActionResponse;
    };
    stopMusic: {
      payload: void;
      response: PlayerActionResponse;
    };
    pauseMusic: {
      payload: void;
      response: PlayerActionResponse;
    };
    seekMusic: {
      payload: { seconds: number };
      response: PlayerActionResponse;
    };
  };
  commands: {
    "update-ffmpeg": {
      args: void;
      response: string;
    };
  };
  push: {
    channelId: number;
    player?: PlayerStateSnapshot;
  };
};

export type {
  MusicSourceId,
  PlayerActionResponse,
  PlayerQueueEntry,
  PlayerStateSnapshot,
  TSharkord,
  UserText,
};
