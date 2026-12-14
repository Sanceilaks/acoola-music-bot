import { describe, expect, test } from "bun:test";
import {
  beginSkip,
  claimSkips,
  queuedDropsForExtraSkips,
  withChannelLock,
} from "../src/server/playback-lock";
import { clearAllChannelStates, getState, takeExternalStreams } from "../src/server/player-state";
import { releaseOwnedResources } from "../src/server/channel-runtime";
import type { TCleanupContext } from "../src/server/context";

describe("channel lock", () => {
  test("does not run two tasks for the same channel at once", async () => {
    let inside = 0;
    let maxInside = 0;
    const channelId = 91001;

    const run = (value: number): Promise<number> =>
      withChannelLock(channelId, async () => {
        inside += 1;
        maxInside = Math.max(maxInside, inside);
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
        inside -= 1;

        return value;
      });

    const values = await Promise.all([run(1), run(2), run(3)]);

    expect(maxInside).toBe(1);
    expect(values.sort()).toEqual([1, 2, 3]);
  });

  test("a thrown task still lets the next one in", async () => {
    const channelId = 91002;

    await expect(
      withChannelLock(channelId, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    await expect(withChannelLock(channelId, () => "ok")).resolves.toBe("ok");
  });

  test("two skips that arrive together start one playback", async () => {
    const channelId = 91003;
    const counter = getState(channelId);
    let starts = 0;

    const next = (): Promise<string> => {
      beginSkip(counter);

      return withChannelLock(channelId, async () => {
        const skips = claimSkips(counter);

        if (skips <= 0) return "Already switching.";

        starts += 1;
        await new Promise<void>((resolve) => setTimeout(resolve, 10));

        return `skips:${skips}`;
      });
    };

    const messages = await Promise.all([next(), next()]);

    expect(starts).toBe(1);
    expect(messages.sort()).toEqual(["Already switching.", "skips:2"]);
  });
});

describe("queuedDropsForExtraSkips", () => {
  test("one skip does not drop a queued track", () => {
    expect(queuedDropsForExtraSkips(1, 5)).toBe(0);
  });

  test("two skips drop one extra track when the queue can spare it", () => {
    expect(queuedDropsForExtraSkips(2, 5)).toBe(1);
  });

  test("extra skips leave the last queued track to play", () => {
    expect(queuedDropsForExtraSkips(4, 2)).toBe(1);
    expect(queuedDropsForExtraSkips(3, 1)).toBe(0);
    expect(queuedDropsForExtraSkips(3, 0)).toBe(0);
  });
});

describe("takeExternalStreams", () => {
  test("returns every handle, including one left only on streamHandle", () => {
    const state = getState(91004);
    const first = { streamId: 1, remove() {}, update() {} };
    const second = { streamId: 2, remove() {}, update() {} };
    const orphan = { streamId: 3, remove() {}, update() {} };

    state.externalStreams.push(first, second);
    state.streamHandle = orphan;

    expect(takeExternalStreams(state).map((handle) => handle.streamId)).toEqual([
      1, 2, 3,
    ]);
    expect(state.externalStreams).toEqual([]);
    expect(state.streamHandle).toBeNull();
  });
});

test("detached channel cleanup removes prepared audio", () => {
  const channelId = 91005;
  const state = getState(channelId);
  let removed = 0;
  state.preparedAudio = {
    url: "pipe:0",
    decryptionKey: null,
    codec: null,
    remove: async () => { removed++; },
    body: null,
    fetchImpl: null,
    reopen: null,
  };

  clearAllChannelStates();
  releaseOwnedResources({} as TCleanupContext, channelId, state);

  expect(removed).toBe(1);
  expect(state.preparedAudio).toBeNull();
});
