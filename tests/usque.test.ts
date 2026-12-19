import { describe, expect, test } from "bun:test";
import { deflateRawSync } from "node:zlib";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { extractUsqueBinary } from "../src/server/usque/archive";
import { buildProcessArgs, registrationEnv, initUsque, registerUsque, unloadUsque } from "../src/server/usque/runtime";
import type { TMusicContext } from "../src/server/context";
import { getDataDir, setDataDir } from "../src/server/paths";
import { getConfig, replaceConfig } from "../src/server/config/runtime";
import {
	addWarpProxy,
	defaultConfig,
	deleteProxy,
	normalizeConfig,
	publicConfig,
	resolveUsqueRegistrationProxy,
	saveUsque,
	type StoredConfig,
	type StoredUsque,
	type UsqueInput
} from "../src/server/config/model";

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
	let value = index;

	for (let bit = 0; bit < 8; bit++)
		value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;

	return value >>> 0;
});

const crc32 = (value: Uint8Array): number => {
	let checksum = 0xffffffff;

	for (const byte of value)
		checksum = CRC_TABLE[(checksum ^ byte) & 0xff]! ^ (checksum >>> 8);

	return (checksum ^ 0xffffffff) >>> 0;
};

const storedOrDeflatedZip = (filename: string, contents: Uint8Array, method: 0 | 8): Buffer => {
	const name = Buffer.from(filename);
	const payload = method === 8 ? deflateRawSync(contents) : Buffer.from(contents);
	const checksum = crc32(contents);
	const local = Buffer.alloc(30);

	local.writeUInt32LE(0x04034b50, 0);
	local.writeUInt16LE(20, 4);
	local.writeUInt16LE(0, 6);
	local.writeUInt16LE(method, 8);
	local.writeUInt16LE(0, 10);
	local.writeUInt16LE(0, 12);
	local.writeUInt32LE(checksum, 14);
	local.writeUInt32LE(payload.length, 18);
	local.writeUInt32LE(contents.length, 22);
	local.writeUInt16LE(name.length, 26);
	local.writeUInt16LE(0, 28);

	const central = Buffer.alloc(46);

	central.writeUInt32LE(0x02014b50, 0);
	central.writeUInt16LE(20, 4);
	central.writeUInt16LE(20, 6);
	central.writeUInt16LE(0, 8);
	central.writeUInt16LE(method, 10);
	central.writeUInt16LE(0, 12);
	central.writeUInt16LE(0, 14);
	central.writeUInt32LE(checksum, 16);
	central.writeUInt32LE(payload.length, 20);
	central.writeUInt32LE(contents.length, 24);
	central.writeUInt16LE(name.length, 28);
	central.writeUInt16LE(0, 30);
	central.writeUInt16LE(0, 32);
	central.writeUInt16LE(0, 34);
	central.writeUInt16LE(0, 36);
	central.writeUInt32LE(0, 38);
	central.writeUInt32LE(0, 42);

	const end = Buffer.alloc(22);

	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(0, 4);
	end.writeUInt16LE(0, 6);
	end.writeUInt16LE(1, 8);
	end.writeUInt16LE(1, 10);
	end.writeUInt32LE(46 + name.length, 12);
	end.writeUInt32LE(30 + name.length + payload.length, 16);
	end.writeUInt16LE(0, 20);

	return Buffer.concat([local, name, payload, central, name, end]);
};

const usqueInput = (config: StoredConfig, overrides: Partial<UsqueInput> = {}): UsqueInput =>
	({
		enabled: true,
		proxyType: "http",
		mode: "standard",
		transport: "h3",
		sni: "",
		endpointAddress: "",
		endpointPort: null,
		listenPort: null,
		...overrides
	});

const enabledUsque = (config: StoredConfig): StoredUsque =>
	({
		...config.usque,
		enabled: true,
		proxyType: "socks5",
		username: "proxy-user",
		password: "proxy-pass"
	});

