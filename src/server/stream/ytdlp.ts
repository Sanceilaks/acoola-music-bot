import { spawn, type ChildProcess } from "node:child_process";
import type { EffectiveProxy } from "../config/model";
import { userError } from "../../i18n/text";
import { redactSecrets, technicalDetail } from "../net/error-detail";
import { isDeadline } from "./deadline";
import { probeAudio, type ProbedBody } from "./probe";
import { getYtDlpExecutable } from "../paths";
import { createCookieFile } from "./cookies";

const PROXY_ENV = [
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "no_proxy",
  "NO_PROXY",
] as const;

const childEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env };

  for (const name of PROXY_ENV) delete env[name];

  return env;
};

const ytDlpArgs = (mediaUrl: string, proxy: EffectiveProxy): string[] => [
  "--no-playlist",
  "--no-warnings",
  "--proxy",
  proxy.kind === "direct" ? "" : proxy.endpoint,
  "-f",
  "bestaudio/best",
  "-o",
  "-",
  mediaUrl,
];

const resolveYtDlpArgs = (mediaUrl: string, proxy: EffectiveProxy, cookiePath?: string): string[] => [
  "--no-playlist",
  "--no-warnings",
  "--proxy",
  proxy.kind === "direct" ? "" : proxy.endpoint,
  ...(cookiePath ? ["--cookies", cookiePath] : []),
  "-f",
  "bestaudio/best",
  "--dump-single-json",
  "--",
  mediaUrl,
];

const killGroup = (child: ChildProcess): void => {
  const pid = child.pid;

  if (!pid) return;

  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {}
  }

  setTimeout(() => {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {}
  }, 700);
};

const collectText = async (stream: NodeJS.ReadableStream | null, maxBytes: number): Promise<string> => {
  if (!stream) return "";

  let output = "";

  for await (const chunk of stream) {
    output += Buffer.from(chunk as Buffer).toString("utf8");
    if (output.length > maxBytes) {
      output = output.slice(0, maxBytes);
      break;
    }
  }

  return output;
};

type YtDlpFormat = {
  url?: string;
  protocol?: string;
  ext?: string;
  abr?: number;
  tbr?: number;
  quality?: number;
  vcodec?: string | null;
  http_headers?: Record<string, unknown>;
};

type YtDlpInfo = YtDlpFormat & {
  formats?: YtDlpFormat[];
  requested_formats?: YtDlpFormat[];
};

const bitrateOf = (format: YtDlpFormat): number => format.abr ?? format.tbr ?? format.quality ?? 0;

const pickYtDlpFormat = (info: YtDlpInfo): YtDlpFormat | null => {
  const requested = (info.requested_formats ?? []).filter((format) => format.url);
  const formats = (info.formats ?? []).filter((format) =>
    format.url && (!format.vcodec || format.vcodec === "none" || format.vcodec === "0"),
  );
  const pool = requested.length > 0
    ? requested
    : formats.length > 0
      ? formats
      : [info];

  return [...pool].sort((left, right) => bitrateOf(right) - bitrateOf(left))[0] ?? null;
};

