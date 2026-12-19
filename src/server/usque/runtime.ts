import fs from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import { getDataDir, getUsqueBinaryPath } from "../paths";
import { downloadUsque, isUsqueDownloading } from "../downloads";
import { getConfig } from "../config/runtime";
import { resolveUsqueRegistrationProxy, usqueProxyUrl, type StoredConfig, type StoredUsque } from "../config/model";
import { createFetch } from "../net/fetch";
import type { TMusicContext } from "../context";
import { text, userError, type UserText } from "../../i18n/text";
import { checkSocksWarp } from "./socks-check";
import { configSecrets, diagnosticDetail, redactSecrets } from "../net/error-detail";
import { logFailure } from "../logging";

type UsqueStatus = {
	installed: boolean;
	version: string | null;
	registered: boolean;
	process: "stopped" | "running" | "restarting";
	connection: "unknown" | "connected" | "disconnected";
	downloading: boolean;
	supportsHttp2: boolean;
	supportsSni: boolean;
};

type UsqueCheck = { ok: boolean; message: UserText };

let processHandle: ReturnType<typeof Bun.spawn> | null = null;
let restartTimer: ReturnType<typeof setTimeout> | null = null;
let healthTimer: ReturnType<typeof setInterval> | null = null;
let generation = 0;
let failures = 0;
let shuttingDown = false;
let connection: UsqueStatus["connection"] = "unknown";
let versionCache: string | null = null;
const helpCache = new Map<string, string>();
let logger: TMusicContext["logger"] | null = null;
let installPromise: Promise<void> | null = null;
let startPromise: Promise<void> | null = null;

const registrationPath = (): string =>
	path.join(getDataDir(), "usque", "registration.json");

const activePath = (): string =>
	path.join(getDataDir(), "usque", "active.json");

const exists = async (target: string): Promise<boolean> => {
	try {
		return (await fs.stat(target)).isFile();
	} catch {
		return false;
	}
};

const registration = async (report?: (reason: string) => void): Promise<Record<string, unknown> | null> => {
	try {
		const data = JSON.parse(await fs.readFile(registrationPath(), "utf8")) as Record<string, unknown>;

		const missing = ["private_key", "endpoint_pub_key", "id", "access_token"].filter((key) =>
			typeof data?.[key] !== "string");

		if (missing.length) {
			report?.(`Registration file has missing or invalid fields: ${missing.join(", ")}`);

			return null;
		}

		return data;
	} catch (error) {
		report?.(error instanceof SyntaxError ? "Registration file is not valid JSON" : diagnosticDetail(error));

		return null;
	}
};

