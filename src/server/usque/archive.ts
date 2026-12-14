import { inflateRawSync } from "node:zlib";

const MAX_BINARY_BYTES = 40 * 1024 * 1024;

const extractUsqueBinary = (archive: Buffer, name: "usque" | "usque.exe"): Buffer => {
  const first = Math.max(0, archive.length - 65557);
  let end = -1;
  for (let offset = archive.length - 22; offset >= first; offset--) {
    if (archive.readUInt32LE(offset) === 0x06054b50) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw new Error("Usque release is not a ZIP archive");

  const count = archive.readUInt16LE(end + 10);
  let cursor = archive.readUInt32LE(end + 16);
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > archive.length || archive.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Invalid Usque ZIP directory");
    }
    const flags = archive.readUInt16LE(cursor + 8);
    const method = archive.readUInt16LE(cursor + 10);
    const compressed = archive.readUInt32LE(cursor + 20);
    const uncompressed = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const local = archive.readUInt32LE(cursor + 42);
    const filename = archive.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    cursor += 46 + nameLength + extraLength + commentLength;
    if (filename !== name) continue;
    if (flags & 1 || (method !== 0 && method !== 8) || uncompressed > MAX_BINARY_BYTES ||
      local + 30 > archive.length || archive.readUInt32LE(local) !== 0x04034b50) {
      throw new Error("Unsupported Usque ZIP entry");
    }
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    if (start + compressed > archive.length) throw new Error("Truncated Usque ZIP entry");
    const payload = archive.subarray(start, start + compressed);
    const binary = method === 0 ? Buffer.from(payload) : inflateRawSync(payload, { maxOutputLength: MAX_BINARY_BYTES });
    if (binary.length !== uncompressed || binary.length === 0) throw new Error("Invalid Usque binary size");
    return binary;
  }

  throw new Error("Usque binary missing from release archive");
};

export { extractUsqueBinary };
