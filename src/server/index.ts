import {
  Permission,
  PluginSlot,
  type UnloadPluginContext,
} from "@sharkord/plugin-sdk";
import { cleanupChannel, requestChannelStop } from "./channel-runtime";
import type { PlaybackSettings, TMusicContext } from "./context";
import { downloadBinary, isBinaryDownloading } from "./downloads";
import { noteFfmpegDownloadFinished, prepareFfmpeg } from "./ffmpeg-status";
import { prepareIntroFile } from "./intro";
import { setDataDir } from "./paths";
import { clearAllChannelStates, getChannelIds, getExistingState } from "./player-state";
import { registerPlayerActions } from "./register-actions";
import { translate } from "../i18n/text";
import { invalidatePlaybackSession } from "./session";

const onLoad = async (ctx: TMusicContext) => {
  setDataDir(ctx.dataPath);
  prepareFfmpeg(ctx.logger);

  try {
    await prepareIntroFile();
  } catch (error) {
    ctx.logger.error(
      "Failed to write the intro",
      error instanceof Error ? error.message : error,
    );
  }

  ctx.logger.log("Yandex Music loaded");
  ctx.ui.enable({ [PluginSlot.TOPBAR_RIGHT]: Permission.JOIN_VOICE_CHANNELS });

  const settings = await ctx.settings.register([
    {
      key: "token",
      name: "OAuth token",
      description:
        "Yandex Music account token. Sent only to api.music.yandex.net.",
      type: "secret",
      defaultValue: "",
    },
    {
      key: "bitrate",
      name: "Bitrate",
      description: "Opus bitrate in the voice channel",
      type: "string",
      defaultValue: "128k",
    },
  ] as const);

  const getPlaybackSettings = (): PlaybackSettings => ({
    token: settings.get("token").trim(),
    bitrate: settings.get("bitrate"),
  });

  ctx.events.on("voice:runtime_closed", ({ channelId }) => {
    requestChannelStop(ctx, channelId, true);
  });

  registerPlayerActions(ctx, getPlaybackSettings);

  ctx.commands.register({
    name: "update-ffmpeg",
    description: "Downloads the latest ffmpeg build",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker) => {
      if (isBinaryDownloading()) {
        return translate(invoker.locale, "ffmpeg.already");
      }

      downloadBinary(ctx.logger)
        .then(async () => {
          ctx.logger.log("Updated ffmpeg");
          await noteFfmpegDownloadFinished();
        })
        .catch((error: unknown) => {
          ctx.logger.error(
            "Failed to update ffmpeg",
            error instanceof Error ? error.message : error,
          );
        });

      return translate(invoker.locale, "ffmpeg.started");
    },
  });
};

const onUnload = (ctx: UnloadPluginContext) => {
  invalidatePlaybackSession();

  for (const channelId of getChannelIds()) {
    const state = getExistingState(channelId);

    if (state) {
      state.ffmpegEpoch += 1;
      state.endAction = "stop";
      state.skipWaiters = 0;
    }

    cleanupChannel(ctx, channelId);
  }

  clearAllChannelStates();
  ctx.logger.log("Yandex Music unloaded");
};

export { onLoad, onUnload };
