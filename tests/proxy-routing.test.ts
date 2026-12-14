import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SpotifyApi } from "@spotify/web-api-ts-sdk";
import { Innertube, UniversalCache } from "youtubei.js";
import { YandexMusicClient } from "ya-music-api-ts-lib";
import { createFetch, proxyKey } from "../src/server/net/fetch";
import type { EffectiveProxy } from "../src/server/config/model";
import { ProxiedClientCredentials } from "../src/server/sources/spotify-auth";
import { openYdls } from "../src/server/stream/ydls";
import { childEnv, openYtDlp, ytDlpArgs } from "../src/server/stream/ytdlp";

const repo = path.resolve(import.meta.dir, "..");

const httpProxy = (
  endpoint: string,
): EffectiveProxy => ({
  kind: "proxy",
  id: endpoint,
  name: "P",
  endpoint,
  protocol: "http",
});

const forwardProxy = () => {
  let hits = 0;
  const proxy = Bun.serve({
    port: 0,
    async fetch(request) {
      hits += 1;
      const response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
        proxy: false,
      } as RequestInit);

      return new Response(await response.arrayBuffer(), { status: response.status });
    },
  });

  return {
    url: `http://127.0.0.1:${proxy.port}`,
    hits: () => hits,
    stop: () => proxy.stop(true),
  };
};