describe("Usque configuration", () => {
	test.skipIf(process.platform === "win32")("registration passes its proxy to the child process without modifying the host environment", async () => {
		const previousDir = getDataDir();
		const previousConfig = getConfig();
		const previousEnv = { ...process.env };
		const directory = await fs.mkdtemp(path.join(os.tmpdir(), "akoola-usque-registration-"));

		try {
			setDataDir(directory);
			await fs.mkdir(path.join(directory, "bin"));
			await fs.writeFile(path.join(directory, "bin", "usque"), `#!${process.execPath}
const configPath = process.argv[process.argv.indexOf("--config") + 1];
await Bun.write(configPath + ".env.json", JSON.stringify({ HTTP_PROXY: process.env.HTTP_PROXY, HTTPS_PROXY: process.env.HTTPS_PROXY, NO_PROXY: process.env.NO_PROXY }));
await Bun.write(configPath, JSON.stringify({ private_key: "test", endpoint_pub_key: "test", id: "test", access_token: "test" }));
`, { mode: 0o700 });

			for (const protocol of ["direct", "http", "https", "socks5"]) {
				const config = defaultConfig();

				config.proxies = [{ id: "upstream", name: "Upstream", url: `${protocol === "direct" ? "http" : protocol}://proxy.example:8080`, username: "test-user", password: "test-password" }];
				config.usque.registrationProxy = protocol === "direct" ? "direct" : "upstream";
				replaceConfig(config);
				await registerUsque();

				const captured = JSON.parse(await fs.readFile(path.join(directory, "usque", "registration.json.env.json"), "utf8"));

				expect(captured).toEqual(protocol === "direct"
					? {}
					: {
						HTTP_PROXY: `${protocol}://test-user:test-password@proxy.example:8080${protocol === "socks5" ? "" : "/"}`,
						HTTPS_PROXY: `${protocol}://test-user:test-password@proxy.example:8080${protocol === "socks5" ? "" : "/"}`
					});
				await fs.rm(path.join(directory, "usque", "registration.json"));
			}

			expect({ ...process.env }).toEqual(previousEnv);
		} finally {
			setDataDir(previousDir);
			replaceConfig(previousConfig);
			await fs.rm(directory, { recursive: true, force: true });
		}
	});

	test("registration proxy persists, blocks deletion, and rejects missing and managed WARP proxies", () => {
		const config = defaultConfig();

		config.proxies = [{ id: "upstream", name: "Upstream", url: "socks5://proxy.example:1080", username: "user", password: "secret" }];

		const saved = saveUsque(config, usqueInput(config, { registrationProxy: "upstream" }));

		expect(normalizeConfig(saved).usque.registrationProxy).toBe("upstream");
		expect(publicConfig(saved).usque.registrationProxy).toBe("upstream");
		expect(resolveUsqueRegistrationProxy(saved)).toMatchObject({ kind: "proxy", protocol: "socks5" });
		expect(() =>
			deleteProxy(saved, "upstream")).toThrow(/admin.proxyInUse/);
		expect(() =>
			saveUsque(saved, usqueInput(saved, { registrationProxy: "missing" }))).toThrow(/admin.proxyMissing/);
		expect(() =>
			saveUsque(saved, usqueInput(saved, { registrationProxy: "inherit" }))).toThrow(/admin.proxyMissing/);

		const warp = addWarpProxy(saved);

		expect(() =>
			saveUsque(warp, usqueInput(warp, { registrationProxy: warp.usque.proxyId! }))).toThrow(/usque.registrationProxySelf/);
		expect(saveUsque(saved, usqueInput(saved)).usque.registrationProxy).toBe("upstream");
		expect(resolveUsqueRegistrationProxy(saveUsque(saved, usqueInput(saved, { registrationProxy: "direct" })))).toEqual({ kind: "direct" });
	});

	test("registration proxy environment is isolated, includes credentials and overrides bypasses", () => {
		const inherited = {
			PATH: "/bin", HTTPS_PROXY: "http://wrong.example:8080", HTTP_PROXY: "http://wrong.example:8080",
			http_proxy: "http://lower.example:8080", https_proxy: "http://lower.example:8080",
			ALL_PROXY: "socks5://wrong.example:1080", all_proxy: "socks5://wrong.example:1080",
			NO_PROXY: "*", no_proxy: "*"
		};

		const original = { ...inherited };
		const config = defaultConfig();

		expect(registrationEnv(config, inherited)).toEqual({ PATH: "/bin" });
		expect(normalizeConfig({ version: 1, usque: {} }).usque.registrationProxy).toBe("direct");

		for (const protocol of ["http", "https", "socks5"]) {
			config.proxies = [{ id: "upstream", name: "Upstream", url: `${protocol}://proxy.example:8080`, username: "user@name", password: "p@ss:word" }];
			config.usque.registrationProxy = "upstream";

			const endpoint = `${protocol}://user%40name:p%40ss%3Aword@proxy.example:8080${protocol === "socks5" ? "" : "/"}`;

			expect(registrationEnv(config, inherited)).toEqual({ PATH: "/bin", HTTP_PROXY: endpoint, HTTPS_PROXY: endpoint });
		}

		expect(inherited).toEqual(original);
		expect(JSON.stringify(publicConfig(config))).not.toContain("p@ss:word");
		config.usque.registrationProxy = "missing";
		expect(() =>
			registrationEnv(config, inherited)).toThrow(/admin.proxyMissing/);
	});

	test.skipIf(process.platform === "win32")("runtime process failures retain stderr and redact credentials", async () => {
		const previousDir = getDataDir();
		const previousConfig = getConfig();
		const directory = await fs.mkdtemp(path.join(os.tmpdir(), "akoola-usque-runtime-logs-"));

		let report: (line: string) => void = () => {};

		const exited = new Promise<string>((resolve) => {
			report = resolve;
		});

		let timeout: ReturnType<typeof setTimeout> | undefined;

		try {
			setDataDir(directory);

			const config = defaultConfig();

			config.usque.enabled = true;
			replaceConfig(config);
			await fs.mkdir(path.join(directory, "bin"));
			await fs.mkdir(path.join(directory, "usque"));
			await fs.writeFile(path.join(directory, "usque", "registration.json"), JSON.stringify({ private_key: "test", endpoint_pub_key: "test", id: "test", access_token: "test" }));
			await fs.writeFile(path.join(directory, "bin", "usque"), `#!${process.execPath}
if (process.argv.includes("--help")) { console.log("--bind --port"); process.exit(0); }
console.error("Tunnel dial failed: ECONNREFUSED https://user:secret@proxy.example/?token=query-secret");
process.exit(9);
`, { mode: 0o700 });
			await initUsque({ logger: { error: (...args: unknown[]) => {
				const line = args.join(" ");

				if (line.includes("Usque process exited"))
					report(line);
			} } } as unknown as TMusicContext);

			const line = await Promise.race([exited, new Promise<never>((_resolve, reject) => {
				timeout = setTimeout(() =>
					reject(new Error("No runtime failure log")), 1000);
			})]);

			expect(line).toContain("code=9");
			expect(line).toContain("ECONNREFUSED");
			expect(line).toContain("stderr:");
			expect(line).not.toContain("user:secret");
			expect(line).not.toContain("query-secret");
		} finally {
			clearTimeout(timeout);
			await unloadUsque();
			setDataDir(previousDir);
			replaceConfig(previousConfig);
			await fs.rm(directory, { recursive: true, force: true });
		}
	});

	test.skipIf(process.platform === "win32")("registration failures log exit status, output and invalid file details without credentials", async () => {
		const previousDir = getDataDir();
		const previousConfig = getConfig();
		const directory = await fs.mkdtemp(path.join(os.tmpdir(), "akoola-usque-logs-"));
		const logs: string[] = [];

		const log = { error: (...args: unknown[]) =>
			logs.push(args.join(" ")) };

		try {
			setDataDir(directory);

			const config = defaultConfig();

			config.usque.password = "saved-password";
			replaceConfig(config);
			await fs.mkdir(path.join(directory, "bin"));
			await fs.writeFile(path.join(directory, "bin", "usque"), `#!${process.execPath}
console.error("Connecting to registration API " + "x".repeat(500));
console.error('Failed to register: dial tcp: i/o timeout; https://user:secret@proxy.example/?token=query-secret');
console.error('Authorization: Bearer oauth-secret');
console.error('Proxy-Authorization: Basic basic-secret');
console.error('saved-password');
console.log(JSON.stringify({ private_key: "private-key-secret", access_token: "access-token-secret" }));
process.exit(7);
`, { mode: 0o700 });

			await expect(registerUsque(log)).rejects.toThrow(/usque.registerFailed/);
			expect(logs.at(-1)).toContain("exit=7");
			expect(logs.at(-1)).toContain("timedOut=false");
			expect(logs.at(-1)).toContain("Failed to register: dial tcp: i/o timeout");
			expect(logs.at(-1)).toContain("stderr:");
			expect(logs.at(-1)).toContain("stdout:");

			for (const secret of ["user:secret", "query-secret", "oauth-secret", "basic-secret", "saved-password", "private-key-secret", "access-token-secret"])
				expect(logs.at(-1)).not.toContain(secret);

			await fs.writeFile(path.join(directory, "bin", "usque"), `#!${process.execPath}
const configPath = process.argv[process.argv.indexOf("--config") + 1];
await Bun.write(configPath, JSON.stringify({ id: "device" }));
`, { mode: 0o700 });
			await expect(registerUsque(log)).rejects.toThrow(/usque.registerFailed/);
			expect(logs.at(-1)).toContain("exit=0");
			expect(logs.at(-1)).toContain("validRegistration=false");
			expect(logs.at(-1)).toContain("missing or invalid fields: private_key, endpoint_pub_key, access_token");
		} finally {
			setDataDir(previousDir);
			replaceConfig(previousConfig);
			await fs.rm(directory, { recursive: true, force: true });
		}
	});

	test("defaults are safe, migrate from old saved config, and keep credentials private", () => {
		const base = defaultConfig();

		expect(base.usque).toEqual({
			enabled: false,
			registrationProxy: "direct",
			proxyType: "http",
			mode: "standard",
			transport: "h3",
			sni: "",
			endpointAddress: "",
			endpointPort: null,
			listenPort: null,
			username: "",
			password: "",
			proxyId: null
		});

		const migrated = normalizeConfig({ ...base, version: 1 });

		expect(migrated.usque).toEqual(base.usque);
		expect(normalizeConfig({ ...base, version: 1, usque: { ...base.usque, proxyId: "missing" } }).usque.proxyId).toBeNull();

		const view = Object.keys(publicConfig(base).usque);

		expect(view).not.toContain("username");
		expect(view).not.toContain("password");
		expect(publicConfig(base).usque.authConfigured).toBe(false);
	});

	test("validates incompatible options, endpoints, and SOCKS-sized credentials", () => {
		const base = defaultConfig();

		expect(() =>
			saveUsque(base, usqueInput(base, { mode: "l4", transport: "h2" }))).toThrow(/usque\.l4Http2/);
		expect(() =>
			saveUsque(base, usqueInput(base, { endpointAddress: "warp.example" }))).toThrow(/usque\.invalidEndpoint/);
		expect(() =>
			saveUsque(base, usqueInput(base, { endpointAddress: "2606:4700:103::" }))).not.toThrow();
		expect(() =>
			saveUsque(base, usqueInput(base, { username: "u".repeat(256), password: "p" }))).toThrow(/usque\.invalidAuth/);
		expect(() =>
			saveUsque(base, usqueInput(base, { username: "u", password: "p".repeat(256) }))).toThrow(/usque\.invalidAuth/);
		expect(() =>
			saveUsque(base, usqueInput(base, { username: "only-user" }))).toThrow(/usque\.invalidAuth/);
		expect(() =>
			saveUsque(base, usqueInput(base, { listenPort: 65536 }))).toThrow(/usque\.invalidPort/);
	});

	test("adds one case-insensitive WARP proxy and synchronizes its managed entry", () => {
		const base = defaultConfig();
		const withAuth = { ...base, usque: enabledUsque(base) };
		const added = addWarpProxy(withAuth);
		const proxyId = added.usque.proxyId!;

		const proxy = added.proxies.find((item) =>
			item.id === proxyId)!;

		expect(proxy.name).toBe("WARP");
		expect(proxy.url).toBe("socks5://127.0.0.1:1080");
		expect(proxy.username).toBe("proxy-user");
		expect(proxy.password).toBe("proxy-pass");
		expect(publicConfig(added).proxies.find((item) =>
			item.id === proxyId)?.passwordConfigured).toBe(true);
		expect(() =>
			addWarpProxy({ ...added, usque: { ...added.usque, proxyId: null } })).toThrow(/usque\.duplicateWarp/);

		const synchronized = saveUsque(added, usqueInput(added, {
			proxyType: "http",
			listenPort: 8080,
			username: "next-user",
			password: "next-pass"
		}));

		expect(synchronized.proxies.find((item) =>
			item.id === proxyId)?.url).toMatch(/^http:\/\/127\.0\.0\.1:8080\/?$/);
		expect(synchronized.proxies.find((item) =>
			item.id === proxyId)?.username).toBe("next-user");

		const referenced = { ...synchronized, globalProxy: proxyId };

		expect(() =>
			deleteProxy(referenced, proxyId)).toThrow(/admin\.proxyInUse/);

		const removed = deleteProxy(synchronized, proxyId);

		expect(removed.proxies.find((item) =>
			item.id === proxyId)).toBeUndefined();
		expect(removed.usque.proxyId).toBeNull();
	});
});

