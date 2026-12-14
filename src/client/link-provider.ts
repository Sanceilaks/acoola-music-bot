import type { MusicSourceId } from "../contract";

const SPOTIFY_URI = /^spotify:(track|album|playlist):[A-Za-z0-9]+$/i;
const YANDEX_MUSIC_HOST = /(?:^|\.)music\.yandex\.(?:ru|com|net|kz|by|uz|ua)$/i;

const providerForLink = (query: string): MusicSourceId | null => {
  const trimmed = query.trim();

  if (!trimmed) return null;
  if (SPOTIFY_URI.test(trimmed)) return "spotify";

  let host = "";

  try {
    host = new URL(trimmed).hostname.toLowerCase();
  } catch {
    return null;
  }

  if (host === "soundcloud.com" || host.endsWith(".soundcloud.com") || host === "snd.sc") {
    return "soundcloud";
  }
  if (host === "open.spotify.com" || host.endsWith(".spotify.com")) return "spotify";
  if (host === "youtu.be" || host === "youtube.com" || host.endsWith(".youtube.com")) return "youtube";
  if (YANDEX_MUSIC_HOST.test(host)) return "yandex";

  return null;
};

export { providerForLink };
