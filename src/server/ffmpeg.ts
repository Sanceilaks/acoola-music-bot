import { createSocket } from "node:dgram";
import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { describeError, userError } from "../i18n/text";
import { assertYandexFileUrl, createTrackDecipher, decryptTrack, downloadTrackBytes } from "./decrypt";
import { getFfmpegBinaryPath } from "./paths";

type TSpawnedStreamProcess = {
  ffmpeg: ReturnType<typeof Bun.spawn>;
  stop: () => void;
};

type TMusicOptions = {
  sourceUrl: string;
  decryptionKey?: string | null;
  codec?: string | null;
  audioPayloadType: number;
  audioSsrc: number;
  rtpHost: string;
  audioRtpPort: number;
  localRtpPort: number;
  seekSeconds?: number;
  bitrate?: string;
  log: (...messages: unknown[]) => void;
  error: (...messages: unknown[]) => void;
  debug: (...messages: unknown[]) => void;
  onEnd?: () => void;
};

const FORCE_KILL_TIMEOUT_MS = 1500;

const readLines = async (
  stream: ReadableStream<Uint8Array>,
  onLine: (line: string) => void,
): Promise<void> => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let reads = 0;

  const flush = (text: string) => {
    const trimmedLine = text.trim();

    if (trimmedLine) onLine(trimmedLine);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r\n|[\n\r]/);

      buffer = lines.pop() ?? "";

      for (const line of lines) flush(line);

      if (++reads % 25 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    flush(buffer);
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
};

const logFfmpegLine = (line: string, options: TMusicOptions): void => {
  if (/\[(error|fatal|panic)\]/.test(line)) {
    options.error("[FFmpeg]", line);

    return;
  }

  options.log("[FFmpeg]", line);
};

const pendingForcedKill = new WeakSet<object>();

const terminateProcess = (process: ReturnType<typeof Bun.spawn> | null): void => {
  if (!process) return;

  let exited = false;

  process.exited.finally(() => {
    exited = true;
  });

  try {
    process.kill("SIGCONT");
  } catch {}

  try {
    process.kill("SIGTERM");
  } catch {}

  if (pendingForcedKill.has(process as unknown as object)) return;

  pendingForcedKill.add(process as unknown as object);

  setTimeout(() => {
    pendingForcedKill.delete(process as unknown as object);

    if (exited) return;

    try {
      process.kill("SIGKILL");
    } catch {}
  }, FORCE_KILL_TIMEOUT_MS);
};

const reserveUdpPort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const socket = createSocket("udp4");

    const fail = (error: Error): void => {
      socket.close();
      reject(error);
    };

    socket.once("error", fail);
    socket.bind(0, () => {
      const address = socket.address();
      const port = typeof address === "object" ? address.port : 0;

      socket.close(() => {
        if (port <= 0) {
          reject(userError("ffmpeg.port"));

          return;
        }

        resolve(port);
      });
    });
  });

// comedia locks the PlainTransport to the first packet's source port.
// Every ffmpeg for that transport has to send from this same port.
const buildRtpUrl = (host: string, port: number, localPort: number): string =>
  `rtp://${host}:${port}?pkt_size=1200&localrtpport=${localPort}`;

const normalizeBitrate = (bitrate: string | undefined): string => {
  const trimmed = bitrate?.trim() ?? "";

  if (/^\d+(?:\.\d+)?k$/i.test(trimmed)) return trimmed.toLowerCase();
  if (/^\d+$/.test(trimmed)) return trimmed;

  return "128k";
};

const writeChunk = async (
  stdin: { write: (chunk: Uint8Array) => number | Promise<number>; flush: () => number | Promise<number> },
  chunk: Uint8Array,
): Promise<void> => {
  if (chunk.length === 0) return;

  await stdin.write(chunk);
  await stdin.flush();
};

const pumpDecryptedAudio = async (
  url: string,
  key: string,
  stdin: { write: (chunk: Uint8Array) => number | Promise<number>; flush: () => number | Promise<number>; end: () => number | Promise<number> },
  signal: AbortSignal,
): Promise<void> => {
  assertYandexFileUrl(url);

  const response = await fetch(url, {
    signal,
    headers: { Accept: "*/*" },
  });

  assertYandexFileUrl(response.url || url);

  if (!response.ok || !response.body) {
    throw userError("audio.downloadHttp", { status: response.status });
  }

  const decipher = createTrackDecipher(key);
  const reader = response.body.getReader();

  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();

      if (done) break;

      await writeChunk(stdin, decipher.update(value));
    }

    if (signal.aborted) return;

    await writeChunk(stdin, decipher.final());
    await stdin.end();
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
};

