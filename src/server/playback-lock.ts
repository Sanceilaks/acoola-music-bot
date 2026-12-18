const lockTails = new Map<number, Promise<void>>();

// The tail is installed before the first await, so two callers cannot both
// observe the same predecessor and run together.
const withChannelLock = async <T>(
	channelId: number,
	task: () => Promise<T> | T
): Promise<T> => {
	const previous = lockTails.get(channelId) ?? Promise.resolve();
	let release!: () => void;

	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});

	const settled = previous.catch(() =>
		undefined);

	const tail = settled.then(() =>
		gate);

	lockTails.set(channelId, tail);
	await settled;

	try {
		return await task();
	} finally {
		release();

		if (lockTails.get(channelId) === tail)
			lockTails.delete(channelId);
	}
};

const beginSkip = (counter: { skipWaiters: number }): void => {
	counter.skipWaiters += 1;
};

const claimSkips = (counter: { skipWaiters: number }): number => {
	const skips = counter.skipWaiters;

	counter.skipWaiters = 0;

	return skips;
};

// Simultaneous nexts advance that many queue slots, but always leave a track
// to start when the queue still has one.
const queuedDropsForExtraSkips = (skips: number, queueLength: number): number => {
	if (skips <= 1)
		return 0;

	return Math.min(skips - 1, Math.max(0, queueLength - 1));
};

export { beginSkip, claimSkips, queuedDropsForExtraSkips, withChannelLock };
