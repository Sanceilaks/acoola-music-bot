import { userError, userKey } from "../../i18n/text";
import { technicalDetail } from "../net/error-detail";

type AudioWin = {
  id: string;
  stream: ReadableStream<Uint8Array>;
  cancel: () => void;
  codec: string | null;
};

type AudioCandidate = {
  id: string;
  start: (signal: AbortSignal) => Promise<AudioWin>;
};

const MAX_PARALLEL = 4;

const firstAudio = (candidates: readonly AudioCandidate[], parent: AbortSignal): Promise<AudioWin> => {
  if (candidates.length === 0) return Promise.reject(userError("stream.none"));

  return new Promise((resolve, reject) => {
    let cursor = 0;
    let pending = 0;
    let settled = false;
    const controllers = new Map<string, AbortController>();
    const reasons: string[] = [];
    const details: string[] = [];

    const remember = (error: unknown): void => {
      const key = userKey(error) ?? "stream.failed";

      if (!reasons.includes(key)) reasons.push(key);

      const detail = technicalDetail(error);

      if (detail && !details.includes(detail)) details.push(detail);
    };

    const allFailed = (): Error =>
      userError("stream.allFailed", {
        reasons: reasons.join(", ") || "stream.failed",
        ...(details.length > 0 ? { details: details.join(" | ").slice(0, 400) } : {}),
      });

    const stopLosers = (keep: string | null): void => {
      for (const [id, controller] of controllers) {
        if (id !== keep) controller.abort();
      }
    };

    const finish = (error: Error): void => {
      if (settled) return;

      settled = true;
      stopLosers(null);
      reject(error);
    };

    const launch = (): void => {
      if (settled || parent.aborted) return;

      while (pending < MAX_PARALLEL && cursor < candidates.length) {
        const candidate = candidates[cursor];

        cursor += 1;
        if (!candidate) continue;

        const controller = new AbortController();

        controllers.set(candidate.id, controller);
        pending += 1;

        if (parent.aborted) controller.abort();

        void candidate
          .start(controller.signal)
          .then((result) => {
            pending -= 1;
            controllers.delete(candidate.id);

            if (settled || parent.aborted || controller.signal.aborted) {
              result.cancel();
              launch();

              return;
            }

            settled = true;
            stopLosers(candidate.id);
            resolve(result);
          })
          .catch((error: unknown) => {
            pending -= 1;
            controllers.delete(candidate.id);
            remember(error);

            if (settled) return;

            if (parent.aborted) {
              finish(userError("stream.cancelled"));

              return;
            }

            launch();

            if (pending === 0 && cursor >= candidates.length) {
              finish(allFailed());
            }
          });
      }

      if (!settled && pending === 0 && cursor >= candidates.length) {
        finish(parent.aborted ? userError("stream.cancelled") : allFailed());
      }
    };

    const onParent = (): void => {
      if (settled) return;

      stopLosers(null);
      finish(userError("stream.cancelled"));
    };

    if (parent.aborted) {
      finish(userError("stream.cancelled"));

      return;
    }

    parent.addEventListener("abort", onParent, { once: true });
    launch();
  });
};

export { firstAudio };
export type { AudioCandidate, AudioWin };
