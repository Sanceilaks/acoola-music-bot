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

export { childEnv, openYtDlp, ytDlpArgs };
