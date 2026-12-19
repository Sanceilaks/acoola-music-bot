import { isIP } from "node:net";
import type { EffectiveProxy } from "../config/model";
import { text, userError, type UserText } from "../../i18n/text";
import type { ProxyFetch } from "../net/fetch";

const EXIT_IP_URL = "https://api.ipify.org";

type CheckResult = { ok: boolean; message: UserText };

type StreamerHeader = { name: string; value: string };

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

const BLOCKED_HEADERS = new Set([
	"host",
	"content-length",
	"transfer-encoding",
	"connection",
	"keep-alive",
	"upgrade",
	"te",
	"trailer",
	"proxy-authorization",
	"proxy-connection"
]);

const readText = async (response: Response, max: number): Promise<string> => {
	const reader = response.body?.getReader();

	if (!reader)
		return "";

	const chunks: Uint8Array[] = [];
	let size = 0;

	while (size < max) {
		const { done, value } = await reader.read();

		if (done || !value)
			break;

		chunks.push(value);
		size += value.byteLength;
	}

	await reader.cancel().catch(() =>
		undefined);

	return new TextDecoder().decode(Buffer.concat(chunks)).slice(0, max);
};

const parseExitIp = (body: string): string | null => {
	const value = body.trim();

	return isIP(value) === 0 ? null : value;
};

const ydlsProbeUrl = (baseUrl: string): string => {
	const url = new URL(baseUrl);

	url.username = "";
	url.password = "";
	url.searchParams.set("format", "m4a");
	url.searchParams.delete("url");

	return url.toString();
};

const headerIssue = (headers: readonly StreamerHeader[]): "admin.headerName" | "admin.headerValue" | null => {
	const seen = new Set<string>();

	for (const header of headers) {
		const name = header.name.trim();
		const key = name.toLowerCase();

		if (!HEADER_NAME.test(name) || BLOCKED_HEADERS.has(key) || seen.has(key))
			return "admin.headerName";

		seen.add(key);

		if (!header.value || /[\r\n]/.test(header.value) || header.value.length > 4096)
			return "admin.headerValue";
	}

	return null;
};

const streamerResult = (status: number, headers: readonly StreamerHeader[]): CheckResult => {
	const rejected = status === 401 || status === 403;
	const params = { status };

	if (headers.length === 0)
		return {
			ok: !rejected,
			message: text(rejected ? "admin.testNeedsHeaders" : "admin.testNoHeaders", params)
		};

	return {
		ok: !rejected,
		message: text(rejected ? "admin.testHeadersRejected" : "admin.testHeadersAccepted", params)
	};
};

const exitIpCheck = async (request: ProxyFetch, proxy: EffectiveProxy, onFailure?: (error: unknown) => void): Promise<CheckResult> => {
	if (proxy.kind === "proxy" && proxy.protocol !== "http" && proxy.protocol !== "https") {
		onFailure?.(userError("admin.proxyTransport"));

		return { ok: false, message: text("admin.proxyTransport") };
	}

	try {
		const response = await request(EXIT_IP_URL, { signal: AbortSignal.timeout(8000) });
		const ip = parseExitIp(await readText(response, 64));

		if (!response.ok || !ip) {
			onFailure?.(new Error(`Exit IP request failed: HTTP ${response.status}; valid IP response=${!!ip}`));

			return { ok: false, message: text("admin.testFailed") };
		}

		return { ok: true, message: text("admin.testExitIp", { ip }) };
	} catch (error) {
		onFailure?.(error);

		return { ok: false, message: text("admin.testFailed") };
	}
};

const streamerCheck = async (
	request: ProxyFetch,
	baseUrl: string,
	headers: readonly StreamerHeader[],
	onFailure?: (error: unknown) => void
): Promise<CheckResult> => {
	const issue = headerIssue(headers);

	if (issue) {
		onFailure?.(userError(issue));

		return { ok: false, message: text(issue) };
	}

	const sent: Record<string, string> = {};

	for (const header of headers)
		sent[header.name] = header.value;

	try {
		const response = await request(ydlsProbeUrl(baseUrl), {
			headers: sent,
			redirect: "manual",
			signal: AbortSignal.timeout(8000)
		});

		await response.body?.cancel().catch(() =>
			undefined);

		const result = streamerResult(response.status, headers);

		if (!result.ok)
			onFailure?.(new Error(`YDLS connection check failed: HTTP ${response.status}`));

		return result;
	} catch (error) {
		onFailure?.(error);

		return { ok: false, message: text("admin.testUnreachable") };
	}
};

export { exitIpCheck, headerIssue, parseExitIp, streamerCheck, ydlsProbeUrl };
export type { CheckResult };
