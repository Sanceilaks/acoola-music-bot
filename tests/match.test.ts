import { describe, expect, test } from "bun:test";
import { pickMatch, type Recording } from "../src/server/match/recording";

const song = (patch: Partial<Recording>): Recording => ({
  title: "Nightcall",
  artists: ["Kavinsky"],
  durationSeconds: 258,
  album: "OutRun",
  isrc: null,
  ...patch,
});

describe("recording match", () => {
  test("picks the closer recording instead of the first result", () => {
    const requested = song({});
    const index = pickMatch(requested, [
      song({ title: "Night Drive", artists: ["Other"], durationSeconds: 180, album: null }),
      song({}),
    ]);

    expect(index).toBe(1);
  });

  test("keeps a live recording when the request is live and rejects it otherwise", () => {
    const studio = song({});
    const live = song({ title: "Nightcall (Live)", durationSeconds: 270 });

    expect(pickMatch(studio, [live])).toBeNull();
    expect(pickMatch(song({ title: "Nightcall (Live)" }), [live, studio])).toBe(0);
  });

  test("rejects a weak field of candidates", () => {
    expect(
      pickMatch(song({}), [
        song({ title: "Daycall", artists: ["Someone"], durationSeconds: 40, album: "Other" }),
      ]),
    ).toBeNull();
  });

  test("an exact ISRC outranks a title collision and a mismatch is rejected", () => {
    const requested = song({ isrc: "USAAA0000001" });

    expect(
      pickMatch(requested, [
        song({ title: "Nightcall", isrc: "USBBB0000002" }),
        song({ title: "Night Call", artists: ["Kavinsky"], isrc: "USAAA0000001", album: null }),
      ]),
    ).toBe(1);
  });
});
