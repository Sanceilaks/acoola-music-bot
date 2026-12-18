import { describe, expect, test } from "bun:test";
import { queueDropBeforeId, queueScrollVelocity } from "../src/client/queue-drag";
import { enqueueTrack, getPlayerStateSnapshot, getState, moveQueueItem, removeQueueItem, setShuffle } from "../src/server/player-state";
import { blankTrack } from "../src/server/sources/types";

const seed = (channel: number) => {
	for (const label of ["a", "b", "a", "d"])
		enqueueTrack(channel, blankTrack({ sourceId: "youtube", trackId: label, label, coverUrl: null, durationSeconds: null, source: "link" }), 7);

	return getPlayerStateSnapshot(channel).queue.map((item) =>
		item.id);
};

const idsIn = (channel: number) =>
	getPlayerStateSnapshot(channel).queue.map((item) =>
		item.id);

describe("queue reordering", () => {
	test("moves duplicate tracks independently, including play next and moving to the end", () => {
		const channel = 94201;
		const [a, b, duplicate, d] = seed(channel) as [string, string, string, string];

		expect(moveQueueItem(channel, duplicate, a)).toBe(true);
		expect(idsIn(channel)).toEqual([duplicate, a, b, d]);
		expect(moveQueueItem(channel, a, null)).toBe(true);
		expect(idsIn(channel)).toEqual([duplicate, b, d, a]);
		expect(getState(channel).currentTrack).toBeNull();
	});

	test("manual changes during shuffle leave the original queue untouched", () => {
		const channel = 94202;
		const ids = seed(channel);

		setShuffle(channel, true);

		const shuffled = idsIn(channel);

		expect(moveQueueItem(channel, shuffled[3]!, shuffled[0]!)).toBe(true);
		expect(idsIn(channel)).toEqual([shuffled[3]!, ...shuffled.slice(0, 3)]);
		setShuffle(channel, false);
		expect(idsIn(channel)).toEqual(ids);
	});

	test("manual changes without shuffle become the order restored after shuffle", () => {
		const channel = 94203;
		const ids = seed(channel);

		moveQueueItem(channel, ids[3]!, ids[0]!);
		setShuffle(channel, true);
		setShuffle(channel, false);
		expect(idsIn(channel)).toEqual([ids[3]!, ...ids.slice(0, 3)]);
	});

	test("rejects stale targets without deleting a track and isolates channels", () => {
		const channel = 94204;
		const ids = seed(channel);
		const other = seed(94205);

		expect(moveQueueItem(channel, ids[0]!, other[0]!)).toBe(false);
		expect(moveQueueItem(channel, "missing", null)).toBe(false);
		expect(idsIn(channel)).toEqual(ids);
		removeQueueItem(channel, 2);
		expect(moveQueueItem(channel, ids[0]!, ids[1]!)).toBe(false);
		expect(idsIn(channel)).toEqual([ids[0]!, ids[2]!, ids[3]!]);
		expect(idsIn(94205)).toEqual(other);
	});

	test("drop positions work in both directions and at the end", () => {
		const queue = ["a", "b", "c"].map((id) =>
			({ id }));

		expect(queueDropBeforeId(queue, "b", false)).toBe("b");
		expect(queueDropBeforeId(queue, "b", true)).toBe("c");
		expect(queueDropBeforeId(queue, "c", true)).toBeNull();
	});

	test("scrolls gradually near either edge and stops in the center or outside", () => {
		expect(queueScrollVelocity(100, 100, 400)).toBe(-240);
		expect(queueScrollVelocity(124, 100, 400)).toBe(-120);
		expect(queueScrollVelocity(250, 100, 400)).toBe(0);
		expect(queueScrollVelocity(376, 100, 400)).toBe(120);
		expect(queueScrollVelocity(400, 100, 400)).toBe(240);
		expect(queueScrollVelocity(99, 100, 400)).toBe(0);
		expect(queueScrollVelocity(401, 100, 400)).toBe(0);
		expect(queueScrollVelocity(100, 100, 100)).toBe(0);
	});
});
