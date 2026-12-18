import { describe, expect, spyOn, test } from "bun:test";
import { searchMode } from "../src/search";
import { defaultConfig, normalizeConfig, publicConfig, saveGeneral } from "../src/server/config/model";
import { createSearchResults } from "../src/server/search-results";
import { createSearchRequests } from "../src/server/search-requests";
import { cancellableFetch, metadataSignal } from "../src/server/net/fetch";
import { resolveMusic, searchMusic } from "../src/server/sources/registry";
import { soundcloudSource, tracksFromMetadata } from "../src/server/sources/soundcloud";
import { spotifySource } from "../src/server/sources/spotify";
import { yandexSource } from "../src/server/sources/yandex";
import { youtubeSource } from "../src/server/sources/youtube";
import { createClient, searchTrack, searchTracks } from "../src/server/yandex";
import { blankTrack } from "../src/server/sources/types";
import type { MusicSourceId } from "../src/contract";

const track = (sourceId: MusicSourceId, trackId = "chosen") =>
	blankTrack({
		sourceId, trackId, label: `Artist — ${trackId}`, coverUrl: null,
		durationSeconds: 123, source: "search",
		canonicalUrl: `https://example.com/${trackId}`
	});

describe("search preview configuration", () => {
	test("uses direct playback when previews are off and separates manual from live search", () => {
		expect(searchMode({ enabled: false, live: true })).toBe("direct");
		expect(searchMode({ enabled: true, live: false })).toBe("manual");
		expect(searchMode({ enabled: true, live: true })).toBe("live");
	});

	test("defaults on, persists opt-out, and exposes the server-wide preference", () => {
		const config = defaultConfig();

		expect(config.searchPreviewsEnabled).toBe(true);
		expect(normalizeConfig({}).searchPreviewsEnabled).toBe(true);
		expect(normalizeConfig({}).liveSearchEnabled).toBe(true);
		expect(normalizeConfig({}).searchResultLimit).toBe(20);

		const saved = saveGeneral(config, {
			bitrate: config.bitrate, globalProxy: config.globalProxy, searchPreviewsEnabled: false, liveSearchEnabled: false, searchResultLimit: 7
		});

		expect(normalizeConfig(saved).searchPreviewsEnabled).toBe(false);
		expect(normalizeConfig(saved).searchResultLimit).toBe(7);
		expect(normalizeConfig(saved).liveSearchEnabled).toBe(false);
		expect(publicConfig(saved)).toMatchObject({ searchPreviewsEnabled: false, liveSearchEnabled: false, searchResultLimit: 7 });
		expect(saveGeneral(saved, { bitrate: saved.bitrate, globalProxy: saved.globalProxy }))
			.toMatchObject({ searchPreviewsEnabled: false, liveSearchEnabled: false, searchResultLimit: 7 });

		for (const searchResultLimit of [0, 2.5, 41])
			expect(() =>
				saveGeneral(saved, { bitrate: saved.bitrate, globalProxy: saved.globalProxy, searchResultLimit }))
				.toThrow(/admin.invalidSearchResultLimit/);
	});
});

describe("provider search previews", () => {
	test("SoundCloud preview maps multiple flat results without fetching them again", async () => {
		let requests = 0;

		const entries = ["one", "two", "three"].map((id) =>
			({ id, title: id, webpage_url: `https://soundcloud.com/artist/${id}` }));

		const load = async () => {
			requests += 1;

			throw new Error("Unexpected duplicate metadata request");
		};

		const preview = await tracksFromMetadata({ entries }, true, load, new Set(), 5);
		const direct = await tracksFromMetadata({ entries }, true, load);

		expect(preview.tracks.map((item) =>
			item.trackId)).toEqual(["one", "two", "three"]);
		expect(direct.tracks).toHaveLength(1);
		expect(requests).toBe(0);
	});

	test("Yandex maps multiple available results from one metadata request", async () => {
		let requests = 0;

		const client = {
			search: {
				search: async () => {
					requests += 1;

					return {
						tracks: { items: [
							{ id: "1", title: "First", available: true, artists: [], albums: [] },
							{ id: "2", title: "Unavailable", available: false, artists: [], albums: [] },
							{ id: "3", title: "Third", available: true, artists: [], albums: [] }
						].map((item) =>
							({
								...item, artistsNames: [], displayTitle: item.title, durationSeconds: 123,
								getCoverUrl: () =>
									null
							})) }
					};
				}
			}
		} as unknown as ReturnType<typeof createClient>;

		expect((await searchTracks(client, "song", 5)).map((item) =>
			item.trackId)).toEqual(["1", "3"]);
		expect(requests).toBe(1);
		expect((await searchTrack(client, "song")).trackId).toBe("1");
		expect(requests).toBe(2);
	});

	test("searches only the selected provider with the configured limit and cancellation signal", async () => {
		const config = defaultConfig();

		config.providers.yandex.token = "test-token";
		config.providers.spotify.clientId = "client";
		config.providers.spotify.clientSecret = "secret";
		config.searchResultLimit = 5;

		const sources = [youtubeSource, spotifySource, soundcloudSource, yandexSource];

		const originals = sources.map((source) =>
			source.resolve);

		const calls: string[] = [];
		const runtime = { config, bitrate: "128k" };
		const { signal } = new AbortController();

		for (const source of sources)
			source.resolve = async (query, received, limit, receivedSignal) => {
				expect(query).toBe("song");
				expect(received).toBe(runtime);
				expect(limit).toBe(5);
				expect(receivedSignal).toBe(signal);
				calls.push(source.id);

				return { title: null, tracks: Array.from({ length: 6 }, (_, index) =>
					track(source.id, String(index))) };
			};

		try {
			const found = await searchMusic(" song ", "youtube", runtime, signal);

			expect(calls).toEqual(["youtube"]);
			expect(found.map((item) =>
				`${item.sourceId}:${item.trackId}`)).toEqual([
				"youtube:0", "youtube:1", "youtube:2", "youtube:3", "youtube:4"
			]);
			expect(found[0]?.youtubeMusic).toBe(true);
		} finally {
			sources.forEach((source, index) => {
				source.resolve = originals[index]!;
			});
		}
	});

	test("does not fall back to another provider and keeps normal resolution at one result", async () => {
		const config = defaultConfig();

		config.providers.soundcloud.enabled = false;
		config.searchPreviewsEnabled = false;
		config.searchResultLimit = 3;

		const original = youtubeSource.resolve;
		const limits: (number | undefined)[] = [];

		youtubeSource.resolve = async (_query, _runtime, limit) => {
			limits.push(limit);

			return { title: null, tracks: [track("youtube")] };
		};

		try {
			const runtime = { config, bitrate: "128k" };
			const { signal } = new AbortController();

			expect((await searchMusic("song", "youtube", runtime, signal)).map((item) =>
				item.sourceId)).toEqual(["youtube"]);
			await resolveMusic("song", "youtube", runtime);
			expect(limits).toEqual([3, undefined]);
			await expect(searchMusic("song", "soundcloud", runtime, signal)).rejects.toThrow(/source.disabled/);
			await expect(searchMusic("https://youtu.be/abcdefghijk", "youtube", runtime, signal)).rejects.toThrow(/query.unknown/);
			expect(limits).toHaveLength(2);
		} finally {
			youtubeSource.resolve = original;
		}
	});
});

