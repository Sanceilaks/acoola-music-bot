#!/usr/bin/env node
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const unescapeShell = (value) =>
	value?.replace(/\\([^\\])/g, "$1");

const [, , rawYdls, rawResource] = process.argv;
const ydls = unescapeShell(rawYdls);
const resource = unescapeShell(rawResource);

if (!ydls || !resource) {
	console.error("usage: node ydls-helper/ydls.mjs <ydls-url> <resource-url>");
	console.error("stdout is audio. Set YDL_TOKEN to send Authorization: Bearer.");
	process.exit(2);
}

const endpoint = new URL(ydls);

if (!endpoint.pathname.endsWith("/"))
	endpoint.pathname += "/";

endpoint.searchParams.set("format", "m4a");
endpoint.searchParams.set("url", resource);

const headers = { accept: "*/*" };
const token = process.env.YDL_TOKEN;

if (token)
	headers.authorization = token.startsWith("Bearer ") ? token : `Bearer ${token}`;

const started = performance.now();

console.error(`ydls ${ydls}`);
console.error(`resource ${resource}`);
console.error(`GET ${endpoint}`);
console.error(`auth ${token ? "bearer" : "none"}`);

const response = await fetch(endpoint, { headers }).catch((err) => {
	console.error(`fetch ${err.message}`);
	process.exit(1);
});

console.error(`HTTP ${response.status} ${response.statusText}`);
console.error(`final ${response.url}`);

for (const [name, value] of response.headers)
	console.error(`${name}: ${value}`);

if (!response.ok) {
	const text = await response.text();

	if (text)
		console.error(text.slice(0, 2000));

	process.exit(1);
}

if (!response.body) {
	console.error("empty body");
	process.exit(1);
}

let bytes = 0;
let firstByteMs = null;

const meter = new Transform({
	transform(chunk, _enc, cb) {
		if (firstByteMs == null) {
			firstByteMs = performance.now() - started;
			console.error(`first_byte ${Math.round(firstByteMs)}ms`);
		}

		bytes += chunk.length;
		cb(null, chunk);
	}
});

const timer = setInterval(() => {
	const sec = (performance.now() - started) / 1000;

	console.error(`size=${bytes} time=${sec.toFixed(1)}s`);
}, 1000);

timer.unref();

process.stdout.on("error", (err) => {
	if (err.code === "EPIPE")
		process.exit(0);
});

try {
	await pipeline(Readable.fromWeb(response.body), meter, process.stdout);
} catch (err) {
	if (err.code === "EPIPE" || err.code === "ERR_STREAM_PREMATURE_CLOSE")
		process.exit(0);

	console.error(err.message);
	process.exit(1);
} finally {
	clearInterval(timer);
}

const sec = (performance.now() - started) / 1000;
const rate = sec > 0 ? (bytes / 1024 / sec).toFixed(1) : "0";

console.error(`done bytes=${bytes} time=${sec.toFixed(2)}s rate=${rate}KiB/s`);
