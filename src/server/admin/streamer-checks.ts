import type { StreamerCheckResult } from "../../contract";
import { text } from "../../i18n/text";
import { resolveInstanceProxy, type StoredConfig, type StoredStreamer } from "../config/model";
import { createFetch, proxyKey } from "../net/fetch";
import { checkVolna } from "../net/volna";
import { streamerCheck } from "./checks";

const checkStreamerConnection = async (config: StoredConfig, server: StoredStreamer): Promise<StreamerCheckResult> => {
  const streaming = resolveInstanceProxy(config, server, "streaming");
  const metadata = server.kind === "volna" ? resolveInstanceProxy(config, server, "metadata") : null;
  const routes = metadata && proxyKey(metadata) !== proxyKey(streaming)
    ? [{ route: "metadata" as const, proxy: metadata }, { route: "streaming" as const, proxy: streaming }]
    : [{ route: metadata ? "both" as const : "streaming" as const, proxy: streaming }];
  const checks = await Promise.all(routes.map(async ({ route, proxy }) => {
    const result = server.kind === "volna"
      ? await checkVolna(server, proxy)
      : await streamerCheck(createFetch(proxy), server.baseUrl, server.headers);
    return {
      ...result, route,
      proxy: proxy.kind === "direct" ? { kind: "direct" as const }
        : { kind: "proxy" as const, id: proxy.id, name: proxy.name },
    };
  }));
  const ok = checks.every((check) => check.ok);
  return { ok, message: text(ok ? "admin.connectionChecksOk" : "admin.connectionChecksFailed"), checks };
};

export { checkStreamerConnection };
