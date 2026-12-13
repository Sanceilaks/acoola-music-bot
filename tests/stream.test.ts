import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { looksLikeAudio, probeAudio } from "../src/server/stream/probe";
import { firstAudio } from "../src/server/stream/race";
import { buildYdlsUrl, openYdls } from "../src/server/stream/ydls";
import { openYtDlp } from "../src/server/stream/ytdlp";
import { userError, userKey } from "../src/i18n/text";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const streamOf = (chunk: Uint8Array): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(chunk);
      controller.close();
    },
  });

const wait = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);

    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("aborted"));
      },
      { once: true },
    );
  });

describe("audio probe", () => {
  test("accepts an audio header and rejects html or an empty body", async () => {
    expect(looksLikeAudio(bytes("ID3rest"))).toBe(true);
    expect(looksLikeAudio(bytes("<html>"))).toBe(false);
    expect(looksLikeAudio(bytes("{"))).toBe(false);

    const probed = await probeAudio(streamOf(bytes("ID3audio-bytes")), new AbortController().signal);
    const reader = probed.stream.getReader();
    const first = await reader.read();

    expect(new TextDecoder().decode(first.value)).toContain("ID3audio");
    probed.cancel();
  });

  test("an http success that is not audio does not win", async () => {
    await expect(probeAudio(streamOf(bytes("<html>ok</html>")), new AbortController().signal)).rejects.toThrow(
      "invalid-audio",
    );
  });
});

describe("parallel streaming", () => {
  test("a slow success wins after a fast failure", async () => {
    const cancelled: string[] = [];
    const winner = await firstAudio(
      [
        {
          id: "fast",
          start: async () => {
            throw new Error("nope");
          },
        },
        {
          id: "slow",
          start: async () => {
            await wait(20);

            return {
              id: "slow",
              codec: "m4a",
              stream: streamOf(bytes("ID3")),
              cancel: () => {
                cancelled.push("slow");
              },
            };
          },
        },
      ],
      new AbortController().signal,
    );

    expect(winner.id).toBe("slow");
    expect(cancelled).not.toContain("slow");
  });

  test("one of two simultaneous successes is kept and the other is cancelled", async () => {
    const cancelled: string[] = [];
    const winner = await firstAudio(
      ["a", "b"].map((id) => ({
        id,
        start: async () => ({
          id,
          codec: null,
          stream: streamOf(bytes("ID3")),
          cancel: () => {
            cancelled.push(id);
          },
        }),
      })),
      new AbortController().signal,
    );

    await wait(10);

    expect(["a", "b"]).toContain(winner.id);
    expect(cancelled).toEqual([winner.id === "a" ? "b" : "a"]);
  });

  test("cancel before a winner rejects and late work is dropped", async () => {
    const parent = new AbortController();
    const cancelled: string[] = [];
    const pending = firstAudio(
      [
        {
          id: "late",
          start: async (signal) => {
            await wait(30, signal);

            return {
              id: "late",
              codec: null,
              stream: streamOf(bytes("ID3")),
              cancel: () => {
                cancelled.push("late");
              },
            };
          },
        },
      ],
      parent.signal,
    );

    parent.abort();

    await expect(pending).rejects.toThrow(/stream\.cancelled/);
    expect(userKey(await pending.catch((error: unknown) => error))).toBe("stream.cancelled");
  });

  test("a start deadline keeps each entry's error", async () => {
    const pending = firstAudio(
      [
        {
          id: "ydls",
          start: (signal) =>
            new Promise((_, reject) => {
              signal.addEventListener(
                "abort",
                () => reject(userError("stream.timeout", { detail: "HTTP 502 bad gateway" })),
                { once: true },
              );
            }),
        },
        {
          id: "ytdlp",
          start: (signal) =>
            new Promise((_, reject) => {
              signal.addEventListener(
                "abort",
                () => reject(userError("stream.timeout", { detail: "yt-dlp: ERROR: Sign in to confirm" })),
                { once: true },
              );
            }),
        },
      ],
      AbortSignal.timeout(40),
    );

    await expect(pending).rejects.toThrow(/stream\.timeout/);
    const error = await pending.catch((caught: unknown) => caught);

    expect(userKey(error)).toBe("stream.timeout");
    expect(JSON.stringify(error)).toContain("HTTP 502 bad gateway");
    expect(JSON.stringify(error)).toContain("yt-dlp: ERROR: Sign in to confirm");
    expect(JSON.stringify(error)).not.toContain("stream.cancelled");
  });

  test("every candidate failing is one error", async () => {
    await expect(
      firstAudio(
        [
          { id: "one", start: async () => Promise.reject(new Error("bad")) },
          { id: "two", start: async () => Promise.reject(new Error("bad")) },
        ],
        new AbortController().signal,
      ),
    ).rejects.toThrow(/stream\.allFailed/);
  });
});

