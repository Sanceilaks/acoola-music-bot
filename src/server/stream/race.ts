import { userError, userKey } from "../../i18n/text";
import { technicalDetail } from "../net/error-detail";
import { isDeadline } from "./deadline";
import type { ResolvedAudio } from "../sources/types";

type AudioWin = {
  id: string;
  stream: ReadableStream<Uint8Array>;
  cancel: () => void;
  codec: string | null;
  audio?: ResolvedAudio;
};

type AudioCandidate = {
  id: string;
  start: (signal: AbortSignal) => Promise<AudioWin>;
};

type AudioReport = {
  failed?: (id: string, error: unknown) => void;
};

const MAX_PARALLEL = 4;

const firstAudio = (
  candidates: readonly AudioCandidate[],
  parent: AbortSignal,
  report?: AudioReport,
): Promise<AudioWin> => {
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

    const deadlineFailure = (): Error =>
      userError("stream.timeout", {
        ...(details.length > 0 ? { detail: details.join(" | ").slice(0, 400) } : {}),
      });

    const giveUp = (): Error => {
      if (!parent.aborted) return allFailed();

      return isDeadline(parent) ? deadlineFailure() : userError("stream.cancelled");
    };

    const stopLosers = (keep: string | null, reason?: unknown): void => {
      for (const [id, controller] of controllers) {
        if (id !== keep) controller.abort(reason);
      }
    };

    const finish = (error: Error): void => {
      if (settled) return;

      settled = true;
      stopLosers(null, isDeadline(parent) ? parent.reason : undefined);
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

              if (!settled && pending === 0 && (parent.aborted || cursor >= candidates.length)) {
                finish(giveUp());
              } else {
                launch();
              }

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

            if (!settled && userKey(error) !== "stream.cancelled") {
              report?.failed?.(candidate.id, error);
            }

            if (settled) return;

            if (parent.aborted && !isDeadline(parent)) {
              finish(userError("stream.cancelled"));

              return;
            }

            launch();

            if (pending === 0 && (cursor >= candidates.length || parent.aborted)) {
              finish(giveUp());
            }
          });
      }

      if (!settled && pending === 0 && cursor >= candidates.length) {
        finish(giveUp());
      }
    };

    const onParent = (): void => {
      if (settled) return;

      if (!isDeadline(parent)) {
        stopLosers(null);
        finish(userError("stream.cancelled"));

        return;
      }

      stopLosers(null, parent.reason);

      if (pending === 0) finish(deadlineFailure());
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
export type { AudioCandidate, AudioReport, AudioWin };