const resolveYtDlpAudio = async (
  mediaUrl: string,
  proxy: EffectiveProxy,
  signal: AbortSignal,
  deadline?: AbortSignal,
  cookies = "",
): Promise<{
  url: string;
  protocol: "http" | "hls" | "unknown";
  format: string | null;
  headers: Record<string, string>;
}> => {
  const cookieFile = await createCookieFile(cookies);
  const child = spawn(getYtDlpExecutable(), resolveYtDlpArgs(mediaUrl, proxy, cookieFile?.path), {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: childEnv(),
  });
  const cancel = (): void => killGroup(child);
  const abort = (): void => cancel();
  const timer = setTimeout(() => cancel(), 20_000);
  const onDeadline = (): void => cancel();

  signal.addEventListener("abort", abort, { once: true });
  deadline?.addEventListener("abort", onDeadline, { once: true });

  try {
    const [output, stderr, code] = await Promise.all([
      collectText(child.stdout, 4 * 1024 * 1024),
      collectText(child.stderr, 8 * 1024),
      new Promise<number | null>((resolve) => child.once("exit", resolve)),
    ]);

    if (signal.aborted) throw isDeadline(signal) ? deadlineError(signal) : userError("stream.cancelled");
    if (deadline?.aborted && !signal.aborted) throw deadlineError(deadline);
    if (code !== 0 || !output) {
      throw userError("stream.invalid", {
        detail: redactSecrets(`yt-dlp exit ${code ?? "signal"}: ${stderr}`).slice(0, 400),
      });
    }

    let info: YtDlpInfo;

    try {
      info = JSON.parse(output) as YtDlpInfo;
    } catch {
      throw userError("stream.invalid", { detail: "yt-dlp metadata was truncated" });
    }

    const format = pickYtDlpFormat(info);
    if (!format?.url?.trim()) throw userError("audio.noUrl");

    const url = format.url.trim();
    const protocol = /m3u8/i.test(format.protocol ?? "") || /\.m3u8(?:[?#]|$)/i.test(url)
      ? "hls"
      : /^(?:https?|http)$/.test(format.protocol ?? "")
        ? "http"
        : "unknown";
    const headers = Object.fromEntries(
      Object.entries(format.http_headers ?? {}).flatMap(([name, value]) =>
        typeof name === "string" && typeof value === "string" ? [[name, value] as const] : [],
      ),
    );

    return { url, protocol, format: format.ext ?? null, headers };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    deadline?.removeEventListener("abort", onDeadline);
    if (cookieFile) void cookieFile.remove();
  }
};

const deadlineError = (signal: AbortSignal): Error => {
  const detail = signal.reason instanceof Error ? signal.reason.message : "";

  return userError("stream.timeout", detail ? { detail } : {});
};

const openYtDlp = async (
  mediaUrl: string,
  proxy: EffectiveProxy,
  signal: AbortSignal,
  deadline?: AbortSignal,
  cookies = "",
): Promise<ProbedBody> => {
  const cookieFile = await createCookieFile(cookies);
  const bin = getYtDlpExecutable();
  const args = ytDlpArgs(mediaUrl, proxy);
  if (cookieFile) args.splice(args.length - 1, 0, "--cookies", cookieFile.path);
  const child = spawn(bin, args, {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: childEnv(),
  });
  if (cookieFile) child.once("close", () => { void cookieFile.remove(); });

  let stderr = "";

  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = `${stderr}${chunk.toString()}`.slice(-400);
  });

  const cancel = (): void => {
    killGroup(child);
  };

  const deadlineError = (): Error => {
    const detail = redactSecrets(stderr).trim();

    return userError("stream.timeout", {
      detail: (detail ? `yt-dlp: ${detail}` : "yt-dlp produced no output before the start deadline").slice(0, 400),
    });
  };

  const onAbort = (): void => cancel();

  if (signal.aborted) {
    cancel();
    throw isDeadline(signal) ? deadlineError() : userError("stream.cancelled");
  }

  signal.addEventListener("abort", onAbort, { once: true });

  let settled = false;

  const onDeadline = (): void => {
    if (!settled) cancel();
  };

  if (deadline?.aborted) {
    cancel();
    throw deadlineError();
  }

  deadline?.addEventListener("abort", onDeadline, { once: true });

  const failed = new Promise<never>((_, reject) => {
    child.once("error", (error: unknown) => {
      if (!settled) reject(userError("stream.ytdlpMissing", { detail: technicalDetail(error) }));
    });
    child.once("exit", (code) => {
      if (settled) return;

      if (signal.aborted) {
        reject(isDeadline(signal) ? deadlineError() : userError("stream.cancelled"));

        return;
      }

      if (deadline?.aborted) {
        reject(deadlineError());

        return;
      }

      if (code !== 0 && code !== null) {
        reject(userError("stream.invalid", { detail: redactSecrets(`yt-dlp exit ${code}: ${stderr}`).slice(0, 400) }));
      }
    });
  });

  if (!child.stdout) {
    cancel();
    throw userError("stream.ytdlpMissing");
  }

  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const finish = (): void => {
        if (closed) return;

        closed = true;

        try {
          controller.close();
        } catch {}
      };

      child.stdout.on("data", (chunk: Buffer) => {
        if (closed) return;

        try {
          controller.enqueue(new Uint8Array(chunk));
        } catch {
          closed = true;
        }
      });
      child.stdout.on("end", finish);
      child.stdout.on("error", () => {
        if (closed) return;

        closed = true;

        try {
          controller.error(userError("stream.invalid"));
        } catch {}
      });
    },
    cancel() {
      closed = true;
      cancel();
    },
  });

  try {
    const result = await Promise.race([
      probeAudio(stream, deadline ? AbortSignal.any([signal, deadline]) : signal),
      failed,
    ]);

    settled = true;
    deadline?.removeEventListener("abort", onDeadline);

    return result;
  } catch (error) {
    settled = true;
    deadline?.removeEventListener("abort", onDeadline);
    signal.removeEventListener("abort", onAbort);
    cancel();

    if (deadline?.aborted && !signal.aborted) throw deadlineError();
    if (isDeadline(signal)) throw deadlineError();

    throw error;
  }
};

export { childEnv, openYtDlp, resolveYtDlpAudio, ytDlpArgs };
