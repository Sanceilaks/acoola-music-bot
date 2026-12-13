import { describe, expect, test } from "bun:test";
import { SpotifyApi } from "@spotify/web-api-ts-sdk";
import { defaultConfig, saveProvider, upsertProxy } from "../src/server/config/model";
import type { ProxyFetch } from "../src/server/net/fetch";
import { ProxiedClientCredentials } from "../src/server/sources/spotify-auth";
import { spotifyCacheKey, spotifyClient } from "../src/server/sources/spotify";

const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

describe("spotify transport auth", () => {
  test("token and API calls share one fetch, and concurrent auth is one request", async () => {
    const urls: string[] = [];
    let tokenCalls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchImpl: ProxyFetch = async (input) => {
      const url = String(input);

      urls.push(url);

      if (url.includes("accounts.spotify.com")) {
        tokenCalls += 1;
        await gate;

        return json({ access_token: "tok", token_type: "Bearer", expires_in: 3600 });
      }

      return json({ id: "track", name: "Song", duration_ms: 1000, artists: [{ name: "A" }] });
    };
    const strategy = new ProxiedClientCredentials("id", "secret", fetchImpl);
    const api = new SpotifyApi(strategy, { fetch: fetchImpl });
    const first = strategy.getOrCreateAccessToken();
    const second = strategy.getOrCreateAccessToken();

    release();

    const [left, right] = await Promise.all([first, second]);

    expect(left.access_token).toBe("tok");
    expect(right.access_token).toBe("tok");
    expect(tokenCalls).toBe(1);

    await strategy.getOrCreateAccessToken();
    expect(tokenCalls).toBe(1);

    await api.tracks.get("track");
    expect(urls.some((url) => url.includes("https://accounts.spotify.com/api/token"))).toBe(true);
    expect(urls.some((url) => url.includes("https://api.spotify.com/"))).toBe(true);
    expect(urls.join("\n")).not.toContain("secret");
  });

  test("an expired token is requested again", async () => {
    let tokenCalls = 0;
    const fetchImpl: ProxyFetch = async () => {
      tokenCalls += 1;

      return json({ access_token: `tok-${tokenCalls}`, token_type: "Bearer", expires_in: 0 });
    };
    const strategy = new ProxiedClientCredentials("id", "secret", fetchImpl);

    await strategy.getOrCreateAccessToken();
    await strategy.getOrCreateAccessToken();

    expect(tokenCalls).toBe(2);
  });

  test("a new secret or proxy endpoint replaces the cached client", () => {
    const base = saveProvider(
      upsertProxy(defaultConfig(), { name: "A", url: "http://127.0.0.1:8080" }),
      {
        id: "spotify",
        enabled: true,
        proxy: "direct",
        clientId: "id",
        clientSecret: "one",
        matching: true,
      },
    );
    const proxyId = base.proxies[0]!.id;
    const selected = saveProvider(base, {
      id: "spotify",
      enabled: true,
      proxy: proxyId,
      clientId: "id",
      clientSecret: "one",
      matching: true,
    });
    const first = spotifyClient(selected);
    const again = spotifyClient(selected);
    const changedSecret = saveProvider(selected, {
      id: "spotify",
      enabled: true,
      proxy: proxyId,
      clientId: "id",
      clientSecret: "two",
      matching: true,
    });
    const changedProxy = saveProvider(
      upsertProxy(selected, { id: proxyId, name: "A", url: "http://127.0.0.1:9090", password: "next" }),
      {
        id: "spotify",
        enabled: true,
        proxy: proxyId,
        clientId: "id",
        clientSecret: "one",
        matching: true,
      },
    );

    expect(again).toBe(first);
    expect(spotifyClient(changedSecret)).not.toBe(first);
    expect(spotifyClient(changedProxy)).not.toBe(first);
    expect(spotifyCacheKey(changedSecret)).not.toBe(spotifyCacheKey(selected));
    expect(spotifyCacheKey(changedProxy)).not.toBe(spotifyCacheKey(selected));
  });
});
