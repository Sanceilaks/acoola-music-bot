import { describe, expect, test } from "bun:test";
import { userError } from "../src/i18n/text";
import { failureLine, streamingOptionLabel } from "../src/server/stream/label";

describe("failure logs", () => {
  test("a user error keeps its sentence and the redacted technical reason", () => {
    const error = userError("youtube.failed", {
      detail: "HTTP 403 Forbidden Authorization: Bearer secret-token",
    });

    expect(failureLine(error)).toBe("YouTube did not answer. HTTP 403 Forbidden Authorization: [redacted]");
  });

  test("a streaming option names the server and the proxy", () => {
    expect(
      streamingOptionLabel({
        mode: "ydls",
        proxy: { kind: "direct" },
        streamerName: "streaming.oljk.ru",
      }),
    ).toBe("YDLS streaming.oljk.ru directly");
    expect(
      streamingOptionLabel({
        mode: "raw-link",
        proxy: { kind: "direct" },
      }),
    ).toBe("Raw link directly");
    expect(
      streamingOptionLabel({
        mode: "yt-dlp",
        proxy: {
          kind: "proxy",
          id: "proxy",
          name: "proxy.oljk.ru",
          endpoint: "http://proxy.oljk.ru:8080",
          protocol: "http",
        },
      }),
    ).toBe("Local yt-dlp through proxy proxy.oljk.ru");
  });
});
