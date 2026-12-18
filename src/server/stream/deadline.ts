const isDeadline = (signal: AbortSignal): boolean => {
	const { reason } = signal;

	return typeof reason === "object" && reason !== null && "name" in reason && reason.name === "TimeoutError";
};

export { isDeadline };
