import type { StreamMode } from "../../streaming";
import { describeError } from "../../i18n/text";
import type { EffectiveProxy } from "../config/model";
import { technicalDetail } from "../net/error-detail";

type StreamLog = {
  error: (message: string, detail?: string) => void;
};

const failureLine = (error: unknown): string => {
  const summary = describeError(error);
  const detail = technicalDetail(error);

  if (!detail || summary.includes(detail)) return summary;

  return `${summary} ${detail}`;
};

const routeLabel = (name: string, proxy: EffectiveProxy): string =>
  proxy.kind === "direct" ? `${name} directly` : `${name} through proxy ${proxy.name}`;

const streamingOptionLabel = (plan: {
  mode: StreamMode;
  proxy: EffectiveProxy;
  streamerName?: string | null;
}): string => {
  if (plan.mode === "ydls" || plan.mode === "volna") {
    const kind = plan.mode === "volna" ? "Volna" : "YDLS";
    const name = plan.streamerName?.trim();

    return routeLabel(name ? `${kind} ${name}` : kind, plan.proxy);
  }

  if (plan.mode === "raw-link") return routeLabel("Raw link", plan.proxy);

  return routeLabel("Local yt-dlp", plan.proxy);
};

export { failureLine, routeLabel, streamingOptionLabel };
export type { StreamLog };
