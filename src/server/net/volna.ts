import { text, userError } from "../../i18n/text";
import { assertVolnaTrust, type EffectiveProxy, type StoredStreamer } from "../config/model";
import { isDeadline } from "../stream/deadline";
import { probeAudio, type ProbedBody } from "../stream/probe";
import { createFetch } from "./fetch";

const TOKEN_HEADER = "X-Yandex-Music-Token";

const ERROR_CODES = new Set([
	"invalid_url", "unsupported_source",
	"yandex_token_required", "invalid_yandex_token_header", "invalid_yandex_token",
	"yandex_unsupported_path", "yandex_not_found", "yandex_unavailable", "yandex_bad_response",
	"soundcloud_unsupported_path", "soundcloud_not_found", "soundcloud_unavailable", "soundcloud_bad_response",
	"youtube_unsupported_path", "youtube_live_unsupported", "youtube_not_found", "youtube_playback_restricted",
	"youtube_no_audio", "youtube_unavailable", "youtube_bad_response", "youtube_solver_failed", "youtube_solver_busy",
	"youtube_search_unavailable", "youtube_search_bad_response",
	"spotify_unsupported_path", "spotify_not_found", "spotify_youtube_no_match", "spotify_unavailable",
	"spotify_bad_response", "spotify_playlist_incomplete",
	"yandex_album_unavailable", "yandex_album_incomplete", "spotify_album_incomplete", "youtube_collection_incomplete"
]);

const requestVolna = async (
	server: StoredStreamer,
	proxy: EffectiveProxy,
	endpoint: "metadata" | "stream" | "health",
	signal: AbortSignal,
	mediaUrl?: string,
	yandexToken?: string
): Promise<Response> => {
	const url = new URL(server.baseUrl);

	url.pathname = url.pathname.replace(/\/+$/, "") + (endpoint === "health" ? "/healthz" : `/api/v1/${endpoint}`);
	url.search = "";
	url.hash = "";

	if (mediaUrl)
		url.searchParams.set("url", mediaUrl);

	const headers = new Headers(server.headers.map(({ name, value }): [string, string] =>
		[name, value]));

	headers.delete(TOKEN_HEADER);

	if (yandexToken !== undefined) {
		assertVolnaTrust(server, proxy);

		if (!yandexToken)
			throw userError("auth.missing");

		headers.set(TOKEN_HEADER, yandexToken);
	}

	return createFetch(proxy)(url, { headers, signal, redirect: "manual" });
};

const readShortBody = async (response: Response, limit: number): Promise<string> => {
	const reader = response.body?.getReader();

	if (!reader)
		return "";

	const decoder = new TextDecoder();
	let raw = "";
	let bytes = 0;

	try {
		while (bytes < limit) {
			const { done, value } = await reader.read();

			if (done)
				break;

			const chunk = value.subarray(0, limit - bytes);

			bytes += chunk.length;
			raw += decoder.decode(chunk, { stream: true });
		}
	} finally {
		void reader.cancel().catch(() =>
			undefined);
		reader.releaseLock();
	}

	return raw + decoder.decode();
};

const responseError = async (response: Response): Promise<Error> => {
	const raw = await readShortBody(response, 512);
	let code: unknown;

	try {
		code = JSON.parse(raw)?.error;
	} catch {
		// A proxy or reverse proxy can return an HTML error.
	}

	const known = typeof code === "string" && ERROR_CODES.has(code) ? code : null;

	return userError("volna.http", {
		status: response.status,
		code: known ?? "—",
		detail: known ? `HTTP ${response.status} (${known})` : `HTTP ${response.status}`
	});
};

const readVolnaMetadata = async (
	server: StoredStreamer,
	proxy: EffectiveProxy,
	mediaUrl: string,
	yandexToken?: string,
	cancelled?: AbortSignal
): Promise<unknown> => {
	const timeout = AbortSignal.timeout(20_000);
	const signal = cancelled ? AbortSignal.any([cancelled, timeout]) : timeout;

	try {
		const response = await requestVolna(server, proxy, "metadata", signal, mediaUrl, yandexToken);

		if (!response.ok)
			throw await responseError(response);

		try {
			return await response.json();
		} catch (error) {
			if (error instanceof SyntaxError)
				throw userError("volna.metadataInvalid");

			throw error;
		}
	} catch (error) {
		if (error instanceof Error && "userKey" in error)
			throw error;

		throw userError(signal.aborted ? "volna.timeout" : "volna.unavailable", {}, error);
	}
};

const openVolna = async (
	server: StoredStreamer,
	proxy: EffectiveProxy,
	mediaUrl: string,
	signal: AbortSignal,
	deadline: AbortSignal,
	yandexToken?: string
): Promise<ProbedBody> => {
	const request = new AbortController();
	const startup = AbortSignal.any([signal, deadline]);

	const stop = (): void =>
		request.abort(startup.reason);

	const cancel = (): void => {
		signal.removeEventListener("abort", cancel);
		request.abort();
	};

	if (startup.aborted)
		stop();
	else
		startup.addEventListener("abort", stop, { once: true });

	try {
		const response = await requestVolna(server, proxy, "stream", request.signal, mediaUrl, yandexToken);

		if (!response.ok)
			throw await responseError(response);

		if (!response.body)
			throw userError("stream.invalid");

		const body = await probeAudio(response.body, request.signal);

		startup.throwIfAborted();

		signal.addEventListener("abort", cancel, { once: true });

		return { stream: body.stream, cancel: () => {
			body.cancel();
			cancel();
		} };
	} catch (error) {
		cancel();

		if (isDeadline(startup))
			throw userError("stream.timeout", {}, error);

		if (signal.aborted)
			throw userError("stream.cancelled");

		if (error instanceof Error && "userKey" in error)
			throw error;

		if (error instanceof Error && error.message === "invalid-audio")
			throw userError("stream.invalid", {}, error);

		throw userError("volna.unavailable", {}, error);
	} finally {
		startup.removeEventListener("abort", stop);
	}
};

const checkVolna = async (server: StoredStreamer, proxy: EffectiveProxy, onFailure?: (error: unknown) => void) => {
	try {
		const response = await requestVolna(server, proxy, "health", AbortSignal.timeout(8000));

		if (!response.ok) {
			await response.body?.cancel();
			onFailure?.(new Error(`Volna health check failed: HTTP ${response.status}`));

			return { ok: false, message: text("volna.healthHttp", { status: response.status }) };
		}

		const ok = (await readShortBody(response, 16)).trim() === "ok";

		if (!ok)
			onFailure?.(new Error("Volna health check returned an unexpected response body"));

		return { ok, message: text(ok ? "volna.healthOk" : "volna.healthInvalid") };
	} catch (error) {
		onFailure?.(error);

		return { ok: false, message: text("admin.testUnreachable") };
	}
};

export { checkVolna, openVolna, readVolnaMetadata };
