import type { PluginContext } from "@sharkord/plugin-sdk";
import { userError } from "../i18n/text";
import { ensureFfmpeg, ffmpegIsPresent } from "./downloads";

type TFfmpegLogger = Pick<PluginContext["logger"], "log" | "error">;

let ffmpegReady = false;
let ffmpegInitError: Error | null = null;

const prepareFfmpeg = (logger: TFfmpegLogger): void => {
  ffmpegReady = false;
  ffmpegInitError = null;

  ensureFfmpeg(logger)
    .then(() => {
      ffmpegReady = true;
      logger.log("ffmpeg is ready");
    })
    .catch((error: unknown) => {
      ffmpegInitError = error instanceof Error ? error : new Error(String(error));
      logger.error("Failed to prepare ffmpeg", ffmpegInitError.message);
    });
};

const assertFfmpegReady = async (): Promise<void> => {
  if (ffmpegInitError) {
    throw userError("ffmpeg.failed", { detail: ffmpegInitError.message });
  }

  if (ffmpegReady || (await ffmpegIsPresent())) {
    ffmpegReady = true;

    return;
  }

  throw userError("ffmpeg.downloading");
};

const noteFfmpegDownloadFinished = async (): Promise<void> => {
  ffmpegInitError = null;
  ffmpegReady = await ffmpegIsPresent();
};

export { assertFfmpegReady, noteFfmpegDownloadFinished, prepareFfmpeg };