const materializeDecryptedFile = async (
  url: string,
  key: string,
  signal: AbortSignal,
): Promise<{ filePath: string; remove: () => Promise<void> }> => {
  const directory = await mkdtemp(path.join(tmpdir(), "yandex-music-"));
  const remove = (): Promise<void> => rm(directory, { recursive: true, force: true });

  try {
    const plain = decryptTrack(await downloadTrackBytes(url, signal), key);
    const filePath = path.join(directory, "audio.m4a");

    await writeFile(filePath, plain);

    return { filePath, remove };
  } catch (error) {
    await remove();
    throw error;
  }
};

const spawnMusicStream = async (
  options: TMusicOptions,
): Promise<TSpawnedStreamProcess> => {
  const ffmpegPath = getFfmpegBinaryPath();
  const audioBitrate = normalizeBitrate(options.bitrate);
  const decryptionKey = options.decryptionKey?.trim() ?? "";
  const decrypting = decryptionKey.length > 0;
  const seekSeconds = Math.max(0, options.seekSeconds ?? 0);
  const seeking = seekSeconds >= 0.05;
  const containerNeedsFile =
    decrypting && (/mp4/i.test(options.codec ?? "") || seeking);
  const abort = new AbortController();
  let removed = false;
  let removeFile = async (): Promise<void> => {};
  const stop = (): void => {
    abort.abort();

    if (removed) return;

    removed = true;
    void removeFile();
  };

  if (audioBitrate === "128k" && options.bitrate && options.bitrate.trim() !== "128k") {
    options.log("Invalid bitrate setting, using default 128k:", options.bitrate);
  }

  let input = options.sourceUrl;
  let stdinMode: "ignore" | "pipe" = "ignore";

  if (decrypting && containerNeedsFile) {
    const file = await materializeDecryptedFile(options.sourceUrl, decryptionKey, abort.signal);

    input = file.filePath;
    removeFile = file.remove;
    options.debug("Decrypted encraw audio to a temp file", options.codec ?? "");
  } else if (decrypting) {
    input = "pipe:0";
    stdinMode = "pipe";
    options.debug("Decrypting encraw audio into FFmpeg", options.codec ?? "");
  }

  const remoteInput = input.startsWith("https://");
  const ffmpegArgs = [
    "-hide_banner",
    "-nostats",
    "-loglevel",
    "level+warning",
    ...(remoteInput ? ["-user_agent", "YandexMusicDesktop/1.0"] : []),
    ...(seeking ? ["-ss", seekSeconds.toFixed(3)] : []),
    "-re",
    "-readrate_initial_burst",
    "0",
    "-i",
    input,
    "-vn",
    "-c:a",
    "libopus",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-b:a",
    audioBitrate,
    "-application",
    "audio",
    "-payload_type",
    String(options.audioPayloadType),
    "-ssrc",
    String(options.audioSsrc),
    "-f",
    "rtp",
    buildRtpUrl(options.rtpHost, options.audioRtpPort, options.localRtpPort),
  ];

  options.debug("Starting music stream with FFmpeg");

  let ffmpegProcess: ReturnType<typeof Bun.spawn>;

  try {
    ffmpegProcess = Bun.spawn({
      cmd: [ffmpegPath, ...ffmpegArgs],
      stdout: "ignore",
      stderr: "pipe",
      stdin: stdinMode,
    });
  } catch (error) {
    stop();
    throw error;
  }

  if (ffmpegProcess.stderr && typeof ffmpegProcess.stderr !== "number") {
    readLines(ffmpegProcess.stderr, (line) => logFfmpegLine(line, options)).catch(
      (error: unknown) => options.error("[FFmpeg stderr error]", error),
    );
  }

  if (stdinMode === "pipe") {
    const stdin = ffmpegProcess.stdin;

    if (!stdin || typeof stdin === "number") {
      stop();
      terminateProcess(ffmpegProcess);
      throw userError("ffmpeg.rejected");
    }

    void pumpDecryptedAudio(options.sourceUrl, decryptionKey, stdin, abort.signal).catch(
      (error: unknown) => {
        if (abort.signal.aborted) return;

        options.error("Could not decrypt the track", describeError(error));

        try {
          void stdin.end();
        } catch {}

        terminateProcess(ffmpegProcess);
      },
    );
  }

  ffmpegProcess.exited.then((exitCode) => {
    stop();

    if (exitCode !== 0) {
      options.error(`[FFmpeg] exited with code ${exitCode}`);
    }

    options.onEnd?.();
  });

  return { ffmpeg: ffmpegProcess, stop };
};

const killMusicStream = (process: TSpawnedStreamProcess | null): void => {
  if (!process) return;

  process.stop();
  terminateProcess(process.ffmpeg);
};

const signalMusicStream = (
  process: TSpawnedStreamProcess | null,
  signal: "SIGSTOP" | "SIGCONT",
): void => {
  if (!process) throw userError("pause.nothing");

  process.ffmpeg.kill(signal);
};

export { buildRtpUrl, killMusicStream, reserveUdpPort, signalMusicStream, spawnMusicStream };
export type { TSpawnedStreamProcess };
