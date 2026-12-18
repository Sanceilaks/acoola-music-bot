import { createHash } from "crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import type { EffectiveProxy } from "../config/model";
import { userError } from "../../i18n/text";

type ProxyFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

// Cached provider clients can serve concurrent requests with independent signals.
const metadataSignal = new AsyncLocalStorage<AbortSignal | undefined>();

const cancellableFetch = (fetchImpl: ProxyFetch): ProxyFetch =>
	(input, init) => {
		const signal = metadataSignal.getStore();

		if (!signal)
			return fetchImpl(input, init);

		signal.throwIfAborted();

		const upstreamSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);

		return fetchImpl(input, { ...init, signal: upstreamSignal ? AbortSignal.any([signal, upstreamSignal]) : signal });
	};

type BunInit = RequestInit & { proxy?: Bun.FetchProxyOption };

// Bun 1.4.5 documents fetch proxies as http:// and https://, including
// username:password and CONNECT. SOCKS throws UnsupportedProxyProtocol, so
// SOCKS5 is only handed to local yt-dlp.
// A FetchSession per endpoint keeps that proxy's connections in one pool.
// Plain fetch reused a connection after the proxy credentials changed.
const sessions = new Map<string, Bun.FetchSession>();

const sessionFor = (endpoint: string): Bun.FetchSession => {
	const existing = sessions.get(endpoint);

	if (existing)
		return existing;

	const created = new Bun.FetchSession({
		proxy: { url: endpoint, respectNoProxy: false },
		keepAlive: true
	});

	sessions.set(endpoint, created);

	return created;
};

const withoutProxy = (init?: RequestInit): RequestInit => {
	if (!init || !("proxy" in init))
		return init ?? {};

	const rest = { ...init } as BunInit;

	delete rest.proxy;

	return rest;
};

const createFetch = (proxy: EffectiveProxy): ProxyFetch => {
	if (proxy.kind === "direct")
		return (input, init) =>
			fetch(input, { ...withoutProxy(init), proxy: false } as RequestInit);

	if (proxy.protocol !== "http" && proxy.protocol !== "https")
		return () =>
			Promise.reject(userError("admin.proxyTransport"));

	const session = sessionFor(proxy.endpoint);

	return (input, init) =>
		session.fetch(input as string | URL | Request, withoutProxy(init));
};

const proxiedFetch = (
	proxy: EffectiveProxy,
	input: RequestInfo | URL,
	init?: RequestInit
): Promise<Response> =>
	createFetch(proxy)(input, init);

const directFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
	proxiedFetch({ kind: "direct" }, input, init);

const proxyKey = (proxy: EffectiveProxy): string =>
	proxy.kind === "direct"
		? "direct"
		: createHash("sha256").update(`${proxy.protocol}\0${proxy.endpoint}`).digest("hex");

export { cancellableFetch, createFetch, directFetch, metadataSignal, proxiedFetch, proxyKey };
export type { ProxyFetch };
