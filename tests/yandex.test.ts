import { describe, expect, test } from "bun:test";
import { defaultConfig } from "../src/server/config/model";
import {
  YandexMusicClient,
  type HttpResponseBody,
  type JsonObject,
  type JsonValue,
} from "ya-music-api-ts-lib";
import {
  albumByLink,
  assertYandexUrl,
  buildMp3Url,
  classifyQuery,
  explainYandexError,
  isReadyAudioUrl,
  parseAlbumLink,
  parsePlaylistLink,
  parseTrackLink,
  pickDownloadVariant,
  playableFromRaw,
  resolveAudioUrl,
  tracksFromPlaylistItems,
} from "../src/server/yandex";
import { openTrackAudio, resolveMusic } from "../src/server/sources/registry";

const XML = `
<download-info>
  <host>storage.mds.yandex.net</host>
  <path>/foo/bar.mp3</path>
  <ts>123</ts>
  <s>abc</s>
</download-info>
`;

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });

// A real client whose transport never touches the network.
const clientServing = (body: JsonValue, status = 200): YandexMusicClient =>
  new YandexMusicClient({
    transport: {
      request: async () => ({
        body: body as HttpResponseBody,
        headers: {},
        status,
        statusText: "",
        url: "https://api.music.yandex.net/",
      }),
    },
  });

const stubFetch = (respond: (url: URL) => Response) => {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; authorization: string | null }[] = [];

  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = new URL(String(input));

    calls.push({
      url: url.toString(),
      authorization: new Headers(init?.headers).get("authorization"),
    });

    return respond(url);
  }) as typeof fetch;

  return {
    calls,
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
};

describe("download url", () => {
  test("signs the public download-info salt into a yandex mp3 url", () => {
    expect(buildMp3Url(XML)).toBe(
      "https://storage.mds.yandex.net/get-mp3/62cdbbe3ae4435a0326b62e815acf860/123/foo/bar.mp3",
    );
  });

  test("unescapes the xml path before signing", () => {
    const xml = XML.replace("/foo/bar.mp3", "/foo/a&amp;b.mp3");
    const url = new URL(buildMp3Url(xml));

    expect(url.pathname.endsWith("/foo/a&b.mp3")).toBe(true);
  });

  test("rejects a download host that is not yandex", () => {
    expect(() =>
      buildMp3Url(XML.replace("storage.mds.yandex.net", "evil.example")),
    ).toThrow(/audio\.host/);
  });
});

describe("host allowlist", () => {
  test("accepts yandex https hosts and rejects everything else", () => {
    expect(assertYandexUrl("https://api.music.yandex.net/tracks").hostname).toBe(
      "api.music.yandex.net",
    );
    expect(assertYandexUrl("https://storage.mds.yandex.ru/file").hostname).toBe(
      "storage.mds.yandex.ru",
    );
    expect(() => assertYandexUrl("http://api.music.yandex.net/tracks")).toThrow(
      /https/,
    );
    expect(() => assertYandexUrl("https://yandex.net.evil.com/file")).toThrow(
      /audio\.host/,
    );
    expect(() => assertYandexUrl("https://notyandex.ru/file")).toThrow(
      /audio\.host/,
    );
  });

  test("treats only a direct yandex audio url as ready to play", () => {
    expect(
      isReadyAudioUrl("https://storage.mds.yandex.net/get-mp3/sign/1/a.mp3"),
    ).toBe(true);
    expect(isReadyAudioUrl("https://evil.example/get-mp3/sign/1/a.mp3")).toBe(
      false,
    );
    expect(isReadyAudioUrl("http://storage.mds.yandex.net/a.mp3")).toBe(false);
    expect(isReadyAudioUrl("https://api.music.yandex.net/tracks/1/download-info")).toBe(
      false,
    );
    expect(
      isReadyAudioUrl(
        "https://api.music.yandex.net/get-mp3/U2FsdGVkX1-abc?sign=1&ts=2",
      ),
    ).toBe(false);
  });
});

