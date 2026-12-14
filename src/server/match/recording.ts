
const VERSION_TAGS = [
  "live",
  "remix",
  "cover",
  "instrumental",
  "sped up",
  "slowed",
  "radio edit",
  "acoustic",
  "karaoke",
  "tv size",
  "nightcore",
] as const;

type Recording = {
  title: string;
  artists: string[];
  durationSeconds: number | null;
  album: string | null;
  isrc: string | null;
};

const normalize = (value: string): string =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const tokens = (value: string): string[] => {
  const normalized = normalize(value);

  return normalized ? normalized.split(" ") : [];
};

const bigrams = (value: string): string[] => {
  const chars = Array.from(normalize(value).replace(/\s/g, ""));

  return chars.slice(0, -1).map((char, index) =>
    char + chars[index + 1],
  );
};

const dice = (left: string[], right: string[]): number => {
  if (left.length === 0 || right.length === 0) return 0;

  const counts = new Map<string, number>();

  for (const token of left) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }

  let shared = 0;

  for (const token of right) {
    const count = counts.get(token) ?? 0;

    if (count > 0) {
      shared += 1;
      counts.set(token, count - 1);
    }
  }

  return (2 * shared) / (left.length + right.length);
};

const similarity = (left: string, right: string): number =>
  Math.max(
    dice(tokens(left), tokens(right)),
    dice(bigrams(left), bigrams(right)),
  );

const tagsIn = (value: string): Set<string> => {
  const text = ` ${normalize(value)} `;

  return new Set(
    VERSION_TAGS.filter((tag) =>
      text.includes(` ${normalize(tag)} `),
    ),
  );
};

const sameTags = (
  requested: Recording,
  candidate: Recording,
): boolean => {
  const left = tagsIn(requested.title);
  const right = tagsIn(candidate.title);

  if (left.size !== right.size) return false;

  return [...left].every((tag) => right.has(tag));
};

const durationScore = (
  requested: number | null,
  candidate: number | null,
): number => {
  if (requested === null || candidate === null) return 0.5;

  return Math.max(0, 1 - Math.abs(requested - candidate) / 15);
};

const scoreRecording = (
  requested: Recording,
  candidate: Recording,
): number | null => {
  if (requested.isrc && candidate.isrc) {
    if (requested.isrc !== candidate.isrc) return null;
  }

  if (!sameTags(requested, candidate)) return null;

  if (
    requested.durationSeconds !== null &&
    candidate.durationSeconds !== null &&
    Math.abs(requested.durationSeconds - candidate.durationSeconds) > 12
  ) {
    return null;
  }

  const title = similarity(requested.title, candidate.title);

  const artist = similarity(
    requested.artists.join(" "),
    candidate.artists.join(" "),
  );

  const album =
    requested.album && candidate.album
      ? similarity(requested.album, candidate.album)
      : 0.5;

  const duration = durationScore(
    requested.durationSeconds,
    candidate.durationSeconds,
  );

  const score =
    title * 0.4 +
    artist * 0.35 +
    duration * 0.2 +
    album * 0.05;

  if (
    requested.isrc &&
    candidate.isrc &&
    requested.isrc === candidate.isrc
  ) {
    return Math.max(score, 0.95);
  }

  if (title < 0.65) return null;

  return score;
};

const ACCEPT = 0.65;

const pickMatch = (
  requested: Recording,
  candidates: readonly Recording[],
): number | null => {
  let bestIndex: number | null = null;
  let bestScore = -1;

  for (const [index, candidate] of candidates.entries()) {
    const score = scoreRecording(requested, candidate);

    if (score === null || score < ACCEPT) continue;
    if (score <= bestScore) continue;

    bestIndex = index;
    bestScore = score;
  }

  return bestIndex;
};

export { normalize, pickMatch, scoreRecording };
export type { Recording };
