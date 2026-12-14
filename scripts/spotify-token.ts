import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { argv, exit, platform, stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";

const TOKEN_URL = "https://accounts.spotify.com/api/token";
const CALLBACK_PATH = "/callback";
const MISSING_TOKEN = "Spotify did not return a refresh token.";
const DENIED = "Spotify did not authorize the request.";

const redirectUri = (port: number): string => `http://127.0.0.1:${port}${CALLBACK_PATH}`;

const parsePort = (value: string | undefined): number => {
  const port = value === undefined ? 3000 : Number(value);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Usage: bun run spotify-token [port]");
  }

  return port;
};

const authorizeUrl = (clientId: string, redirect: string): string => {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirect,
  });

  return `https://accounts.spotify.com/authorize?${params.toString()}`;
};

type CallbackResult = { code: string } | { error: true } | null;

const callbackResult = (requestUrl: string | undefined, redirect: string): CallbackResult => {
  let url: URL;

  try {
    url = new URL(requestUrl ?? "/", redirect);
  } catch {
    return null;
  }

  if (url.pathname !== CALLBACK_PATH) return null;
  if (url.searchParams.has("error")) return { error: true };

  const code = url.searchParams.get("code")?.trim() ?? "";

  return code ? { code } : { error: true };
};

const tokenForm = (fields: Record<string, string>): string =>
  Object.entries(fields)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");

const exchangeCode = async (
  request: (input: string, init?: RequestInit) => Promise<Response>,
  input: { clientId: string; clientSecret: string; code: string; redirectUri: string },
): Promise<string> => {
  const response = await request(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenForm({
      grant_type: "authorization_code",
      redirect_uri: input.redirectUri,
      code: input.code,
      client_id: input.clientId,
      client_secret: input.clientSecret,
    }),
  });

  if (!response.ok) throw new Error(MISSING_TOKEN);

  let json: unknown;

  try {
    json = await response.json();
  } catch {
    throw new Error(MISSING_TOKEN);
  }

  const refresh =
    json && typeof json === "object" && "refresh_token" in json
      ? (json as { refresh_token?: unknown }).refresh_token
      : null;

  if (typeof refresh !== "string" || !refresh.trim()) throw new Error(MISSING_TOKEN);

  return refresh;
};

const page = (message: string): string =>
  `<!doctype html><meta charset="utf-8"><title>Spotify</title><p>${message}</p>`;

const send = (response: ServerResponse, status: number, message: string, done?: () => void): void => {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  response.end(page(message), done);
};

const openBrowser = (url: string): void => {
  const command = platform === "win32" ? "cmd" : platform === "darwin" ? "open" : "xdg-open";
  const args = platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  const show = (): void => {
    console.log(`Open this URL:\n${url}`);
  };

  child.once("error", show);
  child.once("exit", (code) => {
    if (code !== 0 && code !== null) show();
  });
  child.unref();
};

const main = async (): Promise<void> => {
  const port = parsePort(argv[2]);
  const redirect = redirectUri(port);
  const rl = createInterface({ input: stdin, output: stdout });

  console.log(`Add this exact URL to the Spotify app's Redirect URIs:\n${redirect}`);

  const clientId = (await rl.question("Client ID: ")).trim();
  const clientSecret = (await rl.question("Client secret: ")).trim();

  rl.close();

  if (!clientId || !clientSecret) throw new Error("A client ID and client secret are required.");

  const link = authorizeUrl(clientId, redirect);

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (error?: Error): void => {
      if (settled) return;

      settled = true;
      if (timer) clearTimeout(timer);
      server.close();
      if (error) reject(error);
      else resolve();
    };
    const server = createServer((request: IncomingMessage, response: ServerResponse) => {
      if (settled) {
        send(response, 404, "This page is only the Spotify redirect.");

        return;
      }

      const result = callbackResult(request.url, redirect);

      if (!result) {
        send(response, 404, "This page is only the Spotify redirect.");

        return;
      }

      if ("error" in result) {
        send(response, 400, `${DENIED} You can close this window.`, () => finish(new Error(DENIED)));

        return;
      }

      void exchangeCode(fetch, {
        clientId,
        clientSecret,
        code: result.code,
        redirectUri: redirect,
      })
        .then((refreshToken) => {
          send(response, 200, "You can close this window and return to the terminal.", () => {
            console.log(`Paste these into the plugin's Spotify source settings.

Client ID:
${clientId}

Client secret:
${clientSecret}

Refresh token:
${refreshToken}`);
            finish();
          });
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : "";

          send(response, 502, `${MISSING_TOKEN} You can close this window.`, () =>
            finish(new Error(message.includes(clientSecret) ? MISSING_TOKEN : message || MISSING_TOKEN)),
          );
        });
    });

    timer = setTimeout(() => finish(new Error("Timed out waiting for Spotify.")), 5 * 60 * 1000);
    server.once("error", (error) => finish(error));
    server.listen(port, "127.0.0.1", () => {
      console.log(`Opening ${link}`);
      openBrowser(link);
    });
  });

  exit(0);
};

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : MISSING_TOKEN);
    exit(1);
  });
}

export { authorizeUrl, callbackResult, exchangeCode, parsePort, redirectUri, tokenForm };
