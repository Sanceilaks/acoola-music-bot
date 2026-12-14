import { Permission } from "@sharkord/plugin-sdk";
import { text } from "../i18n/text";
import {
  availability,
  deleteProxy,
  deleteStreamer,
  effectiveProxy,
  publicConfig,
  requireAdmin,
  saveGeneral,
  saveProvider,
  upsertProxy,
  upsertStreamer,
  type StoredConfig,
} from "./config/model";
import { getConfig, updateConfig } from "./config/runtime";
import type { TMusicContext } from "./context";
import { exitIpCheck, streamerCheck } from "./admin/checks";
import { runDiagnosticStep } from "./admin/diagnose";
import { proxiedFetch } from "./net/fetch";
import { artworkUrlForTrack } from "./artwork";
import { getChannelIds, getExistingState, getPlayerStateSnapshot } from "./player-state";

const STORAGE_KEY = "config";

const persist = (ctx: TMusicContext) => async (config: StoredConfig): Promise<void> => {
  await ctx.storage.set(STORAGE_KEY, config);
};

const asAdmin = async (ctx: TMusicContext, userId: number): Promise<void> => {
  requireAdmin(await ctx.permissions.userCan(userId, Permission.MANAGE_PLUGINS));
};

const saved = (config: StoredConfig) => ({ config: publicConfig(config) });

const refreshArtworkForChannels = (ctx: TMusicContext, config: StoredConfig): void => {
  for (const channelId of getChannelIds()) {
    const state = getExistingState(channelId);
    if (!state?.currentTrack) continue;

    const bannerUrl = artworkUrlForTrack(config, state.currentTrack.sourceId, state.currentTrack.coverUrl);
    if (state.streamHandle) {
      try {
        state.streamHandle.update({ bannerUrl: bannerUrl ?? "" });
      } catch {
        ctx.logger.error("Failed to refresh the external stream artwork");
      }
    }
    ctx.push?.toAll({ channelId, player: getPlayerStateSnapshot(channelId) });
  }
};

const registerAdminActions = (ctx: TMusicContext): void => {
  ctx.actions.register({
    name: "getProviderAvailability",
    description: "Lists which music providers can accept a request",
    executes: async () => availability(getConfig()),
  });

  ctx.actions.register({
    name: "getAdminConfig",
    description: "Reads plugin configuration without secrets",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker) => {
      await asAdmin(ctx, invoker.userId);

      return publicConfig(getConfig());
    },
  });

  ctx.actions.register({
    name: "saveGeneral",
    description: "Saves bitrate, global proxy, and optional yt-dlp cookies",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      const config = await updateConfig((current) => saveGeneral(current, payload), persist(ctx));
      refreshArtworkForChannels(ctx, config);
      return saved(config);
    },
  });

  ctx.actions.register({
    name: "saveProxy",
    description: "Creates or updates a forward proxy",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      const config = await updateConfig((current) => upsertProxy(current, payload), persist(ctx));
      refreshArtworkForChannels(ctx, config);
      return saved(config);
    },
  });

  ctx.actions.register({
    name: "deleteProxy",
    description: "Deletes a proxy that nothing references",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      return saved(await updateConfig((config) => deleteProxy(config, payload.id), persist(ctx)));
    },
  });

  ctx.actions.register({
    name: "testProxy",
    description: "Checks that a proxy can reach the public web",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      const proxy = getConfig().proxies.find((item) => item.id === payload.id);

      if (!proxy) return { ok: false, message: text("admin.proxyMissing") };

      const effective = effectiveProxy(proxy);

      return exitIpCheck((input, init) => proxiedFetch(effective, input, init), effective);
    },
  });

  ctx.actions.register({
    name: "saveStreamer",
    description: "Creates or updates a YDLS server",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      return saved(await updateConfig((config) => upsertStreamer(config, payload), persist(ctx)));
    },
  });

  ctx.actions.register({
    name: "deleteStreamer",
    description: "Deletes a YDLS server that nothing references",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      return saved(
        await updateConfig((config) => deleteStreamer(config, payload.id), persist(ctx)),
      );
    },
  });

  ctx.actions.register({
    name: "testStreamer",
    description: "Checks that a YDLS base URL answers",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      const streamer = getConfig().streamers.find((item) => item.id === payload.id);

      if (!streamer) return { ok: false, message: text("admin.streamerMissing") };

      return streamerCheck(
        (input, init) => proxiedFetch({ kind: "direct" }, input, init),
        streamer.baseUrl,
        streamer.headers,
      );
    },
  });

  ctx.actions.register({
    name: "runDiagnostic",
    description: "Runs the saved-settings diagnostic for one music provider",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      return runDiagnosticStep(getConfig(), payload.provider, payload.step, {
        mediaUrl: payload.mediaUrl ?? null,
        trackId: payload.trackId ?? null,
      });
    },
  });

  ctx.actions.register({
    name: "saveSource",
    description: "Saves one music provider",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      const config = await updateConfig((current) => saveProvider(current, payload), persist(ctx));
      refreshArtworkForChannels(ctx, config);
      return saved(config);
    },
  });
};

export { STORAGE_KEY, registerAdminActions };
