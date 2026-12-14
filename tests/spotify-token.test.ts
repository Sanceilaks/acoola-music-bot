import { describe, expect, test } from "bun:test";
import { authorizeUrl, callbackResult, exchangeCode, parsePort, redirectUri } from "../scripts/spotify-token";

describe("spotify token script", () => {
  test("builds the localhost callback Spotify expects", () => {
    expect(parsePort(undefined)).toBe(3000);
    expect(parsePort("4387")).toBe(4387);
    expect(() => parsePort("0")).toThrow(/spotify-token/);
    expect(() => parsePort("nope")).toThrow(/spotify-token/);
    expect(redirectUri(3000)).toBe("http://127.0.0.1:3000/callback");
    expect(authorizeUrl("app", redirectUri(3000))).toBe(
      "https://accounts.spotify.com/authorize?response_type=code&client_id=app&redirect_uri=http%3A%2F%2F127.0.0.1%3A3000%2Fcallback",
    );
    expect(authorizeUrl("app", redirectUri(3000))).not.toContain("scope=");
  });

  test("reads only the authorization code", () => {
    const redirect = redirectUri(3000);

    expect(callbackResult("/callback?code=abc&state=z", redirect)).toEqual({ code: "abc" });
    expect(callbackResult("/favicon.ico", redirect)).toBeNull();
    expect(callbackResult("/callback?error=access_denied", redirect)).toEqual({ error: true });
    expect(callbackResult("/callback", redirect)).toEqual({ error: true });
  });

  test("the code exchange returns the refresh token and hides the failure body", async () => {
    const ok = exchangeCode(
      async (_input, init) => {
        expect(String(init?.body)).toContain("grant_type=authorization_code");
        expect(String(init?.body)).toContain("client_secret=secret");
        expect(String(init?.body)).not.toContain("refresh_token");

        return new Response(JSON.stringify({ refresh_token: "rt", access_token: "short" }), { status: 200 });
      },
      { clientId: "id", clientSecret: "secret", code: "code", redirectUri: redirectUri(3000) },
    );

    expect(await ok).toBe("rt");

    const failed = exchangeCode(
      async () => new Response(JSON.stringify({ error: "invalid_client", secret: "secret" }), { status: 400 }),
      { clientId: "id", clientSecret: "secret", code: "code", redirectUri: redirectUri(3000) },
    );

    await expect(failed).rejects.toThrow("Spotify did not return a refresh token.");
  });
});