describe("fetch proxy routing", () => {
  test("an HTTP proxy is used, and direct ignores the environment proxy", async () => {
    let served = 0;
    const target = Bun.serve({
      port: 0,
      fetch(request) {
        served += 1;

        return new Response(request.method === "POST" ? "posted" : "target");
      },
    });
    const proxy = forwardProxy();
    const targetUrl = `http://127.0.0.1:${target.port}/song`;

    try {
      const via = await createFetch(httpProxy(proxy.url))(new Request(targetUrl, { method: "POST", body: "hello" }));

      expect(await via.text()).toBe("posted");
      expect(proxy.hits()).toBe(1);
      expect(served).toBe(1);

      const child = spawn(
        "bun",
        [
          "-e",
          'import { createFetch } from "./src/server/net/fetch.ts"; const response = await createFetch({ kind: "direct" })(process.argv[1]); if ((await response.text()) !== "target") process.exit(2);',
          targetUrl,
        ],
        {
          cwd: repo,
          env: {
            ...process.env,
            http_proxy: proxy.url,
            HTTP_PROXY: proxy.url,
            https_proxy: proxy.url,
            HTTPS_PROXY: proxy.url,
            all_proxy: proxy.url,
            ALL_PROXY: proxy.url,
          },
          stdio: "ignore",
        },
      );

      expect(await new Promise((resolve) => child.once("exit", resolve))).toBe(0);
      expect(proxy.hits()).toBe(1);
      expect(served).toBe(2);
    } finally {
      target.stop(true);
      proxy.stop();
    }
  });

  test("different proxies stay isolated, and a dead proxy does not connect directly", async () => {
    const left = forwardProxy();
    const right = forwardProxy();
    const target = Bun.serve({
      port: 0,
      fetch() {
        return new Response("ok");
      },
    });
    let directHits = 0;
    const guarded = Bun.serve({
      port: 0,
      fetch() {
        directHits += 1;

        return new Response("direct");
      },
    });

    try {
      const url = `http://127.0.0.1:${target.port}/a`;

      expect(await (await createFetch(httpProxy(left.url))(url)).text()).toBe("ok");
      expect(await (await createFetch(httpProxy(right.url))(url)).text()).toBe("ok");
      expect(left.hits()).toBe(1);
      expect(right.hits()).toBe(1);

      await expect(
        createFetch(httpProxy("http://127.0.0.1:1"))(`http://127.0.0.1:${guarded.port}/b`),
      ).rejects.toThrow();
      expect(directHits).toBe(0);
    } finally {
      target.stop(true);
      guarded.stop(true);
      left.stop();
      right.stop();
    }
  });

  test("a SOCKS endpoint is rejected before any connection", async () => {
    let hits = 0;
    const decoy = net.createServer(() => {
      hits += 1;
    });

    await new Promise<void>((resolve) => decoy.listen(0, "127.0.0.1", () => resolve()));
    const address = decoy.address();
    const port = typeof address === "object" && address ? address.port : 0;

    try {
      await expect(
        createFetch({
          kind: "proxy",
          id: "s",
          name: "S",
          endpoint: `socks5://127.0.0.1:${port}`,
          protocol: "socks5",
        })("http://127.0.0.1:9/"),
      ).rejects.toThrow(/admin\.proxyTransport/);
      expect(hits).toBe(0);
      expect(proxyKey({ kind: "direct" })).toBe("direct");
    } finally {
      decoy.close();
    }
  });

  test("authenticated HTTPS CONNECT reaches the target and a different password does not", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "acoola-proxy-"));
    const openssl = spawn(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-keyout",
        path.join(dir, "key.pem"),
        "-out",
        path.join(dir, "cert.pem"),
        "-days",
        "1",
        "-nodes",
        "-subj",
        "/CN=127.0.0.1",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
      ],
      { stdio: "ignore" },
    );

    expect(await new Promise((resolve) => openssl.once("exit", resolve))).toBe(0);

    const stats = { authed: 0, rejected: 0, connects: [] as string[] };
    const targetHits = { count: 0 };
    const cert = fs.readFileSync(path.join(dir, "cert.pem"));
    const key = fs.readFileSync(path.join(dir, "key.pem"));
    const target = tls.createServer({ key, cert }, (socket) => {
      const chunks: Buffer[] = [];

      socket.on("data", (chunk) => {
        chunks.push(Buffer.from(chunk));

        if (!Buffer.concat(chunks).includes("\r\n\r\n")) return;

        targetHits.count += 1;
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\ntarget");
      });
    });
    const proxy = tls.createServer({ key, cert }, (socket) => {
      const chunks: Buffer[] = [];

      const onData = (chunk: Buffer | string) => {
        chunks.push(Buffer.from(chunk));
        const buf = Buffer.concat(chunks);
        const headerEnd = buf.indexOf("\r\n\r\n");

        if (headerEnd < 0) return;

        socket.off("data", onData);

        const head = buf.subarray(0, headerEnd).toString("latin1");
        const auth = /proxy-authorization:\s*basic\s+(\S+)/i.exec(head);
        const decoded = auth?.[1] ? Buffer.from(auth[1], "base64").toString() : "";

        if (decoded !== "user:s3cret") {
          stats.rejected += 1;
          socket.end("HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");

          return;
        }

        stats.authed += 1;

        const connect = /^CONNECT\s+(\S+)/im.exec(head);

        if (!connect?.[1]) {
          socket.end("HTTP/1.1 400\r\nContent-Length: 0\r\n\r\n");

          return;
        }

        stats.connects.push(connect[1].split(":")[0] ?? connect[1]);

        const [host, portText] = connect[1].split(":");
        const upstream = net.connect(Number(portText), host, () => {
          socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          const rest = buf.subarray(headerEnd + 4);

          if (rest.length > 0) upstream.write(rest);

          socket.pipe(upstream);
          upstream.pipe(socket);
        });

        upstream.on("error", () => socket.destroy());
      };

      socket.on("data", onData);
      socket.on("error", () => {});
    });

    const listen = (server: net.Server) =>
      new Promise<number>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();

          resolve(typeof address === "object" && address ? address.port : 0);
        });
      });

    const targetPort = await listen(target);
    const proxyPort = await listen(proxy);
    const targetUrl = `https://127.0.0.1:${targetPort}/song`;

    try {
      await expect(
        createFetch({
          kind: "proxy",
          id: "tls",
          name: "TLS",
          endpoint: `https://user:s3cret@127.0.0.1:${proxyPort}`,
          protocol: "https",
        })(targetUrl),
      ).rejects.toThrow();
      expect(targetHits.count).toBe(0);

      const script = [
        'import { createFetch } from "./src/server/net/fetch.ts";',
        'const good = createFetch({ kind: "proxy", id: "g", name: "g", endpoint: process.env.GOOD_PROXY, protocol: "https" });',
        'const bad = createFetch({ kind: "proxy", id: "b", name: "b", endpoint: process.env.BAD_PROXY, protocol: "https" });',
        'const response = await good(process.argv[1]);',
        'if ((await response.text()) !== "target") process.exit(2);',
        "try {",
        "  const failed = await bad(process.argv[1]);",
        "  process.exit(failed.ok ? 3 : 0);",
        "} catch { process.exit(0); }",
      ].join(" ");
      const child = spawn("bun", ["-e", script, targetUrl], {
        cwd: repo,
        env: {
          ...process.env,
          NODE_EXTRA_CA_CERTS: path.join(dir, "cert.pem"),
          GOOD_PROXY: `https://user:s3cret@127.0.0.1:${proxyPort}`,
          BAD_PROXY: `https://user:wrong@127.0.0.1:${proxyPort}`,
        },
        stdio: "ignore",
      });

      expect(await new Promise((resolve) => child.once("exit", resolve))).toBe(0);
      expect(stats.authed).toBe(1);
      expect(stats.rejected).toBe(1);
      expect(targetHits.count).toBe(1);
      expect(stats.connects).toContain("127.0.0.1");
    } finally {
      proxy.close();
      target.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 20000);

  test("provider clients send the destination hostname through CONNECT", async () => {
    const hosts: string[] = [];
    const proxy = net.createServer((socket) => {
      const chunks: Buffer[] = [];

      socket.on("data", (chunk) => {
        chunks.push(Buffer.from(chunk));
        const head = Buffer.concat(chunks).toString("latin1");

        if (!head.includes("\r\n\r\n")) return;

        const connect = /^CONNECT\s+(\S+)/im.exec(head);

        if (connect?.[1]) hosts.push(connect[1].split(":")[0] ?? connect[1]);

        socket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      });
    });
    const port = await new Promise<number>((resolve) => {
      proxy.listen(0, "127.0.0.1", () => {
        const address = proxy.address();

        resolve(typeof address === "object" && address ? address.port : 0);
      });
    });
    const fetchImpl = createFetch(httpProxy(`http://127.0.0.1:${port}`));

    try {
      const spotify = new SpotifyApi(new ProxiedClientCredentials("id", "secret", fetchImpl), {
        fetch: fetchImpl,
      });
      const youtube = await Innertube.create({
        fetch: fetchImpl as typeof fetch,
        generate_session_locally: true,
        retrieve_player: false,
        enable_session_cache: false,
        cache: new UniversalCache(false),
      });
      const yandex = new YandexMusicClient({ oauthToken: "token", fetch: fetchImpl });

      await expect(spotify.authenticate()).rejects.toThrow();
      await youtube.getBasicInfo("dQw4w9WgXcQ").catch(() => {});
      await yandex.search.search("song").catch(() => {});

      expect(hosts).toContain("accounts.spotify.com");
      expect(hosts.some((host) => host.includes("youtube"))).toBe(true);
      expect(hosts).toContain("api.music.yandex.net");
      expect(hosts.every((host) => !/^\d+\.\d+\.\d+\.\d+$/.test(host))).toBe(true);
    } finally {
      proxy.close();
    }
  }, 20000);

  test("YDLS audio is fetched through the proxy and abort cancels it", async () => {
    const proxy = forwardProxy();
    const ydls = Bun.serve({
      port: 0,
      fetch() {
        const body = new Uint8Array(128);

        body.set(new TextEncoder().encode("ID3"));

        return new Response(body);
      },
    });
    const stalled = Bun.serve({
      port: 0,
      fetch() {
        return new Response(new ReadableStream({ start() {} }));
      },
    });

    try {
      const opened = await openYdls(
        `http://127.0.0.1:${ydls.port}/ydls`,
        [],
        "https://www.youtube.com/watch?v=abc",
        httpProxy(proxy.url),
        AbortSignal.timeout(5000),
      );

      expect(proxy.hits()).toBe(1);
      await opened.cancel();

      const controller = new AbortController();
      const pending = openYdls(
        `http://127.0.0.1:${stalled.port}/ydls`,
        [],
        "https://www.youtube.com/watch?v=abc",
        { kind: "direct" },
        controller.signal,
      );

      controller.abort();
      await expect(pending).rejects.toThrow(/stream\.cancelled/);
    } finally {
      ydls.stop(true);
      stalled.stop(true);
      proxy.stop();
    }
  });
});

