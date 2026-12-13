import { userKey, type MessageParams } from "../../i18n/text";

const SECRET_PARAM = /([?&](?:access_token|refresh_token|token|password|secret|code)=)[^&\s]+/gi;
const USERINFO = /([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi;
const AUTH_HEADER = /\b(authorization|proxy-authorization)\s*:\s*(?:bearer\s+)?\S+/gi;
const BEARER = /\b(bearer|oauth)\s+\S+/gi;

const redactSecrets = (value: string): string =>
  value
    .replace(USERINFO, "$1")
    .replace(AUTH_HEADER, "$1: [redacted]")
    .replace(BEARER, "$1 [redacted]")
    .replace(SECRET_PARAM, "$1[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);

const paramsOf = (error: unknown): MessageParams | undefined =>
  error && typeof error === "object" && "userParams" in error
    ? (error as { userParams?: MessageParams }).userParams
    : undefined;

const technicalDetail = (error: unknown, depth = 0): string => {
  if (depth > 4 || error == null) return "";
  if (typeof error === "string") return redactSecrets(error);

  if (typeof error !== "object") return "";

  const record = error as Record<string, unknown>;
  const saved = paramsOf(error);
  const savedDetail = [saved?.detail, saved?.details].filter((value): value is string => typeof value === "string" && value.trim().length > 0);

  if (userKey(error)) return redactSecrets(savedDetail.join(" | "));

  const parts: string[] = [];

  for (const name of ["code", "errno", "syscall"] as const) {
    const value = record[name];

    if (typeof value === "string" || typeof value === "number") parts.push(String(value));
  }

  if (typeof record.address === "string") {
    parts.push(typeof record.port === "number" ? `${record.address}:${record.port}` : record.address);
  }

  if (typeof record.status === "number") {
    const statusText = typeof record.statusText === "string" ? record.statusText.trim() : "";

    parts.push(statusText ? `HTTP ${record.status} ${statusText}` : `HTTP ${record.status}`);
  }

  if (error instanceof Error && error.message.trim()) parts.push(redactSecrets(error.message));

  const own = parts.filter(Boolean).join(" ");
  const cause = technicalDetail(record.cause, depth + 1);
  const combined = cause && cause !== own ? (own ? `${own} | ${cause}` : cause) : own;

  return redactSecrets(combined);
};

export { redactSecrets, technicalDetail };