describe("queries", () => {
  test("parses album and bare track links", () => {
    expect(
      parseTrackLink("https://music.yandex.ru/album/1193829/track/10994777"),
    ).toEqual({ trackId: "10994777", albumId: "1193829" });
    expect(parseTrackLink("https://music.yandex.com/track/10994777?utm=1")).toEqual(
      { trackId: "10994777", albumId: null },
    );
    expect(parseTrackLink("https://music.yandex.kz/album/1/track/2")).toEqual({
      trackId: "2",
      albumId: "1",
    });
    expect(parseTrackLink("кино")).toBeNull();
    expect(parseTrackLink("https://music.yandex.ru/album/1193829")).toBeNull();
    expect(parseAlbumLink("https://music.yandex.ru/album/1193829")).toEqual({
      albumId: "1193829",
    });
    expect(parseAlbumLink("https://music.yandex.com/album/1193829?utm=1")).toEqual({
      albumId: "1193829",
    });
    expect(parseAlbumLink("https://music.yandex.ru/album/1193829/track/10994777")).toBeNull();
    expect(parseAlbumLink("https://music.yandex.ru/album/nope")).toBeNull();
    expect(parseAlbumLink("https://music.yandex.ru/album/1193829/extra")).toBeNull();
    expect(parseAlbumLink("https://example.com/album/1")).toBeNull();
    expect(
      parsePlaylistLink("https://music.yandex.ru/users/yamusic-daily/playlists/10183644"),
    ).toEqual({
      kind: "playlist",
      owner: "yamusic-daily",
      playlistKind: "10183644",
    });
    expect(
      parsePlaylistLink("https://music.yandex.com/users/123/playlists/3?utm=1"),
    ).toEqual({ kind: "playlist", owner: "123", playlistKind: "3" });
    expect(parsePlaylistLink("https://music.yandex.ru/playlists/lk.abc-def")).toEqual({
      kind: "playlistUuid",
      uuid: "lk.abc-def",
    });
    expect(
      parsePlaylistLink(
        "https://music.yandex.kz/playlist/3b5e0c8e-1111-2222-3333-444444444444",
      ),
    ).toEqual({
      kind: "playlistUuid",
      uuid: "3b5e0c8e-1111-2222-3333-444444444444",
    });
    expect(parsePlaylistLink("https://music.yandex.ru/album/1/track/2")).toBeNull();
    expect(parsePlaylistLink("https://music.yandex.ru/users/foo/playlists/nope")).toBeNull();
  });

  test("classifies search text, tracks, albums, and playlists", () => {
    expect(classifyQuery("  кино  ")).toEqual({ kind: "search", text: "кино" });
    expect(classifyQuery("https://music.yandex.by/album/4/track/5")).toEqual({
      kind: "track",
      trackId: "5",
      albumId: "4",
    });
    expect(classifyQuery("https://music.yandex.ru/album/1193829")).toEqual({
      kind: "album",
      albumId: "1193829",
    });
    expect(
      classifyQuery("https://music.yandex.ru/users/me/playlists/9"),
    ).toEqual({ kind: "playlist", owner: "me", playlistKind: "9" });
    expect(() => classifyQuery("   ")).toThrow(/query\.required/);
    expect(() => classifyQuery("https://music.yandex.ru/album/nope")).toThrow(
      /query\.needLink/,
    );
    expect(() => classifyQuery("https://example.com/track/1")).toThrow(
      /query\.needLink/,
    );
  });
});