describe("Usque process arguments", () => {
	const fullHelp = [
		"--bind", "--port", "--connect-port", "--ipv6", "--http2", "--sni-address", "--username", "--password"
	].join(" ");

	test("uses explicit values and leaves upstream defaults blank", () => {
		const settings = {
			...defaultConfig().usque,
			enabled: true,
			mode: "standard",
			transport: "h2",
			sni: "warp.example",
			endpointAddress: "162.159.198.2",
			endpointPort: 8443,
			listenPort: 18080,
			username: "proxy-user",
			password: "proxy-pass"
		} satisfies StoredUsque;

		expect(buildProcessArgs(settings, fullHelp, "/tmp/active.json")).toEqual([
			"--config", "/tmp/active.json", "http-proxy", "--bind", "127.0.0.1",
			"--port", "18080", "--connect-port", "8443", "--http2", "--sni-address", "warp.example",
			"--username", "proxy-user", "--password", "proxy-pass"
		]);
		expect(buildProcessArgs({ ...settings, sni: "", endpointPort: null, listenPort: null, username: "", password: "" }, fullHelp, "/tmp/active.json")).toEqual([
			"--config", "/tmp/active.json", "http-proxy", "--bind", "127.0.0.1", "--http2"
		]);
		expect(buildProcessArgs({ ...settings, endpointAddress: "2606:4700:103::" }, fullHelp, "/tmp/active.json")).toContain("--ipv6");
	});

	test("rejects unsupported modes and options without spawning Usque", () => {
		const settings = { ...defaultConfig().usque, mode: "l4", transport: "h2" } satisfies StoredUsque;

		expect(() =>
			buildProcessArgs(settings, fullHelp, "/tmp/active.json")).toThrow(/usque\.l4Http2/);
		expect(() =>
			buildProcessArgs({ ...settings, mode: "standard", transport: "h2" }, "--bind --port", "/tmp/a.json")).toThrow(
			/usque\.unsupportedOption/
		);
		expect(() =>
			buildProcessArgs(defaultConfig().usque, "--bind --listen-port", "/tmp/a.json")).toThrow(/usque\.unsupportedMode/);
	});
});

describe("Usque release archive", () => {
	test("extracts a bounded ELF executable from stored and deflated ZIP entries", () => {
		const contents = Buffer.from("\u007fELF-fake-usque");

		expect(extractUsqueBinary(storedOrDeflatedZip("usque", contents, 0), "usque").equals(contents)).toBe(true);
		expect(extractUsqueBinary(storedOrDeflatedZip("usque", contents, 8), "usque").equals(contents)).toBe(true);
		expect(() =>
			extractUsqueBinary(storedOrDeflatedZip("not-usque", contents, 0), "usque")).toThrow(
			/binary missing/
		);
	});
});
