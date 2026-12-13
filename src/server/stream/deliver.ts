import { plansFor, type MusicProviderId, type StoredConfig } from "../config/model";
import { userError } from "../../i18n/text";
import type { ResolvedAudio } from "../sources/types";
import { firstAudio } from "./race";
import { openYdls } from "./ydls";
import { openYtDlp } from "./ytdlp";

const START_TIMEOUT_MS = 20_000;

const openProviderAudio = async (
  config: StoredConfig,
  provider: Extract<MusicProviderId, "youtube" | "spotify">,
  mediaUrl: string,
  signal: AbortSignal,
): Promise<ResolvedAudio> => {
  const plans = plansFor(config, provider, mediaUrl);

  if (plans.length === 0) throw userError("stream.none");

  const winner = await firstAudio(
    plans.map((plan) => ({
      id: plan.id,
      start: async (child) => {
        const timeout = AbortSignal.timeout(START_TIMEOUT_MS);
        const opened =
          plan.mode === "ydls" && plan.streamer
            ? await openYdls(plan.streamer.baseUrl, plan.streamer.headers, plan.mediaUrl, plan.proxy, child, timeout)
            : await openYtDlp(plan.mediaUrl, plan.proxy, child, timeout);

        if (timeout.aborted && !child.aborted) {
          opened.cancel();
          throw userError("stream.timeout");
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
  );

  const audio: ResolvedAudio = {
    url: "pipe:0",
    preview: false,
    decryptionKey: null,
    codec: winner.codec,
    remove: async () => {
      winner.cancel();
    },
    body: { stream: winner.stream, cancel: winner.cancel },
    reopen: (next) => openProviderAudio(config, provider, mediaUrl, next),
  };

  return audio;
};

export { openProviderAudio };
