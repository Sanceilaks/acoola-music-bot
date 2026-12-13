const VERSION_TAGS = [
  "live",
  "remix",
  "cover",
  "instrumental",
  "sped up",
  "sped-up",
  "slowed",
  "radio",
  "acoustic",
  "karaoke",
] as const;

type Recording = {
  title: string;
  artists: string[];
  durationSeconds: number | null;
  album: string | null;
  isrc: string | null;
};

type Ranked = Recording & {
  score: number;
  index: number;
};

const normalize = (value: string): string =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

const tokens = (value: string): string[] => {
  const normalized = normalize(value);

  return normalized ? normalized.split(" ") : [];
};

const dice = (left: string[], right: string[]): number => {
  if (left.length === 0 && right.length === 0) return 1;
  if (left.length === 0 || right.length === 0) return 0;

  const counts = new Map<string, number>();

  for (const token of left) counts.set(token, (counts.get(token) ?? 0) + 1);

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

const tagsIn = (value: string): Set<string> => {
  const text = normalize(value);
  const found = new Set<string>();

  for (const tag of VERSION_TAGS) {
    if (text.includes(normalize(tag))) found.add(normalize(tag).replace(/-/g, " "));
  }

  return found;
};

const sameTags = (requested: Recording, candidate: Recording): boolean => {
  const left = tagsIn(`${requested.title} ${requested.album ?? ""}`);
  const right = tagsIn(`${candidate.title} ${candidate.album ?? ""}`);

  if (left.size !== right.size) return false;

  for (const tag of left) {
    if (!right.has(tag)) return false;
  }

  return true;
};

const durationScore = (requested: number | null, candidate: number | null): number => {
  if (requested === null || candidate === null) return 0.5;

  const delta = Math.abs(requested - candidate);

  return Math.max(0, 1 - delta / 15);
};

const scoreRecording = (requested: Recording, candidate: Recording): number | null => {
  if (requested.isrc && candidate.isrc && requested.isrc !== candidate.isrc) return null;
  if (!sameTags(requested, candidate)) return null;

  const title = dice(tokens(requested.title), tokens(candidate.title));
  const artist = dice(tokens(requested.artists.join(" ")), tokens(candidate.artists.join(" ")));
  const album =
    requested.album && candidate.album
      ? dice(tokens(requested.album), tokens(candidate.album))
      : 0.5;
  const duration = durationScore(requested.durationSeconds, candidate.durationSeconds);
  let score = title * 0.4 + artist * 0.35 + duration * 0.2 + album * 0.05;

  if (requested.isrc && candidate.isrc && requested.isrc === candidate.isrc) {
    score = Math.max(score, 0.95);
  }

  return score;
};

const ACCEPT = 0.72;
const GAP = 0.04;

const pickMatch = (requested: Recording, candidates: readonly Recording[]): number | null => {
  const ranked: Ranked[] = candidates.flatMap((candidate, index) => {
    const score = scoreRecording(requested, candidate);

    if (score === null) return [];

    return [{ ...candidate, score, index }];
  });

  ranked.sort((left, right) => right.score - left.score || left.index - right.index);

  const best = ranked[0];

  if (!best || best.score < ACCEPT) return null;

  const second = ranked[1];

  if (second && best.score - second.score < GAP && second.score >= ACCEPT) return null;

  return best.index;
};

export { normalize, pickMatch, scoreRecording };
export type { Recording };
