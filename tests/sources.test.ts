import { describe, expect, test } from "bun:test";
import { selectSource } from "../src/server/sources/registry";

describe("source routing", () => {
  test("plain text and yandex links stay on yandex", () => {
    expect(selectSource("кино", "yandex")).toBe("yandex");
    expect(selectSource("кино", "vk")).toBe("yandex");
    expect(selectSource("кино", "spotify")).toBe("yandex");
    expect(selectSource("кино", undefined)).toBe("yandex");
    expect(selectSource("https://music.yandex.ru/album/1/track/2", "vk")).toBe("yandex");
    expect(selectSource("https://music.yandex.ru/album/1", "vk")).toBe("yandex");
    expect(() => selectSource("   ", "yandex")).toThrow(/query\.required/);
    expect(() => selectSource("https://vk.ru/audio1_2", "yandex")).toThrow(/query\.unknown/);
    expect(() => selectSource("https://vk.com/audio-1_2", "yandex")).toThrow(/query\.unknown/);
    expect(() => selectSource("https://example.com/track/1", "yandex")).toThrow(/query\.unknown/);
  });
});
