import type { PluginContext } from "@sharkord/plugin-sdk";
import fs from "fs/promises";
import path from "path";
import { createHash } from "node:crypto";
import { getBinDir, getDownloadDir, getFfmpegBinaryPath, getUsqueBinaryPath, getYtDlpBinaryPath } from "./paths";
import { extractUsqueBinary } from "./usque/archive";

type TDownloadLogger = Pick<PluginContext["logger"], "log" | "error">;

const downloadPaths: Record<string, string> = {
  linux_x64:
    "https://github.com/diogomartino/plugin-binaries/releases/latest/download/ffmpeg-linux-x64.tar.gz",
  linux_arm64:
    "https://github.com/diogomartino/plugin-binaries/releases/latest/download/ffmpeg-linux-arm64.tar.gz",
  win32_x64:
    "https://github.com/diogomartino/plugin-binaries/releases/latest/download/ffmpeg-win64.tar.gz",
};

const ensureDir = async (dir: string, logger?: TDownloadLogger) => {
  await fs.mkdir(dir, { recursive: true });
};

const pathExists = async (targetPath: string): Promise<boolean> => {
  try {
    await fs.access(targetPath);

    return true;
  } catch {
    return false;
  }
};

const getPlatformArch = (): string => `${process.platform}_${process.arch}`;

const findFileRecursive = async (
  rootDir: string,
  fileName: string,
): Promise<string | null> => {
  const entries = await fs.readdir(rootDir, { withFileTypes: true });

  for (const entry of entries) {
    const entryPath = path.join(rootDir, entry.name);

    if (entry.isFile() && entry.name === fileName) return entryPath;

    if (entry.isDirectory()) {
      const nestedPath = await findFileRecursive(entryPath, fileName);

      if (nestedPath) return nestedPath;
    }
  }

  return null;
};

const downloadFile = async (
  url: string,
  outputPath: string,
  logger: TDownloadLogger,
  maxBytes = Infinity,
): Promise<void> => {
  await ensureDir(path.dirname(outputPath), logger);
  logger.log(`Starting download from ${url} to ${outputPath}`);

  const response = await fetch(url);

  if (!response.ok || !response.body) {
    throw new Error(`Failed to download file: ${response.status} ${response.statusText}`);
  }

  const file = await fs.open(outputPath, "w");
  const reader = response.body.getReader();
  let bytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;
      if (value) {
        bytes += value.byteLength;
        if (bytes > maxBytes) throw new Error("Download exceeds size limit");
        await file.write(value);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}

    await file.close();
  }
};

const downloadFfmpeg = async (
  tempDir: string,
  logger: TDownloadLogger,
): Promise<void> => {
  const arch = getPlatformArch();
  const url = downloadPaths[arch];

  if (!url) {
    throw new Error(`No ffmpeg download URL configured for architecture: ${arch}`);
  }

  const binaryPath = getFfmpegBinaryPath();
  const binaryName = path.basename(binaryPath);
  const archivePath = path.join(tempDir, `ffmpeg_${arch}.tar.gz`);
  const extractPath = path.join(tempDir, "extract");
  const extractedName = path.basename(new URL(url).pathname).replace(/\.tar\.gz$/, "");

  await ensureDir(getBinDir(), logger);
  await downloadFile(url, archivePath, logger);
  await ensureDir(extractPath, logger);

  const archive = new Bun.Archive(await Bun.file(archivePath).bytes());

  await archive.extract(extractPath);

  const extractedBinaryPath =
    (await findFileRecursive(extractPath, extractedName)) ??
    (await findFileRecursive(extractPath, binaryName));

  if (!extractedBinaryPath) {
    throw new Error(`Could not find ffmpeg in extracted archive: ${archivePath}`);
  }

  await fs.rename(extractedBinaryPath, binaryPath);

  if (process.platform !== "win32") {
    await fs.chmod(binaryPath, 0o755);
  }

  logger.log(`FFmpeg downloaded successfully to ${binaryPath}`);
};

