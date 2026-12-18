import { describe, expect, test } from "bun:test";
import type { PlayerStateSnapshot } from "../src/contract";
import type { TMusicContext } from "../src/server/context";
import { defaultConfig } from "../src/server/config/model";
import { getPlayerStateSnapshot, getState } from "../src/server/player-state";
import { registerPlayerActions } from "../src/server/register-actions";
import { blankTrack } from "../src/server/sources/types";

describe("player state after a voice rejoin", () => {
	test("reads the selected channel while the server invoker still has no channel", async () => {
		const channelId = 92341;
		const state = getState(channelId);

		const track = blankTrack({
			sourceId: "soundcloud",
			trackId: "293",
			label: "Forss — Flickermood",
			canonicalUrl: "https://soundcloud.com/forss/flickermood",
			coverUrl: null,
			durationSeconds: 214,
			source: "link"
		});

		state.currentTrack = { ...track, invokerUserId: 7 };
		state.queue = [{ ...track, invokerUserId: 7 }];
		state.streamActive = true;

		let read: ((invoker: { currentVoiceChannelId?: number }, payload: { channelId: number }) => Promise<PlayerStateSnapshot>) | undefined;

		const ctx = {
			actions: {
				register(action: { name: string; executes: unknown }) {
					if (action.name === "getPlayerState")
						read = action.executes as typeof read;
				}
			}
		} as unknown as TMusicContext;

		registerPlayerActions(ctx, () =>
			({ config: defaultConfig(), bitrate: "128k" }));

		expect(read).toBeDefined();

		const snapshot = await read!({ currentVoiceChannelId: undefined }, { channelId });

		expect(snapshot.streamActive).toBe(true);
		expect(snapshot.currentProvider).toBe("soundcloud");
		expect(snapshot.currentTrackUrl).toBe(track.canonicalUrl);
		expect(snapshot.queue).toMatchObject([{ label: "Forss — Flickermood", url: track.canonicalUrl }]);
	});

	test("links native Yandex tracks without exposing album-qualified API ids", () => {
		const state = getState(92342);

		const track = blankTrack({
			sourceId: "yandex",
			trackId: "10:20",
			label: "Track",
			coverUrl: null,
			durationSeconds: null,
			source: "search"
		});

		state.currentTrack = { ...track, invokerUserId: 7 };
		state.queue = [state.currentTrack];

		const snapshot = getPlayerStateSnapshot(92342);

		expect(snapshot.currentTrackUrl).toBe("https://music.yandex.ru/track/10");
		expect(snapshot.queue[0]?.url).toBe(snapshot.currentTrackUrl);
	});

	test("does not expose local files or unsafe metadata URLs as track links", () => {
		const state = getState(92343);

		const track = blankTrack({
			sourceId: "local",
			trackId: "intro",
			label: "Intro",
			canonicalUrl: "file:///tmp/intro.mp3",
			coverUrl: null,
			durationSeconds: null,
			source: "link"
		});

		state.currentTrack = { ...track, invokerUserId: 7 };
		state.queue = [
			state.currentTrack,
			{ ...track, sourceId: "soundcloud", canonicalUrl: "javascript:alert(1)", invokerUserId: 7 },
			{ ...track, sourceId: "youtube", canonicalUrl: "not a URL", invokerUserId: 7 }
		];

		const snapshot = getPlayerStateSnapshot(92343);

		expect(snapshot.currentTrackUrl).toBeNull();
		expect(snapshot.queue.map((item) =>
			item.url)).toEqual([null, null, null]);
		expect(getPlayerStateSnapshot().currentTrackUrl).toBeNull();
	});
});
