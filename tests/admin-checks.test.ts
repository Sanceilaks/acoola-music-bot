import { describe, expect, test } from "bun:test";
import { exitIpCheck, parseExitIp, streamerCheck, ydlsProbeUrl } from "../src/server/admin/checks";
import type { ProxyFetch } from "../src/server/net/fetch";

const textBody = (body: string, status = 200): Response =>
	new Response(body, { status, headers: { "content-type": "text/plain" } });

describe("admin connection checks", () => {
	test("reports network causes and HTTP failures even when checks return a normal failure response", async () => {
		const failures: unknown[] = [];
		const failure = Object.assign(new Error("Connection reset"), { code: "ECONNRESET" });

		const capture = (error: unknown) => {
			failures.push(error);
		};

		expect((await exitIpCheck(async () => {
			throw failure;
		}, { kind: "direct" }, capture)).ok).toBe(false);
		expect(failures[0]).toBe(failure);
		expect((await streamerCheck(async () =>
			textBody("unauthorized", 401), "https://ydls.example/", [], capture)).ok).toBe(false);
		expect(String(failures[1])).toContain("HTTP 401");
	});

	test("an HTTP proxy test reports the exit IP and ignores a non-address body", async () => {
		const urls: string[] = [];

		const request: ProxyFetch = async (input) => {
			urls.push(String(input));

			return textBody("203.0.113.8\n");
		};

		const ok = await exitIpCheck(request, {
			kind: "proxy",
			id: "p",
			name: "P",
			endpoint: "http://user:secret@127.0.0.1:8080",
			protocol: "http"
		});

		expect(ok).toEqual({ ok: true, message: { key: "admin.testExitIp", params: { ip: "203.0.113.8" } } });
		expect(urls).toEqual(["https://api.ipify.org"]);
		expect(JSON.stringify(ok)).not.toContain("secret");

		const rejected = await exitIpCheck(async () =>
			textBody("<html>secret</html>"), {
			kind: "direct"
		});

		expect(rejected.ok).toBe(false);
		expect(rejected.message.key).toBe("admin.testFailed");
		expect(JSON.stringify(rejected)).not.toContain("secret");
		expect(parseExitIp("2001:db8::1")).toBe("2001:db8::1");
		expect(parseExitIp("not an ip")).toBeNull();
	});

	test("SOCKS is not asked for an exit IP", async () => {
		let called = false;

		const result = await exitIpCheck(async () => {
			called = true;

			return textBody("203.0.113.8");
		}, {
			kind: "proxy",
			id: "p",
			name: "P",
			endpoint: "socks5://127.0.0.1:1080",
			protocol: "socks5"
		});

		expect(called).toBe(false);
		expect(result.message.key).toBe("admin.proxyTransport");
	});

	test("a YDLS test separates reachability from header acceptance", async () => {
		expect(ydlsProbeUrl("https://ydls.example/yt")).toBe("https://ydls.example/yt?format=m4a");

		const headers = [{ name: "Authorization", value: "Bearer gate" }];
		const calls: { url: string; authorization?: string }[] = [];

		const request
			= (status: number): ProxyFetch =>
				async (input, init) => {
					calls.push({
						url: String(input),
						authorization: new Headers(init?.headers).get("authorization") ?? undefined
					});

					return textBody("missing url", status);
				};

		const accepted = await streamerCheck(request(400), "https://ydls.example/yt", headers);
		const rejected = await streamerCheck(request(401), "https://ydls.example/yt", headers);
		const open = await streamerCheck(request(200), "https://ydls.example/yt", []);
		const locked = await streamerCheck(request(403), "https://ydls.example/yt", []);

		const down = await streamerCheck(async () => {
			throw new Error("connect ECONNREFUSED");
		}, "https://ydls.example/yt", headers);

		let invalidCalled = false;

		const invalid = await streamerCheck(
			async () => {
				invalidCalled = true;

				return textBody("no", 200);
			},
			"https://ydls.example/yt",
			[{ name: "Host", value: "evil.example" }]
		);

		expect(accepted).toEqual({
			ok: true,
			message: { key: "admin.testHeadersAccepted", params: { status: 400 } }
		});
		expect(rejected).toEqual({
			ok: false,
			message: { key: "admin.testHeadersRejected", params: { status: 401 } }
		});
		expect(open.message.key).toBe("admin.testNoHeaders");
		expect(locked.message.key).toBe("admin.testNeedsHeaders");
		expect(down).toEqual({ ok: false, message: { key: "admin.testUnreachable" } });
		expect(invalid.message.key).toBe("admin.headerName");
		expect(invalidCalled).toBe(false);
		expect(calls.every((call) =>
			call.url === "https://ydls.example/yt?format=m4a")).toBe(true);
		expect(calls[0]?.authorization).toBe("Bearer gate");
		expect(calls.at(-1)?.authorization).toBeUndefined();
		expect(JSON.stringify(accepted)).not.toContain("gate");
	});
});
