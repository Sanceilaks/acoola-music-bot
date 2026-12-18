import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";

const PACKAGE_ROOT = join(import.meta.dir, "../node_modules/ya-music-api-ts-lib");
const DIST_ROOT = join(PACKAGE_ROOT, "dist");

const BANNED = [
	"clck.ru",
	"discord.com",
	"discordapp.com",
	"telegram.org",
	"pastebin.com",
	"ngrok",
	"webhook.site",
	"requestbin",
	"pipedream",
	"burpcollaborator",
	"interact.sh",
	"oauth.yandex"
];

const walk = (directory: string): string[] => {
	const files: string[] = [];

	for (const entry of readdirSync(directory)) {
		const path = join(directory, entry);
		const stat = statSync(path);

		if (stat.isDirectory()) {
			files.push(...walk(path));
			continue;
		}

		if (/\.(?:js|mjs|cjs|d\.ts)$/.test(entry))
			files.push(path);
	}

	return files;
};

describe("ya-music-api-ts-lib", () => {
	test("has no runtime dependencies and no install scripts", () => {
		const manifest = JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")) as {
			dependencies?: Record<string, string>;
			scripts?: Record<string, string>;
			license?: string;
		};

		expect(manifest.dependencies ?? {}).toEqual({});
		expect(manifest.license).toBe("MIT");
		expect(manifest.scripts?.postinstall).toBeUndefined();
		expect(manifest.scripts?.preinstall).toBeUndefined();
		expect(manifest.scripts?.install).toBeUndefined();
		expect(manifest.scripts?.prepare).toBeUndefined();
	});

	test("runtime code only mentions the official yandex music api host", () => {
		const urls = new Set<string>();

		for (const file of walk(DIST_ROOT)) {
			const text = readFileSync(file, "utf8");
			const matches = text.match(/https?:\/\/[^\s"'`)]+/g) ?? [];

			for (const match of matches) {
				if (match.includes("${"))
					continue;

				urls.add(match);
			}

			for (const banned of BANNED)
				expect(text.toLowerCase().includes(banned)).toBe(false);
		}

		const hosts = [...urls].map((url) =>
			new URL(url).hostname);

		expect(hosts.length).toBeGreaterThan(0);
		expect(new Set(hosts)).toEqual(new Set(["api.music.yandex.net"]));
	});

	test("this plugin does not retarget the client or turn http logging on", () => {
		const source = readFileSync(
			join(import.meta.dir, "../src/server/yandex.ts"),
			"utf8"
		);

		const clientCall = source.slice(
			source.indexOf("const createClient"),
			source.indexOf("const explainYandexError")
		);

		expect(clientCall).not.toContain("baseUrl");
		expect(clientCall).not.toContain("enableHttpLogging");
		expect(clientCall).not.toContain("httpLogger");
		expect(source).toContain("const YANDEX_MUSIC_API_BASE_URL = \"https://api.music.yandex.net\"");
	});
});
