import { describe, expect, test } from "bun:test";
import type { PlayerStateSnapshot } from "../src/contract";
import type { TMusicContext } from "../src/server/context";
import { defaultConfig } from "../src/server/config/model";
import { getState } from "../src/server/player-state";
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
      coverUrl: null,
      durationSeconds: 214,
      source: "link",
    });

    state.currentTrack = { ...track, invokerUserId: 7 };
    state.queue = [{ ...track, invokerUserId: 7 }];
    state.streamActive = true;

    let read: ((invoker: { currentVoiceChannelId?: number }, payload: { channelId: number }) => Promise<PlayerStateSnapshot>) | undefined;
    const ctx = {
      actions: {
        register(action: { name: string; executes: unknown }) {
          if (action.name === "getPlayerState") {
            read = action.executes as typeof read;
          }
        },
      },
    } as unknown as TMusicContext;

    registerPlayerActions(ctx, () => ({ config: defaultConfig(), bitrate: "128k" }));

    expect(read).toBeDefined();
    const snapshot = await read!({ currentVoiceChannelId: undefined }, { channelId });

    expect(snapshot.streamActive).toBe(true);
    expect(snapshot.currentProvider).toBe("soundcloud");
    expect(snapshot.queue).toMatchObject([{ label: "Forss — Flickermood" }]);
  });
});
