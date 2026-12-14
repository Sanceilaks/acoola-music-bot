import { connect, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";
import { once } from "node:events";
import type { StoredUsque } from "../config/model";

const readBytes = async (socket: Socket, count: number): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  let length = 0;
  while (length < count) {
    const chunk = socket.read() as Buffer | null;
    if (!chunk) {
      await once(socket, "readable");
      continue;
    }
    chunks.push(chunk);
    length += chunk.length;
  }
  const joined = Buffer.concat(chunks);
  if (joined.length > count) socket.unshift(joined.subarray(count));
  return joined.subarray(0, count);
};

const checkSocksWarp = async (settings: StoredUsque): Promise<string> => {
  const socket = connect({ host: "127.0.0.1", port: settings.listenPort ?? 1080 });
  socket.setTimeout(10_000, () => socket.destroy(new Error("SOCKS connection timed out")));
  try {
    await once(socket, "connect");
    const auth = !!(settings.username && settings.password);
    socket.write(Buffer.from([5, 1, auth ? 2 : 0]));
    const method = await readBytes(socket, 2);
    if (method[0] !== 5 || method[1] !== (auth ? 2 : 0)) throw new Error("SOCKS authentication method rejected");
    if (auth) {
      const username = Buffer.from(settings.username);
      const password = Buffer.from(settings.password);
      if (username.length > 255 || password.length > 255) throw new Error("SOCKS credentials too long");
      socket.write(Buffer.concat([Buffer.from([1, username.length]), username, Buffer.from([password.length]), password]));
      const reply = await readBytes(socket, 2);
      if (reply[1] !== 0) throw new Error("SOCKS authentication failed");
    }

    const host = Buffer.from("www.cloudflare.com");
    socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, host.length]), host, Buffer.from([1, 187])]));
    const reply = await readBytes(socket, 4);
    if (reply[0] !== 5 || reply[1] !== 0) throw new Error("SOCKS CONNECT failed");
    const addressLength = reply[3] === 1 ? 4 : reply[3] === 4 ? 16 : reply[3] === 3 ? (await readBytes(socket, 1))[0]! : 0;
    if (!addressLength) throw new Error("Invalid SOCKS address type");
    await readBytes(socket, addressLength + 2);

    const tls = connectTls({ socket, servername: "www.cloudflare.com", rejectUnauthorized: true });
    try {
      await once(tls, "secureConnect");
      tls.write("GET /cdn-cgi/trace HTTP/1.1\r\nHost: www.cloudflare.com\r\nConnection: close\r\n\r\n");
      let output = "";
      for await (const chunk of tls) {
        output += chunk.toString();
        if (output.length > 16_384 || /\r\nwarp=(?:on|off)\r?\n/.test(output)) break;
      }
      if (!/^HTTP\/1\.1 200\b/.test(output)) throw new Error("WARP trace failed");
      return output;
    } finally {
      tls.destroy();
    }
  } finally {
    socket.destroy();
  }
};

export { checkSocksWarp };
