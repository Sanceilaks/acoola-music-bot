const textHead = (bytes: Uint8Array): string =>
  new TextDecoder().decode(bytes.slice(0, 24));

const startsWith = (bytes: Uint8Array, text: string, offset = 0): boolean => {
  if (bytes.length < offset + text.length) return false;

  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false;
  }

  return true;
};

const looksLikeAudio = (bytes: Uint8Array): boolean => {
  if (bytes.length < 3) return false;

  const head = textHead(bytes);

  if (/^\s*</.test(head) || /^\s*[[{]/.test(head)) return false;
  if (startsWith(bytes, "ID3") || startsWith(bytes, "OggS") || startsWith(bytes, "fLaC")) return true;
  if (startsWith(bytes, "RIFF") || startsWith(bytes, "ftyp", 4)) return true;
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return true;

  const first = bytes[0];
  const second = bytes[1];

  return first === 0xff && second !== undefined && (second & 0xe0) === 0xe0;
};

const concat = (chunks: Uint8Array[]): Uint8Array => {
  const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;

  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }

  return out;
};

type ProbedBody = {
  stream: ReadableStream<Uint8Array>;
  cancel: () => void;
};

const PREVIEW_BYTES = 64;

const probeAudio = async (
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<ProbedBody> => {
  const reader = body.getReader();
  const buffered: Uint8Array[] = [];
  let seen = 0;

  const cancel = (): void => {
    void reader.cancel().catch(() => {});
  };

  const fail = (): never => {
    cancel();
    throw new Error("invalid-audio");
  };

  try {
    while (seen < PREVIEW_BYTES) {
      if (signal.aborted) fail();

      const { done, value } = await reader.read();

      if (done) break;
      if (!value || value.length === 0) continue;

      buffered.push(value);
      seen += value.length;

      const preview = concat(buffered);

      if (/^\s*</.test(textHead(preview)) || /^\s*[[{]/.test(textHead(preview))) fail();
      if (looksLikeAudio(preview)) break;
    }
  } catch (error) {
    cancel();
    throw error;
  }

  const preview = concat(buffered);

  if (!looksLikeAudio(preview)) fail();

  let replayed = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!replayed) {
        replayed = true;

        if (preview.length > 0) controller.enqueue(preview);
      }

      if (signal.aborted) {
        cancel();
        controller.close();

        return;
      }

      const { done, value } = await reader.read();

      if (done) {
        controller.close();

        return;
      }

      if (value && value.length > 0) controller.enqueue(value);
    },
    cancel() {
      cancel();
    },
  });

  return { stream, cancel };
};

export { looksLikeAudio, probeAudio };
export type { ProbedBody };
