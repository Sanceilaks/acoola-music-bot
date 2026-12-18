let playbackSession = 0;

const currentPlaybackSession = (): number =>
	playbackSession;

const invalidatePlaybackSession = (): void => {
	playbackSession += 1;
};

export { currentPlaybackSession, invalidatePlaybackSession };
