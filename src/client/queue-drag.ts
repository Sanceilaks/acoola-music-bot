// Pixels per second; the animation loop keeps scrolling while the pointer rests
// near an edge, even when the browser stops emitting dragover events.
const queueScrollVelocity = (pointer: number, top: number, bottom: number): number => {
	if (pointer < top || pointer > bottom || bottom <= top)
		return 0;

	const edge = Math.min(48, (bottom - top) / 3);

	if (pointer < top + edge)
		return -240 * (1 - (pointer - top) / edge);

	if (pointer > bottom - edge)
		return 240 * (1 - (bottom - pointer) / edge);

	return 0;
};

const queueDropBeforeId = (queue: readonly { id: string }[], targetId: string, after: boolean): string | null => {
	const index = queue.findIndex((item) =>
		item.id === targetId);

	return after ? queue[index + 1]?.id ?? null : targetId;
};

export { queueDropBeforeId, queueScrollVelocity };
