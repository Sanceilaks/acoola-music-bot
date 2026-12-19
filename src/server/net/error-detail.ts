import { describeError, userKey, type MessageParams } from "../../i18n/text";
import type { StoredConfig } from "../config/model";

const SECRET_PARAM = /([?&](?:access_token|refresh_token|token|password|secret|code)=)[^&\s]+/gi;
const USERINFO = /([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi;
const AUTH_HEADER = /\b(authorization|proxy-authorization)\s*:\s*(?:(?:bearer|basic|oauth)\s+)?\S+/gi;
const BEARER = /\b(bearer|oauth)\s+\S+/gi;

const redactSecrets = (value: string, maxLength = 400): string =>
	value
		.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, "[redacted private key]")
		.replace(USERINFO, "$1")
		.replace(/(https?:\/\/[^\s?#"<>]+)[?#][^\s"<>]*/gi, "$1?[redacted]")
		.replace(AUTH_HEADER, "$1: [redacted]")
		.replace(BEARER, "$1 [redacted]")
		.replace(SECRET_PARAM, "$1[redacted]")
		.replace(/(["']?\b(?:private_?key|endpoint_pub_key|access_?token|refresh_?token|client_?secret|ytDlpCookies|username|password|token|cookie|set-cookie)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s,;}]+)/gi, "$1[redacted]")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, maxLength);

const configSecrets = (config: StoredConfig): string[] =>
	[
		config.usque.username, config.usque.password, config.ytDlpCookies,
		...Object.values(config.providers).flatMap((provider) =>
			[provider.token, provider.clientSecret, provider.refreshToken]),
		...config.proxies.flatMap((proxy) =>
			[proxy.username, proxy.password]),
		...config.streamers.flatMap((streamer) =>
			streamer.headers.map((header) =>
				header.value))
	];

const diagnosticDetail = (error: unknown, secrets: string[] = [], depth = 0): string => {
	if (depth > 4 || error == null)
		return "";

	const parts = [describeError(error)];

	if (error && typeof error === "object") {
		const record = error as Record<string, unknown>;

		for (const key of ["code", "errno", "syscall", "status"])
			if (typeof record[key] === "string" || typeof record[key] === "number")
				parts.push(`${key}=${record[key]}`);

		if (typeof record.address === "string")
			parts.push(typeof record.port === "number" ? `${record.address}:${record.port}` : record.address);

		const params = paramsOf(error);

		for (const detail of [params?.detail, params?.details])
			if (typeof detail === "string" && !parts[0]!.includes(detail))
				parts.push(detail);

		if (error instanceof AggregateError)
			for (const [index, failure] of error.errors.slice(0, 10).entries())
				parts.push(`attempt ${index + 1}: ${diagnosticDetail(failure, secrets, depth + 1)}`);

		if (record.cause)
			parts.push(diagnosticDetail(record.cause, secrets, depth + 1));
	}

	let detail = parts.filter(Boolean).join(" | ");

	for (const secret of secrets.filter(Boolean).sort((a, b) =>
		b.length - a.length))
		detail = detail.replaceAll(secret, "[redacted]");

	return redactSecrets(detail, 8192);
};

const paramsOf = (error: unknown): MessageParams | undefined =>
	error && typeof error === "object" && "userParams" in error
		? (error as { userParams?: MessageParams }).userParams
		: undefined;

const technicalDetail = (error: unknown, depth = 0): string => {
	if (depth > 4 || error == null)
		return "";

	if (typeof error === "string")
		return redactSecrets(error);

	if (typeof error !== "object")
		return "";

	const record = error as Record<string, unknown>;
	const saved = paramsOf(error);

	const savedDetail = [saved?.detail, saved?.details].filter((value): value is string =>
		typeof value === "string" && value.trim().length > 0);

	if (userKey(error))
		return redactSecrets(savedDetail.join(" | "));

	const parts: string[] = [];

	for (const name of ["code", "errno", "syscall"] as const) {
		const value = record[name];

		if (typeof value === "string" || typeof value === "number")
			parts.push(String(value));
	}

	if (typeof record.address === "string")
		parts.push(typeof record.port === "number" ? `${record.address}:${record.port}` : record.address);

	if (typeof record.status === "number") {
		const statusText = typeof record.statusText === "string" ? record.statusText.trim() : "";

		parts.push(statusText ? `HTTP ${record.status} ${statusText}` : `HTTP ${record.status}`);
	}

	if (error instanceof Error && error.message.trim())
		parts.push(redactSecrets(error.message));

	const own = parts.filter(Boolean).join(" ");
	const cause = technicalDetail(record.cause, depth + 1);
	const combined = cause && cause !== own ? (own ? `${own} | ${cause}` : cause) : own;

	return redactSecrets(combined);
};

export { configSecrets, diagnosticDetail, redactSecrets, technicalDetail };
