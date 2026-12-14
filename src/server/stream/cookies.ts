import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const createCookieFile = async (contents: string): Promise<{ path: string; remove: () => Promise<void> } | null> => {
  if (!contents) return null;

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "acoola-ytdlp-cookies-"));
  const file = path.join(directory, "cookies.txt");
  try {
    await fs.writeFile(file, contents, { mode: 0o600 });
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }

  return { path: file, remove: () => fs.rm(directory, { recursive: true, force: true }) };
};

export { createCookieFile };
