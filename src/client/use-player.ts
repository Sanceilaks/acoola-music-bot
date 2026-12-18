import { useCanUseAction, usePush } from "@sharkord/plugin-sdk/client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MusicSourceId, PlayerActionResponse, PlayerStateSnapshot, ProviderAvailability, RepeatMode, SearchResult, TSharkord } from "../contract";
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
	const [isSearching, setIsSearching] = useState(false);
	const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
	const [searchError, setSearchError] = useState("");
	const [searchPreviewsEnabled, setSearchPreviewsEnabled] = useState(true);
	const searchRequestRef = useRef(0);

	const [availability, setAvailability] = useState<ProviderAvailability>({
		youtube: true,
		spotify: false,
		soundcloud: true,
		yandex: true
	});

	const [source, setSource] = useState<MusicSourceId>("yandex");
	const playerUpdatesRef = useRef(0);
	const snapshotRequestRef = useRef(0);
	const activeChannelRef = useRef<number | null>(currentVoiceChannelId ?? null);

	useLayoutEffect(() => {
		activeChannelRef.current = currentVoiceChannelId ?? null;
		playerUpdatesRef.current += 1;
		searchRequestRef.current += 1;
		setSearchResults([]);
		setSearchError("");

		return () => {
			activeChannelRef.current = null;
			playerUpdatesRef.current += 1;
		};
	}, [currentVoiceChannelId]);

	const refreshPlayer = useCallback(async () => {
		const channelId = activeChannelRef.current;

		if (!channelId)
			return;

		const updatesAtRequest = playerUpdatesRef.current;
		const request = ++snapshotRequestRef.current;

		try {
			const state = await callAction("getPlayerState", { channelId });

			if (channelId === activeChannelRef.current && request === snapshotRequestRef.current && playerUpdatesRef.current === updatesAtRequest) {
				playerUpdatesRef.current += 1;
				setPlayer(state);
			}
		} catch {
			// A later push or focus event can refresh after a disconnected request.
		}
	}, []);

	usePush<TSharkord>(({ channelId, player: pushedPlayer }) => {
		if (channelId !== activeChannelRef.current)
			return;

		playerUpdatesRef.current += 1;

		if (pushedPlayer)
			setPlayer(pushedPlayer);
		else
			void refreshPlayer();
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

		const refresh = () => {
			void refreshPlayer();
			void callAction("getSearchSettings").then(({ enabled }) => {
				if (!cancelled) {
					setSearchPreviewsEnabled(enabled);

					if (!enabled)
						setSearchResults([]);
				}
			}).catch(() => {});
		};

		refresh();
		window.addEventListener("focus", refresh);
		window.addEventListener("online", refresh);

		return () => {
			cancelled = true;
			window.removeEventListener("focus", refresh);
			window.removeEventListener("online", refresh);
		};
	}, [currentVoiceChannelId, refreshPlayer]);

	const run = useCallback(
		async (
			call: () => Promise<PlayerActionResponse>,
			adding = false,
			searchAction = false
		) => {
			const channelAtRequest = activeChannelRef.current;
			const updatesAtRequest = playerUpdatesRef.current;

			setIsBusy(true);

			if (adding)
				setIsAdding(true);

			try {
				const response = await call();

				if (activeChannelRef.current === channelAtRequest) {
					if (playerUpdatesRef.current === updatesAtRequest) {
						playerUpdatesRef.current += 1;
						setPlayer(response.player);
					} else
						void refreshPlayer();

					setError("");
				}
			} catch (err) {
				if (activeChannelRef.current === channelAtRequest) {
					setError(getErrorMessage(err));

					if (searchAction)
						setSearchError(getErrorMessage(err));
				}
			} finally {
				setIsBusy(false);

				if (adding)
					setIsAdding(false);
			}
		},
		[refreshPlayer]
	);

	const clearSearch = () => {
		searchRequestRef.current += 1;
		setSearchResults([]);
		setSearchError("");
	};

	const search = async (query: string) => {
		const request = ++searchRequestRef.current;
		const channelId = activeChannelRef.current;

		setSearchResults([]);
		setIsBusy(true);
		setIsAdding(true);
		setIsSearching(true);
		setError("");
		setSearchError("");

		try {
			const response = await callAction("searchMusic", { query });

			if (request !== searchRequestRef.current || channelId !== activeChannelRef.current)
				return false;

			setSearchPreviewsEnabled(response.enabled);
			setIsSearching(false);

			if (response.enabled)
				setSearchResults(response.results);
			else
				await run(() =>
					callAction("playMusic", { query, source }), true, true);

			return !response.enabled;
		} catch (err) {
			if (request === searchRequestRef.current && channelId === activeChannelRef.current)
				setSearchError(getErrorMessage(err));
		} finally {
			setIsBusy(false);
			setIsAdding(false);
			setIsSearching(false);
		}

		return false;
	};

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
		error: searchError || shownError,
		isBusy,
		isAdding,
		isSearching,
		isDisconnected: !currentVoiceChannelId,
		availability,
		search,
		searchResults,
		searchPreviewsEnabled,
		clearSearch,
		playSearchResult: (id: string) => {
			clearSearch();

			return run(() =>
				callAction("playSearchResult", { id }), true, true);
		},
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
