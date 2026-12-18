import { useCanUseAction, usePush } from "@sharkord/plugin-sdk/client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MusicSourceId, PlayerActionResponse, PlayerStateSnapshot, ProviderAvailability, RepeatMode, TSharkord } from "../contract";
import { callAction, useCurrentVoiceChannelId } from "./store";

const EMPTY_PLAYER_STATE: PlayerStateSnapshot = {
	currentSong: null,
	currentTrackUrl: null,
	currentProvider: null,
	currentLabelKey: null,
	currentPreview: false,
	currentInvokerUserId: null,
	currentThumbnailUrl: null,
	streamActive: false,
	streamStarting: false,
	paused: false,
	pausedAtEpochMs: null,
	playbackStartedAtEpochMs: null,
	currentTrackDurationSeconds: null,
	currentSeekable: false,
	shuffle: false,
	repeat: "off",
	queue: [],
	playbackError: null
};

const getErrorMessage = (error: unknown): string =>
	error instanceof Error && error.message
		? error.message
		: JSON.stringify({ key: "error.generic" });

const formatDuration = (totalSeconds: number | null): string => {
	if (totalSeconds === null || !Number.isFinite(totalSeconds))
		return "--:--";

	const safeSeconds = Math.max(0, Math.floor(totalSeconds));
	const minutes = Math.floor(safeSeconds / 60);
	const seconds = safeSeconds % 60;

	return `${minutes}:${String(seconds).padStart(2, "0")}`;
};

const useElapsedSeconds = (player: PlayerStateSnapshot): number | null => {
	const startedAt = player.playbackStartedAtEpochMs;
	const pausedAt = player.pausedAtEpochMs;
	const isPlaying = player.streamActive && startedAt !== null;
	const frozen = player.paused && pausedAt !== null && startedAt !== null;

	const [now, setNow] = useState(() =>
		Date.now());

	useEffect(() => {
		if (!isPlaying || frozen)
			return;

		setNow(Date.now());

		const interval = window.setInterval(() =>
			setNow(Date.now()), 1000);

		return () =>
			window.clearInterval(interval);
	}, [isPlaying, frozen, startedAt]);

	if (!isPlaying || startedAt === null)
		return null;

	const elapsedMs
		= frozen && pausedAt !== null ? pausedAt - startedAt : now - startedAt;

	const elapsed = Math.max(0, Math.floor(elapsedMs / 1000));

	return player.currentTrackDurationSeconds === null
		? elapsed
		: Math.min(elapsed, player.currentTrackDurationSeconds);
};

const usePlayer = () => {
	const currentVoiceChannelId = useCurrentVoiceChannelId();

	const can = {
		play: useCanUseAction<TSharkord>("playMusic"),
		skip: useCanUseAction<TSharkord>("nextMusic"),
		stop: useCanUseAction<TSharkord>("stopMusic"),
		pause: useCanUseAction<TSharkord>("pauseMusic"),
		seek: useCanUseAction<TSharkord>("seekMusic"),
		jump: useCanUseAction<TSharkord>("jumpToQueueItem"),
		remove: useCanUseAction<TSharkord>("removeQueueItem"),
		mode: useCanUseAction<TSharkord>("setPlaybackMode"),
		move: useCanUseAction<TSharkord>("moveQueueItem")
	};

	const [player, setPlayer] = useState(EMPTY_PLAYER_STATE);
	const [error, setError] = useState("");
	const queuedBeforeRef = useRef(0);
	const queueCleared = queuedBeforeRef.current > 0 && player.queue.length === 0 && !player.playbackError;

	queuedBeforeRef.current = player.queue.length;

	const [isBusy, setIsBusy] = useState(false);
	const [isAdding, setIsAdding] = useState(false);

	const [availability, setAvailability] = useState<ProviderAvailability>({
		youtube: true,
		spotify: false,
		soundcloud: true,
		yandex: true
	});

	const [source, setSource] = useState<MusicSourceId>("yandex");
	const playerUpdatesRef = useRef(0);

	usePush<TSharkord>(({ channelId, player: pushedPlayer }) => {
		if (channelId !== currentVoiceChannelId || !pushedPlayer)
			return;

		playerUpdatesRef.current += 1;
		setPlayer(pushedPlayer);
	});

	useEffect(() => {
		if (player.streamActive || queueCleared)
			setError("");
	}, [player.streamActive, player.playbackStartedAtEpochMs, queueCleared]);

	useEffect(() => {
		setError("");

		if (!currentVoiceChannelId) {
			playerUpdatesRef.current += 1;
			setPlayer(EMPTY_PLAYER_STATE);

			return;
		}

		let cancelled = false;

		callAction("getProviderAvailability")
			.then((next) => {
				if (cancelled)
					return;

				setAvailability(next);
				setSource((current) => {
					if (next[current])
						return current;

					if (next.yandex)
						return "yandex";

					if (next.youtube)
						return "youtube";

					if (next.spotify)
						return "spotify";

					if (next.soundcloud)
						return "soundcloud";

					return current;
				});
			})
			.catch(() => {});

		const updatesAtRequest = playerUpdatesRef.current;

		callAction("getPlayerState", { channelId: currentVoiceChannelId })
			.then((state) => {
				if (!cancelled && playerUpdatesRef.current === updatesAtRequest)
					setPlayer(state);
			})
			.catch(() => {});

		return () => {
			cancelled = true;
		};
	}, [currentVoiceChannelId]);

	const run = useCallback(
		async (
			call: () => Promise<PlayerActionResponse>,
			adding = false
		) => {
			setIsBusy(true);

			if (adding)
				setIsAdding(true);

			try {
				const response = await call();

				playerUpdatesRef.current += 1;
				setPlayer(response.player);
				setError("");
			} catch (err) {
				setError(getErrorMessage(err));
			} finally {
				setIsBusy(false);

				if (adding)
					setIsAdding(false);
			}
		},
		[]
	);

	const shownError
		= player.streamActive || queueCleared
			? ""
			: error || (player.playbackError ? JSON.stringify(player.playbackError) : "");

	const elapsedSeconds = useElapsedSeconds(player);
	const duration = player.currentTrackDurationSeconds;

	const progressPercent
		= elapsedSeconds !== null && duration !== null && duration > 0
			? Math.min(100, (elapsedSeconds / duration) * 100)
			: 0;

	return {
		can,
		elapsedSeconds,
		error: shownError,
		isBusy,
		isAdding,
		isDisconnected: !currentVoiceChannelId,
		availability,
		play: (query: string) =>
			run(() =>
				callAction("playMusic", { query, source }), true),
		setSource,
		source,
		player,
		progressPercent,
		setPlaybackMode: (mode: { shuffle?: boolean; repeat?: RepeatMode }) =>
			run(() =>
				callAction("setPlaybackMode", mode)),
		move: (id: string, beforeId: string | null) =>
			run(() =>
				callAction("moveQueueItem", { id, beforeId })),
		remove: (position: number) =>
			run(() =>
				callAction("removeQueueItem", { position })),
		jumpTo: (position: number) =>
			run(() =>
				callAction("jumpToQueueItem", { position })),
		skip: () =>
			run(() =>
				callAction("nextMusic")),
		pause: () =>
			run(() =>
				callAction("pauseMusic")),
		stop: () =>
			run(() =>
				callAction("stopMusic")),
		seek: (seconds: number) =>
			run(() =>
				callAction("seekMusic", { seconds }))
	};
};

export { formatDuration, usePlayer };
