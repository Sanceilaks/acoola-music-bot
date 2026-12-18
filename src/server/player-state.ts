import type {
	AppData,
	PlainTransport,
	Producer,
	Router,
	TExternalStreamHandle
} from "@sharkord/plugin-sdk";
import type { PlayerQueueEntry, PlayerStateSnapshot, RepeatMode, UserText } from "../contract";
import type { TSpawnedStreamProcess } from "./ffmpeg";
import type { ProxyFetch } from "./net/fetch";
import type { AudioBody, AudioStreamInput, PlayableTrack, ResolvedAudio } from "./sources/types";
import { artworkUrlForTrack } from "./artwork";
import { getConfig } from "./config/runtime";

type QueueItem = PlayableTrack & {
	queueId?: string;
	queueOrder?: number;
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
	shuffle: boolean;
	repeat: RepeatMode;
	queueSequence: number;
	failedTracks: Set<QueueItem>;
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
		shuffle: false,
		repeat: "off",
		queueSequence: 0,
		failedTracks: new Set(),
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

const identifyQueueItem = (state: ChannelStreamState, item: QueueItem): QueueItem => {
	item.queueId ??= crypto.randomUUID();
	item.queueOrder ??= state.queueSequence++;

	return item;
};

const setShuffle = (channelId: number, enabled: boolean): void => {
	const state = getState(channelId);

	if (state.shuffle === enabled)
		return;

	for (const item of state.queue)
		identifyQueueItem(state, item);

	state.shuffle = enabled;

	if (!enabled) {
		state.queue.sort((a, b) =>
			a.queueOrder! - b.queueOrder!);

		return;
	}

	for (let index = state.queue.length - 1; index > 0; index--) {
		const other = Math.floor(Math.random() * (index + 1));

		[state.queue[index], state.queue[other]] = [state.queue[other]!, state.queue[index]!];
	}
};

// Failed tracks remain available for an explicit retry. Automatic advancement
// skips them until the user retries or a track plays successfully.
const completeQueueTrack = (channelId: number, item: QueueItem | null, outcome: "ended" | "skipped" | "failed"): QueueItem | null => {
	const state = getState(channelId);

	if (!item || item.sourceId === "local")
		return null;

	identifyQueueItem(state, item);

	if (outcome === "failed")
		state.failedTracks.add(item);

	if (outcome === "ended" && state.repeat === "track")
		return item;

	if ((outcome === "failed" || state.repeat === "queue") && !state.queue.includes(item)) {
		if (outcome !== "failed" || !state.shuffle)
			item.queueOrder = state.queueSequence++;

		state.queue.push(item);
	}

	return null;
};

const enqueueTrack = (
	channelId: number,
	track: PlayableTrack,
	invokerUserId: number
): number => {
	const state = getState(channelId);

	const item = identifyQueueItem(state, { ...track, invokerUserId });
	const position = state.shuffle ? Math.floor(Math.random() * (state.queue.length + 1)) : state.queue.length;

	state.queue.splice(position, 0, item);

	return position + 1;
};

const takeNextFromQueue = (channelId: number, skipFailed = false): QueueItem | null => {
	const state = getState(channelId);

	const index = state.queue.findIndex((item) =>
		!skipFailed || !state.failedTracks.has(item));

	return index < 0 ? null : identifyQueueItem(state, state.queue.splice(index, 1)[0]!);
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

	if (removedItem)
		state.failedTracks.delete(removedItem);

	return removedItem ?? null;
};

const moveQueueItem = (channelId: number, id: string, beforeId: string | null): boolean => {
	const state = getState(channelId);

	for (const item of state.queue)
		identifyQueueItem(state, item);

	const index = state.queue.findIndex((item) =>
		item.queueId === id);

	if (index < 0 || (beforeId !== null && !state.queue.some((item) =>
		item.queueId === beforeId)))
		return false;

	if (id === beforeId)
		return true;

	const [item] = state.queue.splice(index, 1);

	const target = beforeId === null
		? state.queue.length
		: state.queue.findIndex((entry) =>
			entry.queueId === beforeId);

	state.queue.splice(target, 0, item!);

	if (!state.shuffle)
		for (const entry of state.queue)
			entry.queueOrder = state.queueSequence++;

	return true;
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
			id: identifyQueueItem(state, item).queueId!,
			position: index + 1,
			label: item.label,
			url: trackPageUrl(item),
			provider: item.sourceId,
			youtubeMusic: item.youtubeMusic !== false,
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
		shuffle: false,
		repeat: "off",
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
		shuffle: state.shuffle,
		repeat: state.repeat,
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
	completeQueueTrack,
	identifyQueueItem,
	moveQueueItem,
	setShuffle,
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
