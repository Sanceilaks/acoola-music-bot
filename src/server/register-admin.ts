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
import { proxiedFetch } from "./net/fetch";

const STORAGE_KEY = "config";

const persist = (ctx: TMusicContext) => async (config: StoredConfig): Promise<void> => {
  await ctx.storage.set(STORAGE_KEY, config);
};

const asAdmin = async (ctx: TMusicContext, userId: number): Promise<void> => {
  requireAdmin(await ctx.permissions.userCan(userId, Permission.MANAGE_PLUGINS));
};

const saved = (config: StoredConfig) => ({ config: publicConfig(config) });

const probe = async (
  run: () => Promise<Response>,
): Promise<{ ok: boolean; message: ReturnType<typeof text> }> => {
  try {
    const response = await run();

    return {
      ok: response.status > 0 && response.status < 500,
      message: text(response.status > 0 && response.status < 500 ? "admin.testOk" : "admin.testFailed"),
    };
  } catch {
    return { ok: false, message: text("admin.testFailed") };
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
    description: "Saves bitrate and the global proxy",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      return saved(await updateConfig((config) => saveGeneral(config, payload), persist(ctx)));
    },
  });

  ctx.actions.register({
    name: "saveProxy",
    description: "Creates or updates a forward proxy",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      return saved(await updateConfig((config) => upsertProxy(config, payload), persist(ctx)));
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

      if (effective.kind === "proxy" && effective.protocol !== "http" && effective.protocol !== "https") {
        return { ok: false, message: text("admin.proxyTransport") };
      }

      return probe(() =>
        proxiedFetch(effective, "https://example.com/", { signal: AbortSignal.timeout(8000) }),
      );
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

      const headers: Record<string, string> = {};

      for (const header of streamer.headers) headers[header.name] = header.value;

      return probe(() =>
        proxiedFetch({ kind: "direct" }, streamer.baseUrl, {
          headers,
          redirect: "manual",
          signal: AbortSignal.timeout(8000),
        }),
      );
    },
  });

  ctx.actions.register({
    name: "saveSource",
    description: "Saves one music provider",
    requires: Permission.MANAGE_PLUGINS,
    executes: async (invoker, payload) => {
      await asAdmin(ctx, invoker.userId);

      return saved(await updateConfig((config) => saveProvider(config, payload), persist(ctx)));
    },
  });
};

export { STORAGE_KEY, registerAdminActions };
