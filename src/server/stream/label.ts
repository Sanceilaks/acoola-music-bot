import type { StreamMode } from "../../streaming";
import type { EffectiveProxy } from "../config/model";
import { configSecrets, diagnosticDetail } from "../net/error-detail";
import { getConfig } from "../config/runtime";

type StreamLog = {
	error: (message: string, detail?: string) => void;
};

const failureLine = (error: unknown): string =>
	diagnosticDetail(error, configSecrets(getConfig()));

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

	if (plan.mode === "raw-link")
		return routeLabel("Raw link", plan.proxy);

	return routeLabel("Local yt-dlp", plan.proxy);
};

export { failureLine, routeLabel, streamingOptionLabel };
export type { StreamLog };
