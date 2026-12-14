import { mkdir, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { translate } from "../i18n/text";
import { introMp3Base64 } from "./intro-asset";
import { getDataDir } from "./paths";
import type { QueueItem } from "./player-state";

const INTRO_LABEL_KEY = "intro.dedication";
const INTRO_SECONDS = 7.04;

let introFilePath: string | null = null;

const prepareIntroFile = async (): Promise<void> => {
  const directory = getDataDir() || tmpdir();
  const target = path.join(directory, "yandex-music-intro.mp3");

  await mkdir(directory, { recursive: true });
  await writeFile(target, Buffer.from(introMp3Base64, "base64"));
  introFilePath = target;
};

const introQueueItem = (invokerUserId: number, enabled = true): QueueItem | null => {
  if (!enabled || !introFilePath) return null;

  return {
    sourceId: "local",
    trackId: "local:intro",
    label: translate("en", INTRO_LABEL_KEY),
    labelKey: INTRO_LABEL_KEY,
    coverUrl: null,
    durationSeconds: INTRO_SECONDS,
    source: "link",
    artists: [],
    album: null,
    isrc: null,
    canonicalUrl: null,
    invokerUserId,
    localFilePath: introFilePath,
  };
};

export { introQueueItem, prepareIntroFile };
