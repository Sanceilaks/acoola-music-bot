import {
  Permission,
  PluginSlot,
  type UnloadPluginContext,
} from "@sharkord/plugin-sdk";
import { cleanupChannel, requestChannelStop } from "./channel-runtime";
import type { TMusicContext } from "./context";
import { applyLegacy, normalizeConfig, requireAdmin } from "./config/model";
import { getConfig, replaceConfig } from "./config/runtime";
import { downloadBinary, downloadYtDlp, isBinaryDownloading, isUsqueDownloading, isYtDlpDownloading } from "./downloads";
import { noteFfmpegDownloadFinished, prepareFfmpeg } from "./ffmpeg-status";
import { prepareIntroFile } from "./intro";
import { setDataDir } from "./paths";
import { clearAllChannelStates, getChannelIds, getExistingState } from "./player-state";
import { registerPlayerActions } from "./register-actions";
import { STORAGE_KEY, registerAdminActions } from "./register-admin";
import { translate } from "../i18n/text";
import { invalidatePlaybackSession } from "./session";
import { clearArtworkCache, registerArtworkRoute } from "./artwork";
import { initUsque, installUsque, isUsqueInstalling, unloadUsque } from "./usque/runtime";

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

  const stored = normalizeConfig(await ctx.storage.get(STORAGE_KEY));

  if (!stored.migrated) {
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
    const migrated = applyLegacy(stored, {
      token: settings.get("token"),
      bitrate: settings.get("bitrate"),
    });

    await ctx.storage.set(STORAGE_KEY, migrated);
    replaceConfig(migrated);
  } else {
    replaceConfig(stored);
  }

  await initUsque(ctx).catch(() => ctx.logger.error("Failed to start Usque"));

  const getPlaybackSettings = () => ({
    bitrate: getConfig().bitrate,
    config: getConfig(),
  });

  registerAdminActions(ctx);
  registerArtworkRoute(ctx);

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
  ctx.commands.register({
    name: "update-yt-dlp",
    description: "Downloads the latest yt-dlp build. Run from the server Commands dialog.",
    requires: Permission.MANAGE_PLUGINS,
    ephemeral: true,
    executes: async (invoker) => {
      requireAdmin(await ctx.permissions.userCan(invoker.userId, Permission.MANAGE_PLUGINS));
      if (invoker.source === "chat") return translate(invoker.locale, "ytdlp.adminDialogOnly");
      if (isYtDlpDownloading()) return translate(invoker.locale, "ytdlp.already");
      downloadYtDlp(ctx.logger).catch((error: unknown) => {
        ctx.logger.error("Failed to update yt-dlp", error instanceof Error ? error.message : error);
      });
      return translate(invoker.locale, "ytdlp.started");
    },
  });
  ctx.commands.register({
    name: "install-update-usque",
    description: "Installs or updates Usque from its verified GitHub release. Run from server Commands.",
    requires: Permission.MANAGE_PLUGINS,
    ephemeral: true,
    executes: async (invoker) => {
      requireAdmin(await ctx.permissions.userCan(invoker.userId, Permission.MANAGE_PLUGINS));
      if (invoker.source === "chat") return translate(invoker.locale, "usque.adminDialogOnly");
      if (isUsqueInstalling() || isUsqueDownloading()) return translate(invoker.locale, "usque.installing");
      installUsque(ctx).catch(() => ctx.logger.error("Failed to install or update Usque"));
      return translate(invoker.locale, "usque.installStarted");
    },
  });
};

const onUnload = async (ctx: UnloadPluginContext) => {
  await unloadUsque();
  clearArtworkCache();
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
