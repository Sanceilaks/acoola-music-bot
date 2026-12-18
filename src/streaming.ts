export type MusicProviderId = "youtube" | "spotify" | "soundcloud" | "yandex";

export type StreamMode = "yt-dlp" | "ydls" | "raw-link" | "volna";

export type StreamerKind = "ydls" | "volna";

export const defaultStreamingProxy = (mode: StreamMode): string =>
  mode === "ydls" || mode === "volna" ? "inherit-instance" : "inherit-service";

const STREAMING_CAPABILITIES = {
  youtube: { modes: ["yt-dlp", "ydls", "volna"], defaultMode: "yt-dlp" },
  spotify: { modes: ["yt-dlp", "ydls", "volna"], defaultMode: "yt-dlp" },
  soundcloud: { modes: ["raw-link", "yt-dlp", "ydls", "volna"], defaultMode: "raw-link" },
  yandex: { modes: ["raw-link", "volna"], defaultMode: "raw-link" },
} as const;

const STREAM_MODE_VALUES = new Set(Object.values(STREAMING_CAPABILITIES).flatMap(({ modes }) => modes));

export const streamingModes = (provider: MusicProviderId): readonly StreamMode[] =>
  STREAMING_CAPABILITIES[provider].modes;

export const defaultStreamingMode = (provider: MusicProviderId): StreamMode =>
  STREAMING_CAPABILITIES[provider].defaultMode;

export const isStreamingMode = (value: unknown): value is StreamMode =>
  typeof value === "string" && STREAM_MODE_VALUES.has(value as StreamMode);

export const supportsStreamingMode = (
  provider: MusicProviderId,
  mode: StreamMode,
): boolean => streamingModes(provider).includes(mode);
