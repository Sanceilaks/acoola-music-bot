import { describe, expect, test } from "bun:test";
import type { PlayerStateSnapshot, TSharkord } from "../src/contract";
import { buildActionResult } from "../src/server/channel-runtime";
import { defaultConfig } from "../src/server/config/model";
import type { TMusicContext } from "../src/server/context";
import { queueOrStart } from "../src/server/playback";
import { getState } from "../src/server/player-state";
import { registerPlayerActions } from "../src/server/register-actions";
import { blankTrack } from "../src/server/sources/types";

const track = blankTrack({
	sourceId: "spotify", trackId: "track", label: "Artist — Track", canonicalUrl: "https://open.spotify.com/track/track",
	coverUrl: null, durationSeconds: 100, source: "link"
});

describe("shared player updates", () => {
	test("broadcasts a friend's queued track to every listener in the channel", async () => {
		const channel = 94302;
		const listeners: TSharkord["push"][][] = [[], []];

		const ctx = { push: { toAll: (update: TSharkord["push"]) => {
			for (const listener of listeners)
				listener.push(update);
		} } } as unknown as TMusicContext;

		getState(channel).streamActive = true;

		const message = await queueOrStart(ctx, channel, [track], 42, { config: defaultConfig(), bitrate: "128k" });

		buildActionResult(ctx, message, channel);

		for (const listener of listeners)
			expect(listener[0]?.player?.queue).toMatchObject([{ label: track.label, invokerUserId: 42, url: track.canonicalUrl }]);
	});

	test("large queues notify every listener without exceeding Sharkord's push limit", async () => {
		const channel = 94303;
		let update: TSharkord["push"] | undefined;
		let read: ((invoker: object, payload: { channelId: number }) => Promise<PlayerStateSnapshot>) | undefined;

		const ctx = {
			push: { toAll: (value: TSharkord["push"]) => {
				expect(Buffer.byteLength(JSON.stringify(value))).toBeLessThan(64 * 1024);
				update = value;
			} },
			actions: { register(action: { name: string; executes: unknown }) {
				if (action.name === "getPlayerState")
					read = action.executes as typeof read;
			} }
		} as unknown as TMusicContext;

		const state = getState(channel);

		state.streamActive = true;

		const options = { config: defaultConfig(), bitrate: "128k" };

		const message = await queueOrStart(ctx, channel, Array.from({ length: 1000 }, () =>
			track), 42, options);

		const result = buildActionResult(ctx, message, channel);

		expect(Buffer.byteLength(JSON.stringify(result.player))).toBeGreaterThan(64 * 1024);
		expect(update).toEqual({ channelId: channel });
		registerPlayerActions(ctx, () =>
			options);

		const firstListener = await read!({}, { channelId: update!.channelId });
		const secondListener = await read!({}, { channelId: update!.channelId });

		expect(firstListener.queue).toHaveLength(1000);
		expect(secondListener.queue).toEqual(firstListener.queue);
	});
});
