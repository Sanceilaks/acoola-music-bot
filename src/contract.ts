type MusicSourceId = "youtube" | "spotify" | "soundcloud" | "yandex";

type PlayerQueueEntry = {
  position: number;
  label: string;
  provider: MusicSourceId | "local";
  invokerUserId: number;
};

type UserText = {
  key: string;
  params?: Record<string, string | number>;
};

type DiagnosticStep = {
  ok: boolean;
  title: UserText;
  lines: UserText[];
};

type DiagnosticStepId = "disabled" | "connection" | "auth" | "api" | "match" | "stream";

type PlayerStateSnapshot = {
  currentSong: string | null;
  currentProvider: MusicSourceId | "local" | null;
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
  playbackError: UserText | null;
};

type PlayerActionResponse = {
  message: UserText;
  title: string | null;
  player: PlayerStateSnapshot;
};

type ProxyRef = "inherit" | "direct" | string;
type ArtworkProxyRef = "inherit" | "disabled" | "direct" | string;

type PublicEffective =
  | { kind: "direct" }
  | { kind: "proxy"; id: string; name: string };

type PublicArtworkEffective = PublicEffective | { kind: "disabled" };

type PublicStreaming = {
  id: string;
  mode: "yt-dlp" | "ydls";
  proxy: ProxyRef;
  streamerId: string | null;
  effective: PublicEffective;
};

type PublicProvider = {
  id: MusicSourceId;
  enabled: boolean;
  available: boolean;
  proxy: ProxyRef;
  effective: PublicEffective;
  artworkProxy: ArtworkProxyRef;
  artworkEffective: PublicArtworkEffective;
  secretConfigured: boolean;
  refreshConfigured: boolean;
  clientId: string;
  streaming: PublicStreaming[] | null;
  defaultStreaming: boolean;
};

type PublicConfig = {
  bitrate: string;
  introEnabled: boolean;
  globalProxy: "direct" | string;
  globalArtworkProxy: "disabled" | "direct" | string;
  ytDlpCookiesConfigured: boolean;
  globalEffective: PublicEffective;
  globalArtworkEffective: PublicArtworkEffective;
  proxies: {
    id: string;
    name: string;
    protocol: "http" | "https" | "socks5";
    passwordConfigured: boolean;
  }[];
  streamers: {
    id: string;
    name: string;
    baseUrl: string;
    headers: { name: string }[];
  }[];
  providers: PublicProvider[];
};

type AdminResult = { config: PublicConfig };

type ProviderAvailability = Record<MusicSourceId, boolean>;

type TSharkord = {
  actions: {
    getPlayerState: {
      payload: { channelId: number };
      response: PlayerStateSnapshot;
    };
    getProviderAvailability: {
      payload: void;
      response: ProviderAvailability;
    };
    getAdminConfig: {
      payload: void;
      response: PublicConfig;
    };
    saveGeneral: {
      payload: {
        bitrate: string;
        introEnabled?: boolean;
        globalProxy: "direct" | string;
        globalArtworkProxy?: "disabled" | "direct" | string;
        ytDlpCookies?: string;
        clearYtDlpCookies?: boolean;
      };
      response: AdminResult;
    };
    saveProxy: {
      payload: {
        id?: string;
        name: string;
        url: string;
        username?: string;
        password?: string;
        clearPassword?: boolean;
      };
      response: AdminResult;
    };
    deleteProxy: {
      payload: { id: string };
      response: AdminResult;
    };
    testProxy: {
      payload: { id: string };
      response: { ok: boolean; message: UserText };
    };
    saveStreamer: {
      payload: {
        id?: string;
        name: string;
        baseUrl: string;
        headers?: { name: string; value?: string; clear?: boolean }[];
      };
      response: AdminResult;
    };
    deleteStreamer: {
      payload: { id: string };
      response: AdminResult;
    };
    testStreamer: {
      payload: { id: string };
      response: { ok: boolean; message: UserText };
    };
    runDiagnostic: {
      payload: {
        provider: MusicSourceId;
        step: DiagnosticStepId;
        mediaUrl?: string | null;
        trackId?: string | null;
      };
      response: {
        step: DiagnosticStep;
        mediaUrl: string | null;
        trackId: string | null;
      };
    };
    saveSource: {
      payload: {
        id: MusicSourceId;
        enabled: boolean;
        proxy: ProxyRef;
        artworkProxy?: ArtworkProxyRef;
        token?: string;
        clearToken?: boolean;
        clientId?: string;
        clientSecret?: string;
        clearClientSecret?: boolean;
        refreshToken?: string;
        clearRefreshToken?: boolean;
        streaming?: {
          id?: string;
          mode: "yt-dlp" | "ydls";
          proxy: ProxyRef;
          streamerId?: string | null;
        }[] | null;
      };
      response: AdminResult;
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
    "update-yt-dlp": {
      args: void;
      response: string;
    };
  };
  push: {
    channelId: number;
    player?: PlayerStateSnapshot;
  };
  userData: PluginUserData;
};

export type {
  AdminResult,
  DiagnosticStep,
  DiagnosticStepId,
  MusicSourceId,
  PlayerActionResponse,
  PlayerQueueEntry,
  PlayerStateSnapshot,
  ProviderAvailability,
  PublicConfig,
  PublicProvider,
  TSharkord,
  UserText,
};

type PluginUserData = {
  hideCredit?: boolean;
};
