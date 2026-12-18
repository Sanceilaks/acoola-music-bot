const createSearchRequests = () => {
	const active = new Map<string, AbortController>();
	const cancelled = new Map<string, number>();

	return {
		async run<T>(userId: number, requestId: string, search: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
			const key = `${userId}:${requestId}`;
			const now = Date.now();

			for (const [id, expires] of cancelled)
				if (expires <= now)
					cancelled.delete(id);

			if (cancelled.delete(key) || active.has(key))
				return;

			const controller = new AbortController();

			active.set(key, controller);

			try {
				const result = await search(controller.signal);

				return controller.signal.aborted ? undefined : result;
			} catch (error) {
				if (!controller.signal.aborted)
					throw error;
			} finally {
				active.delete(key);
			}
		},
		cancel(userId: number, requestId: string): void {
			const key = `${userId}:${requestId}`;
			const controller = active.get(key);

			if (controller) {
				controller.abort();

				return;
			}

			// Cancellation and search actions can be dispatched out of order.
			if (cancelled.size >= 1000)
				cancelled.delete(cancelled.keys().next().value!);

			cancelled.set(key, Date.now() + 30_000);
		}
	};
};

export { createSearchRequests };