describe("search cancellation", () => {
	test("aborts only the superseded provider request and discards its response", async () => {
		const requests = createSearchRequests();
		const signals: AbortSignal[] = [];

		const fetchImpl = cancellableFetch((_input, init) => {
			const signal = init?.signal;

			if (!signal)
				throw new Error("Missing provider cancellation signal");

			signals.push(signal);

			return new Promise<Response>((resolve, reject) => {
				signal.addEventListener("abort", () =>
					reject(signal.reason), { once: true });

				if (signals.length === 2)
					resolve(new Response("latest"));
			});
		});

		const search = (signal: AbortSignal) =>
			metadataSignal.run(signal, async () =>
				(await fetchImpl("https://example.test")).text());

		const previous = requests.run(7, "previous", search);
		const latest = requests.run(7, "latest", search);

		requests.cancel(8, "previous");
		expect(signals[0]?.aborted).toBe(false);
		requests.cancel(7, "previous");
		expect(signals[0]?.aborted).toBe(true);
		expect(signals[1]?.aborted).toBe(false);
		expect(await previous).toBeUndefined();
		expect(await latest).toBe("latest");
	});

	test("does not start an upstream request cancelled before its action arrived", async () => {
		const requests = createSearchRequests();

		requests.cancel(7, "late");
		expect(await requests.run(7, "late", async () => {
			throw new Error("Unexpected upstream search");
		})).toBeUndefined();
	});
});

describe("search result selection", () => {
	test("returns exact metadata without resolving again, and binds selection to user and channel", () => {
		const cache = createSearchResults();
		const chosen = track("yandex", "42:99");
		const [result] = cache.store(7, 11, [chosen]);

		expect(result).toMatchObject({ provider: "yandex", label: chosen.label, durationSeconds: 123 });
		expect(() =>
			cache.take(result!.id, 8, 11)).toThrow(/search.expired/);
		expect(() =>
			cache.take(result!.id, 7, 12)).toThrow(/search.expired/);
		expect(cache.take(result!.id, 7, 11)).toBe(chosen);
		expect(() =>
			cache.take(result!.id, 7, 11)).toThrow(/search.expired/);
	});

	test("replaces old results and expires stale selections", () => {
		const cache = createSearchResults();
		const [old] = cache.store(7, 11, [track("youtube")]);
		const [next] = cache.store(7, 11, [track("spotify")]);

		expect(() =>
			cache.take(old!.id, 7, 11)).toThrow(/search.expired/);

		const now = Date.now();
		const clock = spyOn(Date, "now").mockReturnValue(now + 6 * 60_000);

		try {
			expect(() =>
				cache.take(next!.id, 7, 11)).toThrow(/search.expired/);
		} finally {
			clock.mockRestore();
		}
	});

	test("does not invalidate another channel's results for the same user", () => {
		const cache = createSearchResults();
		const [first] = cache.store(7, 11, [track("youtube")]);
		const [second] = cache.store(7, 12, [track("spotify")]);

		expect(cache.take(first!.id, 7, 11).sourceId).toBe("youtube");
		expect(cache.take(second!.id, 7, 12).sourceId).toBe("spotify");
	});
});