describe("stream deadline", () => {
  test("a stalled YDLS request reports the deadline instead of a cancel", async () => {
    const stalled = Bun.serve({
      port: 0,
      fetch() {
        return new Response(new ReadableStream({ start() {} }));
      },
    });

    try {
      const pending = openYdls(
        `http://127.0.0.1:${stalled.port}/ydls`,
        [],
        "https://www.youtube.com/watch?v=abc",
        { kind: "direct" },
        AbortSignal.timeout(50),
      );

      await expect(pending).rejects.toThrow(/YDLS did not answer before the start deadline/);
      expect(userKey(await pending.catch((error: unknown) => error))).toBe("stream.timeout");
    } finally {
      stalled.stop(true);
    }
  });

  test("a yt-dlp deadline keeps stderr", async () => {
    const directory = await mkdtemp(join(tmpdir(), "ym-ytdlp-"));
    const file = join(directory, "yt-dlp");

    await Bun.write(file, "#!/bin/sh\necho 'ERROR: Sign in to confirm you are not a bot' >&2\nsleep 30\n");
    await Bun.spawn(["chmod", "+x", file]).exited;

    const previous = process.env.YT_DLP_BIN;

    process.env.YT_DLP_BIN = file;

    try {
      const pending = openYtDlp("https://www.youtube.com/watch?v=abc", { kind: "direct" }, AbortSignal.timeout(400));

      await expect(pending).rejects.toThrow(/Sign in to confirm you are not a bot/);
      expect(userKey(await pending.catch((error: unknown) => error))).toBe("stream.timeout");
    } finally {
      if (previous === undefined) delete process.env.YT_DLP_BIN;
      else process.env.YT_DLP_BIN = previous;

      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("YDLS urls", () => {
  test("keeps a path prefix and does not put the token in the url", () => {
    const url = new URL(buildYdlsUrl("https://example.test/ydls", "https://www.youtube.com/watch?v=abc"));

    expect(url.pathname.startsWith("/ydls")).toBe(true);
    expect(url.searchParams.get("format")).toBe("m4a");
    expect(url.searchParams.get("url")).toBe("https://www.youtube.com/watch?v=abc");
    expect(url.toString()).not.toContain("Bearer");
  });

  test("sends custom headers to YDLS and drops them after a redirect", async () => {
    const seen: { where: string; value: string | null }[] = [];
    const upstream = Bun.serve({
      port: 0,
      fetch(request) {
        seen.push({ where: "upstream", value: request.headers.get("x-gate") });

        return new Response(bytes("ID3xxxx"));
      },
    });
    const ydls = Bun.serve({
      port: 0,
      fetch(request) {
        seen.push({ where: "ydls", value: request.headers.get("x-gate") });
        const path = new URL(request.url).pathname;

        if (path === "/away") {
          return Response.redirect(`http://127.0.0.1:${upstream.port}/file`, 302);
        }

        return new Response(bytes("ID3xxxx"));
      },
    });

    try {
      const direct = await openYdls(
        `http://127.0.0.1:${ydls.port}/ydls`,
        [{ name: "X-Gate", value: "gate-secret" }],
        "https://www.youtube.com/watch?v=abc",
        { kind: "direct" },
        new AbortController().signal,
      );

      await direct.cancel();

      const redirected = await openYdls(
        `http://127.0.0.1:${ydls.port}/away`,
        [{ name: "X-Gate", value: "gate-secret" }],
        "https://www.youtube.com/watch?v=abc",
        { kind: "direct" },
        new AbortController().signal,
      );

      await redirected.cancel();
      expect(seen.filter((item) => item.where === "ydls").every((item) => item.value === "gate-secret")).toBe(true);
      expect(seen.find((item) => item.where === "upstream")?.value ?? null).toBeNull();
    } finally {
      ydls.stop(true);
      upstream.stop(true);
    }
  });
});
