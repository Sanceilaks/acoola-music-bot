import { plansFor, type MusicProviderId, type StoredConfig } from "../config/model";
import { userError } from "../../i18n/text";
import type { ResolvedAudio } from "../sources/types";
import { failureLine, streamingOptionLabel, type StreamLog } from "./label";
import { firstAudio } from "./race";
import { openYdls } from "./ydls";
import { openYtDlp } from "./ytdlp";

const START_TIMEOUT_MS = 20_000;

const optionLabel = (
  config: StoredConfig,
  provider: Extract<MusicProviderId, "youtube" | "spotify" | "soundcloud">,
  plan: ReturnType<typeof plansFor>[number],
): string => {
  const saved = config.providers[provider].streaming?.find((entry) => entry.id === plan.id) ?? null;
  const streamer = saved?.streamerId
    ? config.streamers.find((item) => item.id === saved.streamerId)
    : null;

  return streamingOptionLabel({
    mode: plan.mode,
    proxy: plan.proxy,
    streamerName: streamer?.name ?? null,
  });
};

const openProviderAudio = async (
  config: StoredConfig,
  provider: Extract<MusicProviderId, "youtube" | "spotify" | "soundcloud">,
  mediaUrl: string,
  signal: AbortSignal,
  log?: StreamLog,
): Promise<ResolvedAudio> => {
  const plans = plansFor(config, provider, mediaUrl);

  if (plans.length === 0) throw userError("stream.none");

  const labels = new Map(plans.map((plan) => [plan.id, optionLabel(config, provider, plan)]));
  const winner = await firstAudio(
    plans.map((plan) => ({
      id: plan.id,
      start: async (child) => {
        const timeout = AbortSignal.timeout(START_TIMEOUT_MS);
        const opened =
          plan.mode === "ydls" && plan.streamer
            ? await openYdls(plan.streamer.baseUrl, plan.streamer.headers, plan.mediaUrl, plan.proxy, child, timeout)
            : await openYtDlp(plan.mediaUrl, plan.proxy, child, timeout, config.ytDlpCookies);

        if (timeout.aborted && !child.aborted) {
          opened.cancel();
          throw userError("stream.timeout", { detail: "audio was ready only after the start deadline" });
        }

        return {
          id: plan.id,
          stream: opened.stream,
          cancel: opened.cancel,
          codec: "m4a",
        };
      },
    })),
    signal,
    {
      failed: (id, error) => {
        log?.error(`Streaming option failed: ${labels.get(id) ?? id}`, failureLine(error));
      },
    },
  );

  const audio: ResolvedAudio = {
    url: "pipe:0",
    preview: false,
    decryptionKey: null,
    codec: winner.codec,
    route: labels.get(winner.id) ?? winner.id,
    remove: async () => {
      winner.cancel();
    },
    body: { stream: winner.stream, cancel: winner.cancel },
    reopen: (next) => openProviderAudio(config, provider, mediaUrl, next, log),
  };

  return audio;
};

export { openProviderAudio };
