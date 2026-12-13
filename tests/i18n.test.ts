import { describe, expect, test } from "bun:test";
import en from "../src/i18n/locales/en/plugin.json" with { type: "json" };
import ru from "../src/i18n/locales/ru/plugin.json" with { type: "json" };
import {
  describeError,
  normalizeLocale,
  parseUserText,
  translate,
  userError,
  userKey,
} from "../src/i18n/text";

const placeholders = (value: string): string[] =>
  [...value.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1] ?? "").sort();

describe("locales", () => {
  test("normalizes supported tags and falls back to english", () => {
    expect(normalizeLocale("ru")).toBe("ru");
    expect(normalizeLocale(" RU-ru ")).toBe("ru");
    expect(normalizeLocale("ru_RU")).toBe("ru");
    expect(normalizeLocale("en")).toBe("en");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("fr")).toBe("en");
    expect(normalizeLocale("zh")).toBe("en");
    expect(normalizeLocale(undefined)).toBe("en");
  });

  test("every locale has the english keys and the same placeholders", () => {
    const enKeys = Object.keys(en).sort();

    expect(Object.keys(ru).sort()).toEqual(enKeys);

    for (const key of enKeys) {
      expect(placeholders(ru[key as keyof typeof ru])).toEqual(
        placeholders(en[key as keyof typeof en]),
      );
    }
  });

  test("a missing key is returned unchanged and a missing catalog uses english", () => {
    expect(translate("en", "no.such.key")).toBe("no.such.key");
    expect(translate("ru", "no.such.key")).toBe("no.such.key");
    expect(translate("pt-BR", "stop.done")).toBe("Stopped.");
    expect(translate("en-US", "stop.done")).toBe("Stopped.");
  });

  test("plurals follow the locale and interpolate the count", () => {
    expect(translate("en", "queue.count", { count: 1 })).toBe("1 track");
    expect(translate("en", "queue.count", { count: 0 })).toBe("0 tracks");
    expect(translate("ru", "queue.count", { count: 1 })).toContain("1");
    expect(translate("ru", "queue.count", { count: 2 })).not.toBe(
      translate("ru", "queue.count", { count: 5 }),
    );
  });

  test("one call does not change the locale of another", () => {
    const russian = translate("ru", "player.pause");
    const english = translate("en", "player.pause");

    expect(english).toBe("Pause");
    expect(russian).toBe(ru["player.pause"]);
    expect(translate("en", "player.pause")).toBe("Pause");
    expect(translate("ru", "album.missing")).toBe(ru["album.missing"]);
  });

  test("server errors stay structured and the client locale renders them", () => {
    const error = userError("album.emptyTitled", { title: "Gone" });
    const parsed = parseUserText(error.message);

    expect(userKey(error)).toBe("album.emptyTitled");
    expect(parsed).toEqual({
      key: "album.emptyTitled",
      params: { title: "Gone" },
    });
    expect(describeError(error)).toBe(
      "The album “Gone” has no playable tracks.",
    );
    expect(translate("en", parsed?.key ?? "", parsed?.params)).toBe(
      "The album “Gone” has no playable tracks.",
    );
    expect(translate("ru", parsed?.key ?? "", parsed?.params)).toBe(
      ru["album.emptyTitled"].replace("{{title}}", "Gone"),
    );
    expect(parseUserText("not json")).toBeNull();
  });
});
