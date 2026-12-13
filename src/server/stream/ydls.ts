import type { EffectiveProxy } from "../config/model";
import { userError } from "../../i18n/text";
import { redactSecrets, technicalDetail } from "../net/error-detail";
import { proxiedFetch } from "../net/fetch";
import { isDeadline } from "./deadline";
import { probeAudio, type ProbedBody } from "./probe";

const buildYdlsUrl = (baseUrl: string, mediaUrl: string): string => {
  const url = new URL(baseUrl);

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw userError("admin.streamerUrl");
  }

  url.username = "";
  url.password = "";
  url.search = "";
  url.searchParams.set("format", "m4a");
  url.searchParams.set("url", mediaUrl);

  return url.toString();
};

const sameOrigin = (left: string, right: string): boolean => {
  const a = new URL(left);
  const b = new URL(right);

  return a.protocol === b.protocol && a.host === b.host;
};

const requestHeaders = (
  custom: readonly { name: string; value: string }[],
  forwardCustom: boolean,
): Record<string, string> => {
  const headers: Record<string, string> = { Accept: "audio/*,*/*" };

  if (!forwardCustom) return headers;

  for (const header of custom) headers[header.name] = header.value;

  return headers;
};

const openYdls = async (
  baseUrl: string,
  customHeaders: readonly { name: string; value: string }[],
  mediaUrl: string,
  proxy: EffectiveProxy,
  signal: AbortSignal,
): Promise<ProbedBody> => {
  let current = buildYdlsUrl(baseUrl, mediaUrl);
  const started = current;
  let forwardCustom = true;

  const aborted = (): Error => {
    if (!isDeadline(signal)) return userError("stream.cancelled");

    return userError("stream.timeout", { detail: "YDLS did not answer before the start deadline" });
  };

  for (let hop = 0; hop < 4; hop += 1) {
    if (signal.aborted) throw aborted();

    const response = await proxiedFetch(proxy, current, {
      signal,
      headers: requestHeaders(customHeaders, forwardCustom),
      redirect: "manual",
    }).catch((error: unknown) => {
      if (signal.aborted) throw aborted();

      const detail = technicalDetail(error);

      throw detail ? userError("stream.invalid", { detail }) : error;
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");

      if (!location) throw userError("stream.invalid", { detail: `HTTP ${response.status} redirect without Location` });

      const next = new URL(location, current).toString();

      if (!sameOrigin(started, next)) forwardCustom = false;

      current = next;
      continue;
    }

    if (!response.ok || !response.body) {
      const body = response.body ? redactSecrets(await response.text()).slice(0, 180) : "";

      throw userError("stream.invalid", { detail: redactSecrets(`HTTP ${response.status} ${body}`).slice(0, 400) });
    }

    return probeAudio(response.body, signal);
  }

  throw userError("stream.invalid");
};

export { buildYdlsUrl, openYdls };
