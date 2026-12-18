import { describe, expect, test } from "bun:test";
import { shouldPrefixIntro } from "../src/server/intro-plan";

describe("intro", () => {
	test("plays only on a start from an empty queue", () => {
		expect(shouldPrefixIntro(0)).toBe(true);
		expect(shouldPrefixIntro(1)).toBe(false);
	});
});
