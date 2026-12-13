import { describe, expect, test } from "bun:test";
import { continueAfterFailedStart } from "../src/server/playback";

describe("failed start", () => {
  test("plays the next queued track until three starts have failed", () => {
    expect(continueAfterFailedStart(2, 1)).toBe(true);
    expect(continueAfterFailedStart(1, 2)).toBe(true);
    expect(continueAfterFailedStart(4, 3)).toBe(false);
    expect(continueAfterFailedStart(0, 1)).toBe(false);
  });
});
