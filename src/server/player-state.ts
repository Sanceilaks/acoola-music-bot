import type {
	AppData,
	PlainTransport,
	Producer,
	Router,
	TExternalStreamHandle
} from "@sharkord/plugin-sdk";
import type { PlayerQueueEntry, PlayerStateSnapshot, UserText } from "../contract";
import type { TSpawnedStreamProcess } from "./ffmpeg";
import type { ProxyFetch } from "./net/fetch";
import type { AudioBody, AudioStreamInput, PlayableTrack, ResolvedAudio } from "./sources/types";
import { artworkUrlForTrack } from "./artwork";
import { getConfig } from "./config/runtime";

type QueueItem = PlayableTrack & {
	invokerUserId: number;
	localFilePath?: string;
	labelKey?: string;
	preview?: boolean;
};

type ChannelStreamState = {
	ffmpegProcess: TSpawnedStreamProcess | null;
	audioProducer: Producer | null;
	audioTransport: PlainTransport<AppData> | null;
	router: Router<AppData> | null;
	streamHandle: TExternalStreamHandle | null;
	externalStreams: TExternalStreamHandle[];
	routerCloseHandler: ((...args: unknown[]) => void) | null;
	producerCloseHandler: ((...args: unknown[]) => void) | null;
	currentTrack: QueueItem | null;
	streamActive: boolean;
	streamStarting: boolean;
	paused: boolean;
	pausedAtEpochMs: number | null;
	cleaning: boolean;
	skipWaiters: number;
	playbackStartedAtEpochMs: number | null;
	queue: QueueItem[];
	endAction: "none" | "next" | "stop";
	fastFails: number;
	playbackError: UserText | null;
	ffmpegEpoch: number;
	preparedAudio: PreparedAudio | null;
	audioSsrc: number | null;
	rtpHost: string | null;
	audioLocalPort: number | null;
};

type PreparedAudio = {
	url: string;
	decryptionKey: string | null;
	codec: string | null;
	remove: (() => Promise<void>) | null;
	body: AudioBody | null;
	streamInput: AudioStreamInput | null;
	fetchImpl: ProxyFetch | null;
	reopen: ResolvedAudio["reopen"];
};

const channelStreams = new Map<number, ChannelStreamState>();

const createInitialState = (): ChannelStreamState =>
	({
		ffmpegProcess: null,
		audioProducer: null,
		audioTransport: null,
		router: null,
		streamHandle: null,
		externalStreams: [],
		routerCloseHandler: null,
		producerCloseHandler: null,
		currentTrack: null,
		streamActive: false,
		streamStarting: false,
		paused: false,
		pausedAtEpochMs: null,
		cleaning: false,
		skipWaiters: 0,
		playbackStartedAtEpochMs: null,
		queue: [],
		endAction: "none",
		fastFails: 0,
		playbackError: null,
		ffmpegEpoch: 0,
		preparedAudio: null,
		audioSsrc: null,
		rtpHost: null,
		audioLocalPort: null
	});

const getState = (channelId: number): ChannelStreamState => {
	let state = channelStreams.get(channelId);

	if (!state) {
		state = createInitialState();
		channelStreams.set(channelId, state);
	}

	return state;
};

const getExistingState = (channelId: number): ChannelStreamState | undefined =>
	channelStreams.get(channelId);

const enqueueTrack = (
	channelId: number,
	track: PlayableTrack,
	invokerUserId: number
): number => {
	const state = getState(channelId);

	state.queue.push({ ...track, invokerUserId });

	return state.queue.length;
};

const takeNextFromQueue = (channelId: number): QueueItem | null => {
	const state = getState(channelId);

	return state.queue.shift() ?? null;
};

const removeQueueItem = (
	channelId: number,
	position: number
): QueueItem | null => {
	const state = getState(channelId);
	const queueIndex = position - 1;

	if (
		!Number.isInteger(position)
		|| queueIndex < 0
		|| queueIndex >= state.queue.length
	)
		return null;

	const [removedItem] = state.queue.splice(queueIndex, 1);

	return removedItem ?? null;
};

const takeExternalStreams = (
	state: ChannelStreamState
): TExternalStreamHandle[] => {
	const handles = state.externalStreams.splice(0, state.externalStreams.length);

	if (state.streamHandle && !handles.includes(state.streamHandle))
		handles.push(state.streamHandle);

	state.streamHandle = null;

	return handles;
};

const trackPageUrl = (track: QueueItem | null): string | null => {
	if (!track || track.sourceId === "local")
		return null;

	const url = track.canonicalUrl ?? (track.sourceId === "yandex"
		? `https://music.yandex.ru/track/${encodeURIComponent(track.trackId.split(":")[0]!)}`
		: null);

	if (!url)
		return null;

	try {
		const parsed = new URL(url);

		return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
	} catch {
		return null;
	}
};

const buildQueueEntries = (state: ChannelStreamState): PlayerQueueEntry[] =>
	state.queue.map((item, index) =>
		({
			position: index + 1,
			label: item.label,
			url: trackPageUrl(item),
			provider: item.sourceId,
			invokerUserId: item.invokerUserId
		}));

const emptyPlayerStateSnapshot = (): PlayerStateSnapshot =>
	({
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
		queue: [],
		playbackError: null
	});

const getPlayerStateSnapshot = (
	channelId?: number | null
): PlayerStateSnapshot => {
	const state = channelId ? getExistingState(channelId) : undefined;

	if (!state)
		return emptyPlayerStateSnapshot();

	return {
		currentSong: state.currentTrack?.label ?? null,
		currentTrackUrl: trackPageUrl(state.currentTrack),
		currentProvider: state.currentTrack?.sourceId ?? null,
		currentLabelKey: state.currentTrack?.labelKey ?? null,
		currentPreview: state.currentTrack?.preview === true,
		currentInvokerUserId: state.currentTrack?.invokerUserId ?? null,
		currentThumbnailUrl: state.currentTrack
			? artworkUrlForTrack(getConfig(), state.currentTrack.sourceId, state.currentTrack.coverUrl)
			: null,
		streamActive: state.streamActive,
		streamStarting: state.streamStarting,
		paused: state.paused,
		pausedAtEpochMs: state.pausedAtEpochMs,
		playbackStartedAtEpochMs: state.playbackStartedAtEpochMs,
		currentTrackDurationSeconds: state.currentTrack?.durationSeconds ?? null,
		currentSeekable: !!state.preparedAudio && (!state.preparedAudio.body || !!state.preparedAudio.reopen),
		queue: buildQueueEntries(state),
		playbackError: state.streamActive ? null : state.playbackError
	};
};

const getChannelIds = (): number[] =>
	Array.from(channelStreams.keys());

const clearAllChannelStates = (): void => {
	channelStreams.clear();
};

export {
	clearAllChannelStates,
	emptyPlayerStateSnapshot,
	enqueueTrack,
	getChannelIds,
	getExistingState,
	getPlayerStateSnapshot,
	getState,
	removeQueueItem,
	takeExternalStreams,
	takeNextFromQueue
};
export type { ChannelStreamState, PreparedAudio, QueueItem };