const startSocks = () => {
  let relays = 0;
  const server = net.createServer((socket) => {
    const chunks: Buffer[] = [];
    let stage = 0;

    socket.on("data", (chunk) => {
      chunks.push(Buffer.from(chunk));

      let buf = Buffer.concat(chunks);

      if (stage === 0) {
        if (buf.length < 2) return;

        const greeting = 2 + (buf[1] ?? 0);

        if (buf.length < greeting) return;

        socket.write(Buffer.from([0x05, 0x00]));
        const rest = buf.subarray(greeting);

        chunks.length = 0;
        if (rest.length > 0) chunks.push(Buffer.from(rest));
        stage = 1;
        if (rest.length === 0) return;
        buf = Buffer.from(rest);
      }

      if (buf.length < 4) return;

      const atyp = buf[3];
      let host = "";
      let offset = 4;

      if (atyp === 0x01 && buf.length >= 10) {
        host = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
        offset = 8;
      } else if (atyp === 0x03 && buf.length >= 5 + (buf[4] ?? 0) + 2) {
        const length = buf[4] ?? 0;

        host = buf.subarray(5, 5 + length).toString();
        offset = 5 + length;
      } else {
        return;
      }

      const port = buf.readUInt16BE(offset);

      relays += 1;

      const upstream = net.connect(port, host, () => {
        socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        const rest = buf.subarray(offset + 2);

        if (rest.length > 0) upstream.write(rest);

        socket.pipe(upstream);
        upstream.pipe(socket);
      });

      upstream.on("error", () => socket.destroy());
      socket.removeAllListeners("data");
    });
  });

  return new Promise<{ port: number; relays: () => number; close: () => void }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      resolve({
        port: typeof address === "object" && address ? address.port : 0,
        relays: () => relays,
        close: () => server.close(),
      });
    });
  });
};