const readBoundedText = async (stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<string> => {
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	let bytes = 0;
	let output = "";

	try {
		while (bytes < maxBytes) {
			const { done, value } = await reader.read();

			if (done || !value)
				break;

			const limited = value.subarray(0, maxBytes - bytes);

			bytes += limited.byteLength;
			output += decoder.decode(limited, { stream: true });
		}
	} finally {
		await reader.cancel().catch(() => {});
		reader.releaseLock();
	}

	return output;
};

const registrationEnv = (config: StoredConfig, inherited: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
	const env = { ...inherited };

	// Go reads these variables once per process. Isolate the registration route
	// from the host environment, including NO_PROXY bypasses.
	for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy"])
		delete env[key];

	const proxy = resolveUsqueRegistrationProxy(config);

	if (proxy.kind === "proxy") {
		env.HTTPS_PROXY = proxy.endpoint;
		env.HTTP_PROXY = proxy.endpoint;
	}

	return env;
};

const cli = async (args: string[], timeoutMs = 15_000, env?: NodeJS.ProcessEnv): Promise<{ code: number; output: string; stdout: string; stderr: string; timedOut: boolean; signal: string | null }> => {
	const child = Bun.spawn([getUsqueBinaryPath(), ...args], { stdout: "pipe", stderr: "pipe", stdin: "ignore", env });
	let timedOut = false;

	const timer = setTimeout(() => {
		timedOut = true;
		child.kill();
	}, timeoutMs);

	try {
		const [stdout, stderr, code] = await Promise.all([
			readBoundedText(child.stdout, 64 * 1024),
			readBoundedText(child.stderr, 64 * 1024),
			child.exited
		]);

		return { code, output: `${stdout}\n${stderr}`.slice(0, 64 * 1024), stdout, stderr, timedOut, signal: child.signalCode };
	} finally {
		clearTimeout(timer);
	}
};

const version = async (): Promise<string | null> => {
	if (!(await exists(getUsqueBinaryPath()))) {
		versionCache = null;

		return null;
	}

	if (versionCache)
		return versionCache;

	try {
		const result = await cli(["version"]);

		versionCache = result.output.match(/usque version:\s*(\S+)/)?.[1] ?? null;

		if ((!versionCache || result.code !== 0 || result.timedOut) && logger)
			logFailure(logger, "Usque version check failed", new Error(`exit=${result.code}, timedOut=${result.timedOut}; output: ${registrationOutput(result.output)}`));
	} catch (error) {
		versionCache = null;

		if (logger)
			logFailure(logger, "Usque version check failed", error);
	}

	return versionCache;
};

const modeCommand = (settings: StoredUsque): string => {
	if (settings.mode === "l4")
		return settings.proxyType === "http" ? "l4-http-proxy" : "l4-socks";

	return settings.proxyType === "http" ? "http-proxy" : "socks";
};

const modeHelp = async (command: string): Promise<string> => {
	const cached = helpCache.get(command);

	if (cached)
		return cached;

	const result = await cli([command, "--help"]);

	if (result.code !== 0)
		throw userError("usque.unsupportedMode", {}, new Error(`${command} --help failed: exit=${result.code}, timedOut=${result.timedOut}; output: ${registrationOutput(result.output)}`));

	helpCache.set(command, result.output);

	return result.output;
};

const buildProcessArgs = (settings: StoredUsque, help: string, configPath: string): string[] => {
	const command = modeCommand(settings);

	if (!help.includes("--bind") || !help.includes("--port"))
		throw userError("usque.unsupportedMode");

	if (settings.mode === "l4" && settings.transport === "h2")
		throw userError("usque.l4Http2");

	const args = ["--config", configPath, command, "--bind", "127.0.0.1"];

	if (settings.listenPort !== null)
		args.push("--port", String(settings.listenPort));

	if (settings.endpointPort !== null) {
		if (!help.includes("--connect-port"))
			throw userError("usque.unsupportedOption");

		args.push("--connect-port", String(settings.endpointPort));
	}

	if (settings.endpointAddress && isIP(settings.endpointAddress) === 6) {
		if (!help.includes("--ipv6"))
			throw userError("usque.unsupportedOption");

		args.push("--ipv6");
	}

	if (settings.transport === "h2") {
		if (!help.includes("--http2"))
			throw userError("usque.unsupportedOption");

		args.push("--http2");
	}

	if (settings.sni && settings.mode === "standard") {
		if (!help.includes("--sni-address"))
			throw userError("usque.unsupportedOption");

		args.push("--sni-address", settings.sni);
	}

	if (settings.username && settings.password) {
		if (!help.includes("--username") || !help.includes("--password"))
			throw userError("usque.unsupportedOption");

		args.push("--username", settings.username, "--password", settings.password);
	}

	return args;
};

const processArgs = async (settings: StoredUsque): Promise<string[]> =>
	buildProcessArgs(settings, await modeHelp(modeCommand(settings)), activePath());

const writeActiveConfig = async (settings: StoredUsque): Promise<void> => {
	const source = await registration();

	if (!source)
		throw userError("usque.notRegistered");

	if (settings.endpointAddress) {
		const family = isIP(settings.endpointAddress);

		if (family === 0)
			throw userError("usque.invalidEndpoint");

		source[`endpoint_${settings.transport === "h2" ? "h2_" : ""}v${family}`] = settings.endpointAddress;
	}

	await fs.mkdir(path.dirname(activePath()), { recursive: true, mode: 0o700 });
	await fs.writeFile(activePath(), JSON.stringify(source), { mode: 0o600 });
	await fs.chmod(activePath(), 0o600);
};

const clearTimers = (): void => {
	if (restartTimer)
		clearTimeout(restartTimer);

	if (healthTimer)
		clearInterval(healthTimer);

	restartTimer = null;
	healthTimer = null;
};

const stopUsque = async (): Promise<void> => {
	generation++;
	clearTimers();

	const pending = startPromise;

	if (pending)
		await pending.catch(() => {});

	generation++;

	const child = processHandle;

	processHandle = null;
	connection = "unknown";

	if (child) {
		child.kill();

		const exited = await Promise.race([child.exited.then(() =>
			true), Bun.sleep(3000).then(() =>
			false)]);

		if (!exited) {
			child.kill(9);
			await child.exited;
		}
	}

	await fs.rm(activePath(), { force: true }).catch((error: unknown) => {
		if (logger)
			logFailure(logger, "Failed to remove the active Usque configuration", error);
	});
};

const startUsque = (): Promise<void> => {
	if (shuttingDown || !getConfig().usque.enabled || processHandle || restartTimer)
		return startPromise ?? Promise.resolve();

	if (startPromise)
		return startPromise;

	const run = (async () => {
		if (!(await exists(getUsqueBinaryPath())) || !(await registration()))
			return;

		const settings = getConfig().usque;
		const currentGeneration = ++generation;

		await writeActiveConfig(settings);

		const args = await processArgs(settings);

		if (generation !== currentGeneration || processHandle || shuttingDown)
			return;

		const child = Bun.spawn([getUsqueBinaryPath(), ...args], {
			stdin: "ignore",
			stdout: "ignore",
			stderr: "pipe"
		});

		let stderrTail = "";

		const readStderr = (async () => {
			const reader = child.stderr.getReader();
			const decoder = new TextDecoder();

			try {
				while (true) {
					const { done, value } = await reader.read();

					if (done)
						break;

					stderrTail = (stderrTail + decoder.decode(value, { stream: true })).slice(-64 * 1024);
				}
			} finally {
				reader.releaseLock();
			}
		})().catch((error: unknown) => {
			if (logger && generation === currentGeneration && !shuttingDown)
				logFailure(logger, "Failed to read Usque stderr", error);
		});

		processHandle = child;
		connection = "unknown";

		const began = Date.now();

		void child.exited.then(async (code) => {
			await readStderr;

			if (generation !== currentGeneration || shuttingDown)
				return;

			processHandle = null;

			if (healthTimer)
				clearInterval(healthTimer);

			healthTimer = null;
			connection = "disconnected";
			failures = Date.now() - began > 30_000 ? 0 : failures + 1;

			const delay = Math.min(30_000, 1000 * 2 ** Math.min(failures, 5));

			logger?.error("Usque process exited", `mode=${modeCommand(settings)}, code=${code}, signal=${child.signalCode ?? "none"}; retry in ${delay} ms; stderr: ${registrationOutput(stderrTail)}`);
			restartTimer = setTimeout(() => {
				restartTimer = null;
				void startUsque().catch(() => {
					connection = "disconnected";
				});
			}, delay);
		});
		healthTimer = setInterval(() => {
			void testUsqueConnection();
		}, 30_000);
	})().catch((error: unknown) => {
		connection = "disconnected";

		if (logger)
			logFailure(logger, "Failed to start Usque", error);

		throw error;
	});

	const tracked = run.finally(() => {
		if (startPromise === tracked)
			startPromise = null;
	});

	startPromise = tracked;

	return tracked;
};

const reconfigureUsque = async (): Promise<void> => {
	await stopUsque();
	await startUsque();
};

const testUsqueConnection = async (): Promise<UsqueCheck> => {
	if (!processHandle) {
		connection = "disconnected";

		return { ok: false, message: text("usque.notRunning") };
	}

	try {
		const settings = getConfig().usque;
		let trace = "";

		if (settings.proxyType === "socks5")
			trace = await checkSocksWarp(settings);
		else {
			const endpoint = new URL(usqueProxyUrl(settings));

			endpoint.username = settings.username;
			endpoint.password = settings.password;

			const request = createFetch({
				kind: "proxy", id: "usque", name: "WARP", protocol: "http", endpoint: endpoint.href
			});

			const response = await request("https://www.cloudflare.com/cdn-cgi/trace", { signal: AbortSignal.timeout(10_000) });
			const reader = response.body?.getReader();

			if (reader) {
				const decoder = new TextDecoder();
				let bytes = 0;

				while (bytes < 4096) {
					const { done, value } = await reader.read();

					if (done || !value)
						break;

					const limited = value.subarray(0, 4096 - bytes);

					bytes += limited.byteLength;
					trace += decoder.decode(limited, { stream: true });
				}

				await reader.cancel().catch(() => {});
				reader.releaseLock();
			}

			if (!response.ok)
				throw new Error(`WARP trace failed: HTTP ${response.status} ${response.statusText}`);
		}

		connection = /^warp=on$/m.test(trace) ? "connected" : "disconnected";

		if (connection === "disconnected" && logger)
			logFailure(logger, "Usque connection check failed", new Error("Cloudflare trace response did not confirm warp=on"));

		return { ok: connection === "connected", message: text(connection === "connected" ? "usque.connected" : "usque.notConnected") };
	} catch (error) {
		connection = "disconnected";

		if (logger)
			logFailure(logger, "Usque connection check failed", error);

		return { ok: false, message: text("usque.notConnected") };
	}
};

const usqueStatus = async (): Promise<UsqueStatus> => {
	const installedVersion = await version();
	let supportsHttp2 = false;
	let supportsSni = false;

	if (installedVersion)
		try {
			const help = await modeHelp(modeCommand({ ...getConfig().usque, mode: "standard" }));

			supportsHttp2 = help.includes("--http2");
			supportsSni = help.includes("--sni-address");
		} catch {
			// Keep the defaults when this binary does not expose optional help output.
		}

	return {
		installed: !!installedVersion,
		version: installedVersion,
		registered: !!(await registration()),
		process: processHandle ? "running" : restartTimer ? "restarting" : "stopped",
		connection,
		downloading: installPromise !== null || isUsqueDownloading(),
		supportsHttp2,
		supportsSni
	};
};

const installUsque = (ctx: TMusicContext): Promise<void> => {
	if (installPromise)
		return installPromise;

	installPromise = (async () => {
		await stopUsque();

		try {
			await downloadUsque(ctx.logger);
			versionCache = null;
			helpCache.clear();
		} finally {
			await startUsque();
		}
	})().finally(() => {
		installPromise = null;
	});

	return installPromise;
};

const isUsqueInstalling = (): boolean =>
	installPromise !== null;

const registrationOutput = (output: string): string => {
	const secrets = configSecrets(getConfig());

	for (const secret of secrets.filter(Boolean).sort((a, b) =>
		b.length - a.length))
		output = output.replaceAll(secret, "[redacted]");

	const safe = redactSecrets(output, 64 * 1024);

	return safe.length > 8192 ? `[truncated] ${safe.slice(-8192)}` : safe || "(empty)";
};

const registerUsque = async (log: Pick<TMusicContext["logger"], "error"> | null = logger): Promise<void> => {
	if (!(await exists(getUsqueBinaryPath())))
		throw userError("usque.notInstalled");

	if (await registration())
		throw userError("usque.alreadyRegistered");

	let stage = "creating the registration directory";

	try {
		await fs.mkdir(path.dirname(registrationPath()), { recursive: true, mode: 0o700 });
		stage = "running usque register (60 s timeout)";

		const result = await cli(["--config", registrationPath(), "register", "--accept-tos"], 60_000, registrationEnv(getConfig()));
		let registrationIssue = "none";

		const registered = await registration((reason) => {
			registrationIssue = reason;
		});

		if (result.code !== 0 || result.timedOut || !registered) {
			log?.error(`Usque registration failed: exit=${result.code}, signal=${result.signal ?? "none"}, timedOut=${result.timedOut}, validRegistration=${!!registered}; registrationFile: ${registrationOutput(registrationIssue)}; stderr: ${registrationOutput(result.stderr)}; stdout: ${registrationOutput(result.stdout)}`);
			stage = "removing the incomplete registration file";
			await fs.rm(registrationPath(), { force: true });

			throw userError("usque.registerFailed");
		}

		stage = "securing the registration file";
		await fs.chmod(registrationPath(), 0o600);
		stage = "starting the registered Usque proxy";
		await startUsque();
	} catch (error) {
		if (!(error instanceof Error && "userKey" in error && error.userKey === "usque.registerFailed"))
			log?.error(`Usque registration failed while ${stage}: ${registrationOutput(diagnosticDetail(error))}`);

		throw error;
	}
};

const unregisterUsque = async (): Promise<void> => {
	await stopUsque();
	await fs.rm(registrationPath(), { force: true });
};

const uninstallUsque = async (): Promise<void> => {
	await stopUsque();
	await fs.rm(getUsqueBinaryPath(), { force: true });
	versionCache = null;
	helpCache.clear();
};

const initUsque = async (ctx: TMusicContext): Promise<void> => {
	logger = ctx.logger;
	shuttingDown = false;
	await startUsque();
};

const unloadUsque = async (): Promise<void> => {
	shuttingDown = true;
	await stopUsque();
	logger = null;
};

export { buildProcessArgs, registrationEnv, initUsque, installUsque, isUsqueInstalling, reconfigureUsque, registerUsque, testUsqueConnection, unregisterUsque, uninstallUsque, unloadUsque, usqueStatus };
export type { UsqueCheck, UsqueStatus };
