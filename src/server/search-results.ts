import type { SearchResult } from "../contract";
import { userError } from "../i18n/text";
import type { PlayableTrack } from "./sources/types";

// Keep metadata server-side: selection never trusts client-supplied track data
// and never repeats upstream metadata requests.
const createSearchResults = () => {
	const entries = new Map<string, {
		userId: number;
		channelId: number;
		expires: number;
		track: PlayableTrack;
	}>();

	const prune = () => {
		for (const [id, entry] of entries)
			if (entry.expires <= Date.now())
				entries.delete(id);
	};

	return {
		store(userId: number, channelId: number, tracks: PlayableTrack[]): SearchResult[] {
			prune();

			for (const [id, entry] of entries)
				if (entry.userId === userId && entry.channelId === channelId)
					entries.delete(id);

			return tracks.filter((track) =>
				track.sourceId !== "local").map((track) => {
				while (entries.size >= 2000)
					entries.delete(entries.keys().next().value!);

				const id = crypto.randomUUID();

				entries.set(id, { userId, channelId, expires: Date.now() + 5 * 60_000, track });

				return { id, provider: track.sourceId as SearchResult["provider"], label: track.label, durationSeconds: track.durationSeconds };
			});
		},
		take(id: string, userId: number, channelId: number): PlayableTrack {
			prune();

			const entry = entries.get(id);

			if (!entry || entry.userId !== userId || entry.channelId !== channelId)
				throw userError("search.expired");

			entries.delete(id);

			return entry.track;
		}
	};
};

export { createSearchResults };