describe("tracks", () => {
  test("prefers a full mp3 over a louder preview and a different codec", () => {
    const picked = pickDownloadVariant([
      {
        codec: "aac",
        bitrateInKbps: 256,
        downloadInfoUrl: "https://api.music.yandex.net/aac",
      },
      {
        codec: "mp3",
        bitrateInKbps: 192,
        downloadInfoUrl: "https://api.music.yandex.net/mp3",
        preview: false,
      },
      {
        codec: "mp3",
        bitrateInKbps: 320,
        downloadInfoUrl: "https://api.music.yandex.net/preview",
        preview: true,
      },
    ]);

    expect(picked.downloadInfoUrl).toBe("https://api.music.yandex.net/mp3");
  });

  test("falls back to the best preview when nothing else exists", () => {
    const picked = pickDownloadVariant([
      {
        codec: "mp3",
        bitrateInKbps: 64,
        downloadInfoUrl: "https://api.music.yandex.net/low",
        preview: true,
      },
      {
        codec: "mp3",
        bitrateInKbps: 128,
        downloadInfoUrl: "https://api.music.yandex.net/high",
        preview: true,
      },
    ]);

    expect(picked.downloadInfoUrl).toBe("https://api.music.yandex.net/high");
  });

  test("reads a rich playlist track", () => {
    const playable = playableFromRaw(
      {
        id: 10,
        albumId: 20,
        track: {
          id: 10,
          title: "Song",
          durationMs: 125000,
          coverUri: "avatars.yandex.net/get-music-content/x/%%",
          artists: [{ name: "Band" }, { name: "Guest" }],
          albums: [{ id: 20 }],
          available: true,
        },
      },
      "playlist",
    );

    expect(playable).toEqual({
      sourceId: "yandex",
      trackId: "10:20",
      label: "Band, Guest — Song",
      coverUrl: "https://avatars.yandex.net/get-music-content/x/200x200",
      durationSeconds: 125,
      source: "playlist",
      artists: ["Band", "Guest"],
      album: null,
      isrc: null,
      canonicalUrl: null,
    });
  });

  test("reads a short playlist row and skips an unavailable one", () => {
    const tracks = tracksFromPlaylistItems([
      { id: 1, albumId: 8, title: "Hidden", available: false },
      {
        id: 2,
        albumId: 3,
        title: "Open",
        artists: [{ name: "A" }],
        durationMs: 4000,
      },
    ]);

    expect(tracks.map((track) => track.trackId)).toEqual(["2:3"]);
    expect(tracks[0]?.label).toBe("A — Open");
    expect(tracks[0]?.durationSeconds).toBe(4);
  });
});

