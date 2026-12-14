import path from "path";
import { existsSync } from "fs";

let dataDir = "";

const setDataDir = (value: string): void => {
  dataDir = value;
};

const getDataDir = (): string => dataDir;

const getBinDir = (): string => path.join(dataDir, "bin");

const getDownloadDir = (): string => path.join(dataDir, "downloads");

const getFfmpegBinaryPath = (): string =>
  path.join(getBinDir(), process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");

const getYtDlpBinaryPath = (): string =>
  path.join(getBinDir(), process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");

const getUsqueBinaryPath = (): string =>
  path.join(getBinDir(), process.platform === "win32" ? "usque.exe" : "usque");

const getYtDlpExecutable = (): string =>
  process.env.YT_DLP_BIN?.trim() || (dataDir && existsSync(getYtDlpBinaryPath()) ? getYtDlpBinaryPath() : "yt-dlp");

export { getBinDir, getDataDir, getDownloadDir, getFfmpegBinaryPath, getYtDlpBinaryPath, getUsqueBinaryPath, getYtDlpExecutable, setDataDir };
