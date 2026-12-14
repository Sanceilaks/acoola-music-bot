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
  deadline?: AbortSignal,
): Promise<ProbedBody> => {
  let current = buildYdlsUrl(baseUrl, mediaUrl);
  const started = current;
  let forwardCustom = true;
  let settled = false;
  const attempt = new AbortController();

  const stopAttempt = (): void => {
    if (!attempt.signal.aborted) attempt.abort(signal.aborted ? signal.reason : deadline?.reason);
  };

  const onParent = (): void => stopAttempt();

  const onDeadline = (): void => {
    if (!settled) stopAttempt();
  };

  if (signal.aborted) stopAttempt();
  else signal.addEventListener("abort", onParent, { once: true });

  if (deadline?.aborted) onDeadline();
  else deadline?.addEventListener("abort", onDeadline, { once: true });

  const aborted = (): Error => {
    if (isDeadline(signal) || (deadline?.aborted && !signal.aborted)) {
      return userError("stream.timeout", { detail: "YDLS did not answer before the start deadline" });
    }

    return userError("stream.cancelled");
  };

  try {
    for (let hop = 0; hop < 4; hop += 1) {
      if (attempt.signal.aborted) throw aborted();

      const response = await proxiedFetch(proxy, current, {
        signal: attempt.signal,
        headers: requestHeaders(customHeaders, forwardCustom),
        redirect: "manual",
      }).catch((error: unknown) => {
        if (attempt.signal.aborted) throw aborted();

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

      const body = await probeAudio(response.body, attempt.signal);

      settled = true;
      deadline?.removeEventListener("abort", onDeadline);

      return body;
    }

    throw userError("stream.invalid");
  } catch (error) {
    settled = true;
    deadline?.removeEventListener("abort", onDeadline);
    signal.removeEventListener("abort", onParent);

    if (!attempt.signal.aborted) attempt.abort();

    throw error;
  }
};

export { buildYdlsUrl, openYdls };