describe("albums", () => {
  const runtime = (token: string) => {
    const config = defaultConfig();

    config.providers.yandex.token = token;

    return { bitrate: "128k", config };
  };
  const CREDENTIALS = runtime("y0_secret");
  const ALBUM_LINK = "https://music.yandex.ru/album/1193829";

  // Shaped after /albums/{id}/with-tracks: the discs arrive as volumes, and
  // the tracks normally carry neither their albums nor a cover of their own.
  const albumTrack = (id: number, title: string, extra: JsonObject = {}) => ({
    id,
    title,
    available: true,
    artists: [{ id: 5101, name: "Pink Floyd" }],
    durationMs: 180000,
    trackSource: "album",
    ...extra,
  });

  const ALBUM = {
    id: 1193829,
    title: "The Wall",
    type: "album",
    year: 1979,
    coverUri: "avatars.yandex.net/get-music-content/2d0e0f0c/%%",
    trackCount: 4,
    volumes: [
      [
        albumTrack(10994777, "In the Flesh?", { durationMs: 201000 }),
        albumTrack(10994778, "The Thin Ice", { available: false }),
        albumTrack(10994779, "Another Brick in the Wall, Part 2", {
          version: "Remastered 2011",
          durationMs: 236000,
          coverUri: "avatars.yandex.net/get-music-content/brick/%%",
          albums: [{ id: 999 }],
        }),
      ],
      [albumTrack(10994780, "Hey You", { durationMs: 284000 })],
    ],
  };

  const FILE_INFO = {
    downloadInfo: {
      codec: "mp3",
      transport: "encraw",
      key: "000102030405060708090a0b0c0d0e0f",
      url: "https://strm.yandex.net/music-v2/crypt/track",
    },
  };

  test("queues the discs in order under the album's id and skips unavailable tracks", async () => {
    const loaded = await albumByLink(
      clientServing({ result: ALBUM }),
      "1193829",
    );

    expect(loaded.title).toBe("The Wall");
    expect(loaded.tracks).toEqual([
      {
        sourceId: "yandex",
        trackId: "10994777:1193829",
        label: "Pink Floyd — In the Flesh?",
        coverUrl:
          "https://avatars.yandex.net/get-music-content/2d0e0f0c/200x200",
        durationSeconds: 201,
        source: "album",
        artists: ["Pink Floyd"],
        album: null,
        isrc: null,
        canonicalUrl: null,
      },
      {
        sourceId: "yandex",
        trackId: "10994779:1193829",
        label: "Pink Floyd — Another Brick in the Wall, Part 2 (Remastered 2011)",
        coverUrl: "https://avatars.yandex.net/get-music-content/brick/200x200",
        durationSeconds: 236,
        source: "album",
        artists: ["Pink Floyd"],
        album: null,
        isrc: null,
        canonicalUrl: null,
      },
      {
        sourceId: "yandex",
        trackId: "10994780:1193829",
        label: "Pink Floyd — Hey You",
        coverUrl:
          "https://avatars.yandex.net/get-music-content/2d0e0f0c/200x200",
        durationSeconds: 284,
        source: "album",
        artists: ["Pink Floyd"],
        album: null,
        isrc: null,
        canonicalUrl: null,
      },
    ]);
  });

  test("reads a flat track list when the album has no volumes", async () => {
    const loaded = await albumByLink(
      clientServing({
        result: {
          id: 7,
          title: "Single",
          tracks: [albumTrack(1, "A"), albumTrack(2, "B")],
        },
      }),
      "7",
    );

    expect(loaded.tracks.map((track) => track.trackId)).toEqual(["1:7", "2:7"]);
    expect(loaded.tracks.map((track) => track.source)).toEqual([
      "album",
      "album",
    ]);
  });

  test("explains a missing album, an empty one, and a rejected token", async () => {
    await expect(
      albumByLink(clientServing({ message: "Not found" }, 404), "1"),
    ).rejects.toThrow(/album\.missing/);
    await expect(
      albumByLink(
        clientServing({
          result: {
            id: 2,
            title: "Gone",
            volumes: [[albumTrack(3, "Hidden", { available: false })]],
          },
        }),
        "2",
      ),
    ).rejects.toThrow(/album\.emptyTitled/);
    await expect(
      albumByLink(clientServing({ message: "Unauthorized" }, 401), "2"),
    ).rejects.toThrow(/auth\.rejected/);
  });

  test("resolves an album link through the source and sends the token to the api host", async () => {
    const { calls, restore } = stubFetch(() => json({ result: ALBUM }));

    try {
      const loaded = await resolveMusic(ALBUM_LINK, "yandex", CREDENTIALS);

      expect(calls).toEqual([
        {
          url: "https://api.music.yandex.net/albums/1193829/with-tracks",
          authorization: "OAuth y0_secret",
        },
      ]);
      expect(loaded.title).toBe("The Wall");
      expect(loaded.tracks.map((track) => track.label)).toEqual([
        "Pink Floyd — In the Flesh?",
        "Pink Floyd — Another Brick in the Wall, Part 2 (Remastered 2011)",
        "Pink Floyd — Hey You",
      ]);
    } finally {
      restore();
    }
  });

  test("requests an album track's file by its own id and the album's id", async () => {
    const { calls, restore } = stubFetch((url) =>
      json(url.pathname === "/get-file-info" ? FILE_INFO : { result: ALBUM }),
    );

    try {
      const loaded = await resolveMusic(ALBUM_LINK, "yandex", CREDENTIALS);
      const first = loaded.tracks[0];

      if (!first) throw new Error("the album has no tracks");

      const audio = await openTrackAudio(first, CREDENTIALS);

      expect(calls).toHaveLength(2);
      expect(calls[1]?.url).toContain(
        "https://api.music.yandex.net/get-file-info",
      );
      expect(calls[1]?.url).toContain("trackId=10994777%3A1193829");
      expect(calls[1]?.authorization).toBe("OAuth y0_secret");
      expect(audio.decryptionKey).toBe("000102030405060708090a0b0c0d0e0f");
    } finally {
      restore();
    }
  });

  test("needs the token before it asks for an album", async () => {
    const { calls, restore } = stubFetch(() => json({ result: ALBUM }));

    try {
      await expect(
        resolveMusic(ALBUM_LINK, "yandex", runtime(" ")),
      ).rejects.toThrow(/auth\.missing/);
      expect(calls).toHaveLength(0);
    } finally {
      restore();
    }
  });
});