let inFlight: Promise<void> | null = null;

const downloadBinary = (logger: TDownloadLogger): Promise<void> => {
  if (inFlight) return inFlight;

  const tempDir = path.join(getDownloadDir(), "ffmpeg");

  inFlight = (async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
    await ensureDir(tempDir, logger);

    try {
      await downloadFfmpeg(tempDir, logger);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  })().finally(() => {
    inFlight = null;
  });

  return inFlight;
};

const isBinaryDownloading = (): boolean => inFlight !== null;

const ffmpegIsPresent = async (): Promise<boolean> => {
  const binaryPath = getFfmpegBinaryPath();

  if (!(await pathExists(binaryPath))) return false;

  const stats = await fs.stat(binaryPath);

  return stats.isFile();
};

const ensureFfmpeg = async (logger: TDownloadLogger): Promise<void> => {
  if (await ffmpegIsPresent()) {
    logger.log(`Using existing binary at ${getFfmpegBinaryPath()}`);

    return;
  }

  logger.log(`Binary missing at ${getFfmpegBinaryPath()}, starting download`);
  await downloadBinary(logger);
};

const ytDlpAssets: Record<string, string> = {
  linux_x64: "yt-dlp_linux",
  linux_arm64: "yt-dlp_linux_aarch64",
  win32_x64: "yt-dlp.exe",
  win32_arm64: "yt-dlp_arm64.exe",
  darwin_x64: "yt-dlp_macos",
  darwin_arm64: "yt-dlp_macos",
};

let ytDlpInFlight: Promise<void> | null = null;