describe("yt-dlp proxy arguments", () => {
  test("direct clears inherited proxy variables and names the proxy on argv", () => {
    const previous = process.env.HTTP_PROXY;

    process.env.HTTP_PROXY = "http://user:secret@127.0.0.1:9";

    try {
      expect(childEnv().HTTP_PROXY).toBeUndefined();
      expect(childEnv().http_proxy).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env.HTTP_PROXY;
      else process.env.HTTP_PROXY = previous;
    }

    const args = ytDlpArgs("https://example.test/a", {
      kind: "proxy",
      id: "s",
      name: "S",
      endpoint: "socks5://127.0.0.1:1080",
      protocol: "socks5",
    });

    expect(args).toContain("--proxy");
    expect(args[args.indexOf("--proxy") + 1]).toBe("socks5://127.0.0.1:1080");
    expect(ytDlpArgs("https://example.test/a", { kind: "direct" })[ytDlpArgs("https://example.test/a", { kind: "direct" }).indexOf("--proxy") + 1]).toBe("");
  });

  test("local yt-dlp downloads through SOCKS and not around it", async () => {
    const socks = await startSocks();
    let served = 0;
    const target = Bun.serve({
      port: 0,
      fetch() {
        served += 1;
        const body = new Uint8Array(128);

        body.set(new TextEncoder().encode("ID3"));

        return new Response(body, { headers: { "content-type": "audio/mpeg" } });
      },
    });
    const previous = process.env.HTTP_PROXY;

    process.env.HTTP_PROXY = "http://127.0.0.1:1";

    try {
      const opened = await openYtDlp(
        `http://127.0.0.1:${target.port}/song.mp3`,
        {
          kind: "proxy",
          id: "s",
          name: "S",
          endpoint: `socks5://127.0.0.1:${socks.port}`,
          protocol: "socks5",
        },
        AbortSignal.timeout(15000),
      );

      expect(socks.relays()).toBeGreaterThan(0);
      expect(served).toBeGreaterThan(0);
      await opened.cancel();

      served = 0;
      const direct = await openYtDlp(
        `http://127.0.0.1:${target.port}/song.mp3`,
        { kind: "direct" },
        AbortSignal.timeout(15000),
      );

      expect(served).toBeGreaterThan(0);
      await direct.cancel();
    } finally {
      if (previous === undefined) delete process.env.HTTP_PROXY;
      else process.env.HTTP_PROXY = previous;

      target.stop(true);
      socks.close();
    }
  }, 20000);
});