describe("token handling", () => {
  const originalFetch = globalThis.fetch;

  const restoreFetch = () => {
    globalThis.fetch = originalFetch;
  };

  test("does not forward an oauth token that leaked into an upstream error", () => {
    const error = explainYandexError(new Error("rejected OAuth y0_super-secret"));

    expect(error.message).toContain("upstream.failed");
    expect(error.message).not.toContain("y0_super-secret");
    expect(error.message).not.toContain("OAuth y0");
  });

  test("does not send the token to a non-yandex download host", async () => {
    const calls: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);

      calls.push(url);

      if (url.includes("/get-file-info")) {
        return new Response("no", { status: 404 });
      }

      return new Response("nope", { status: 200 });
    }) as typeof fetch;

    try {
      const client = {
        tracks: {
          downloadInfo: async () => [
            {
              codec: "mp3",
              bitrateInKbps: 320,
              downloadInfoUrl: "https://evil.example/steal.xml",
              preview: false,
            },
          ],
        },
      } as unknown as YandexMusicClient;

      await expect(resolveAudioUrl(client, "y0_secret", "1")).rejects.toThrow(
        /audio\.host/,
      );
      expect(calls).toEqual([
        expect.stringContaining("https://api.music.yandex.net/get-file-info"),
      ]);
    } finally {
      restoreFetch();
    }
  });

  test("fetches download xml only from a yandex host and with the oauth header", async () => {
    const calls: { url: string; authorization: string | null; client: string | null }[] = [];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const url = String(input);

      calls.push({
        url,
        authorization: headers.get("authorization"),
        client: headers.get("x-yandex-music-client"),
      });

      if (url.includes("/get-file-info")) {
        return new Response("no", { status: 404 });
      }

      return new Response(XML, { status: 200 });
    }) as typeof fetch;

    try {
      const client = {
        tracks: {
          downloadInfo: async () => [
            {
              codec: "mp3",
              bitrateInKbps: 320,
              downloadInfoUrl: "https://api.music.yandex.net/tracks/1/download-info",
              preview: false,
            },
          ],
        },
      } as unknown as YandexMusicClient;

      const audio = await resolveAudioUrl(client, "y0_secret", "1");

      expect(calls).toEqual([
        {
          url: expect.stringContaining("https://api.music.yandex.net/get-file-info"),
          authorization: "OAuth y0_secret",
          client: "YandexMusicDesktopAppWindows/5.95.0",
        },
        {
          url: "https://api.music.yandex.net/tracks/1/download-info",
          authorization: "OAuth y0_secret",
          client: null,
        },
      ]);
      expect(audio.preview).toBe(false);
      expect(audio.decryptionKey).toBeNull();
      expect(audio.url.startsWith("https://storage.mds.yandex.net/get-mp3/")).toBe(
        true,
      );
    } finally {
      restoreFetch();
    }
  });

  test("plays encraw audio with the file-info key and does not touch download-info", async () => {
    const calls: { url: string; authorization: string | null }[] = [];
    let downloadInfoCalled = false;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);

      calls.push({
        url: String(input),
        authorization: headers.get("authorization"),
      });

      return new Response(
        JSON.stringify({
          result: {
            downloadInfo: {
              codec: "mp3",
              transport: "encraw",
              key: "000102030405060708090a0b0c0d0e0f",
              url: "https://strm.yandex.net/music-v2/crypt/track",
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const client = {
        tracks: {
          downloadInfo: async () => {
            downloadInfoCalled = true;

            return [];
          },
        },
      } as unknown as YandexMusicClient;

      const audio = await resolveAudioUrl(client, "y0_secret", "10:20");

      expect(downloadInfoCalled).toBe(false);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toContain("https://api.music.yandex.net/get-file-info");
      expect(calls[0]?.url).toContain("transports=encraw");
      expect(calls[0]?.url).toContain("trackId=10%3A20");
      expect(calls[0]?.authorization).toBe("OAuth y0_secret");
      expect(audio).toEqual({
        url: "https://strm.yandex.net/music-v2/crypt/track",
        preview: false,
        decryptionKey: "000102030405060708090a0b0c0d0e0f",
        codec: "mp3",
      });
    } finally {
      restoreFetch();
    }
  });
});