const downloadYtDlp = (logger: TDownloadLogger): Promise<void> => {
  if (ytDlpInFlight) return ytDlpInFlight;

  ytDlpInFlight = (async () => {
    const asset = ytDlpAssets[getPlatformArch()];
    if (!asset) throw new Error(`No yt-dlp build for architecture: ${getPlatformArch()}`);

    const base = "https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/";
    const sums = await fetch(`${base}SHA2-256SUMS`);
    if (!sums.ok) throw new Error(`Could not download yt-dlp checksums: HTTP ${sums.status}`);
    const expected = (await sums.text()).split(/\r?\n/).find((line) => line.trim().endsWith(`  ${asset}`))?.trim().split(/\s+/)[0];
    if (!expected || !/^[a-f0-9]{64}$/i.test(expected)) throw new Error(`No SHA-256 checksum for ${asset}`);

    await fs.mkdir(getDownloadDir(), { recursive: true });
    const tempDir = await fs.mkdtemp(path.join(getDownloadDir(), "yt-dlp-"));
    try {
      const tempPath = path.join(tempDir, asset);
      await downloadFile(`${base}${asset}`, tempPath, logger);
      const digest = createHash("sha256").update(await fs.readFile(tempPath)).digest("hex");
      if (digest.toLowerCase() !== expected.toLowerCase()) throw new Error("yt-dlp checksum mismatch");
      if (process.platform !== "win32") await fs.chmod(tempPath, 0o755);
      await fs.mkdir(getBinDir(), { recursive: true });
      const target = getYtDlpBinaryPath();
      if (process.platform !== "win32") {
        await fs.rename(tempPath, target);
      } else {
        const backup = `${target}.backup`;
        const hadOld = await pathExists(target);
        if (hadOld) await fs.rename(target, backup);
        try {
          await fs.rename(tempPath, target);
        } catch (error) {
          if (hadOld) await fs.rename(backup, target);
          throw error;
        }
        if (hadOld) await fs.rm(backup, { force: true });
      }
      logger.log(`yt-dlp downloaded successfully to ${target}`);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  })().finally(() => { ytDlpInFlight = null; });

  return ytDlpInFlight;
};

const isYtDlpDownloading = (): boolean => ytDlpInFlight !== null;

const usqueAssets: Record<string, string> = {
  linux_x64: "linux_amd64",
  linux_arm64: "linux_arm64",
  darwin_x64: "darwin_amd64",
  darwin_arm64: "darwin_arm64",
  win32_x64: "windows_amd64",
  win32_arm64: "windows_arm64",
  win32_ia32: "windows_386",
};

let usqueInFlight: Promise<void> | null = null;

const downloadUsque = (logger: TDownloadLogger): Promise<void> => {
  if (usqueInFlight) return usqueInFlight;

  usqueInFlight = (async () => {
    const platform = usqueAssets[getPlatformArch()];
    if (!platform) throw new Error(`No Usque build for architecture: ${getPlatformArch()}`);

    const releaseResponse = await fetch("https://api.github.com/repos/Diniboy1123/usque/releases/latest", {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "sharkord-music-bot" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!releaseResponse.ok) throw new Error(`Could not read Usque release: HTTP ${releaseResponse.status}`);
    const release = await releaseResponse.json() as { tag_name?: unknown; assets?: { name?: string; digest?: string }[] };
    const tag = release.tag_name;
    if (typeof tag !== "string" || !/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error("Invalid Usque release version");
    const asset = `usque_${tag.slice(1)}_${platform}.zip`;
    if (!release.assets?.some((item) => item.name === asset)) throw new Error(`Usque release lacks ${asset}`);
    const base = `https://github.com/Diniboy1123/usque/releases/download/${tag}/`;
    const checksumAsset = release.assets.find((item) => item.name === "checksums.txt");
    let expected = release.assets.find((item) => item.name === asset)?.digest?.replace(/^sha256:/, "") ?? "";
    if (checksumAsset) {
      const sums = await fetch(`${base}checksums.txt`, { signal: AbortSignal.timeout(15_000) });
      if (!sums.ok) throw new Error(`Could not read Usque checksums: HTTP ${sums.status}`);
      expected = (await sums.text()).split(/\r?\n/).find((line) => line.endsWith(`  ${asset}`))?.split(/\s+/)[0] ?? "";
    }
    if (!/^[a-f0-9]{64}$/i.test(expected)) throw new Error(`No SHA-256 checksum for ${asset}`);

    await fs.mkdir(getDownloadDir(), { recursive: true });
    const tempDir = await fs.mkdtemp(path.join(getDownloadDir(), "usque-"));
    try {
      const archivePath = path.join(tempDir, asset);
      await downloadFile(`${base}${asset}`, archivePath, logger, 30 * 1024 * 1024);
      const archive = await fs.readFile(archivePath);
      const digest = createHash("sha256").update(archive).digest("hex");
      if (digest.toLowerCase() !== expected.toLowerCase()) throw new Error("Usque checksum mismatch");
      const binaryPath = path.join(tempDir, process.platform === "win32" ? "usque.exe" : "usque");
      await fs.writeFile(binaryPath, extractUsqueBinary(archive, process.platform === "win32" ? "usque.exe" : "usque"), { mode: 0o700 });
      await fs.mkdir(getBinDir(), { recursive: true });
      const target = getUsqueBinaryPath();
      if (process.platform !== "win32") {
        await fs.rename(binaryPath, target);
      } else {
        const backup = `${target}.backup`;
        const hadOld = await pathExists(target);
        if (hadOld) await fs.rename(target, backup);
        try {
          await fs.rename(binaryPath, target);
        } catch (error) {
          if (hadOld) await fs.rename(backup, target);
          throw error;
        }
        if (hadOld) await fs.rm(backup, { force: true });
      }
      logger.log(`Usque ${tag} installed`);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  })().finally(() => { usqueInFlight = null; });

  return usqueInFlight;
};

const isUsqueDownloading = (): boolean => usqueInFlight !== null;

export { downloadBinary, downloadUsque, downloadYtDlp, ensureFfmpeg, ffmpegIsPresent, isBinaryDownloading, isUsqueDownloading, isYtDlpDownloading };
