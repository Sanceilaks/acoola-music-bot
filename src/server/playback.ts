import { parseUserText, text, userError, type UserText } from "../i18n/text";
import { failureLine } from "./stream/label";
import {
  killMusicStream,
  opusRtpCodecParameters,
  reserveUdpPort,
  spawnMusicStream,
} from "./ffmpeg";
import { queuedDropsForExtraSkips, claimSkips, withChannelLock } from "./playback-lock";
import {
  enqueueTrack,
  getExistingState,
  getState,
  takeNextFromQueue,
  type PreparedAudio,
  type QueueItem,
} from "./player-state";
import { introQueueItem } from "./intro";
import { avatarUrlForTrack } from "./logo-url";
import { artworkUrlForTrack } from "./artwork";
import { shouldPrefixIntro } from "./intro-plan";
import { resolveMetadataProxy } from "./config/model";
import { createFetch, directFetch } from "./net/fetch";
import { openTrackAudio } from "./sources/registry";
import type { PlayableTrack, ResolvedAudio } from "./sources/types";
import {
  channelHasLivePlayback,
  cleanupChannel,
  publishPlayerState,
  releaseOwnedResources,
  requestChannelStop,
} from "./channel-runtime";
import type { PlaybackSettings, TCleanupContext, TMusicContext } from "./context";
import { currentPlaybackSession } from "./session";

const FAST_FAIL_LIMIT = 3;

const noticeOf = (error: unknown): UserText => {
  if (error instanceof Error) {
    const parsed = parseUserText(error.message);

    if (parsed) return parsed;
  }

  return text("error.generic");
};

const continueAfterFailedStart = (queued: number, failures: number): boolean =>
  queued > 0 && failures < FAST_FAIL_LIMIT;

const scheduleTrackEnd = (
  ctx: TMusicContext,
  channelId: number,
  options: PlaybackSettings,
  generation: number,
): (() => void) => () => {
  void withChannelLock(channelId, async () => {
    const state = getExistingState(channelId);

    if (!state || state.ffmpegEpoch !== generation) return;

    await finishTrack(ctx, channelId, options);
  }).catch((error: unknown) => {
    ctx.logger.error(
      "Failed to advance the queue",
      failureLine(error),
    );
  });
};

const startMusicStream = async (
  ctx: TMusicContext,
  channelId: number,
  track: QueueItem,
  options: PlaybackSettings,
  failedStarts = 0,
): Promise<UserText> => {
  const state = getState(channelId);

  if (channelHasLivePlayback(state)) {
    throw userError("channel.busy");
  }

  const session = currentPlaybackSession();

  state.streamStarting = true;
  state.paused = false;
  state.pausedAtEpochMs = null;
  state.currentTrack = track;
  state.endAction = "none";

  const generation = state.ffmpegEpoch;

  publishPlayerState(ctx, channelId);

  const stillCurrent = (): boolean =>
    currentPlaybackSession() === session &&
    getExistingState(channelId) === state &&
    state.ffmpegEpoch === generation;

  const cancelStart = (
    running: Awaited<ReturnType<typeof spawnMusicStream>> | null,
  ): UserText => {
    if (running && state.ffmpegProcess !== running) {
      killMusicStream(running);
    }

    if (state.ffmpegEpoch === generation) state.ffmpegEpoch += 1;

    releaseOwnedResources(ctx, channelId, state);
    state.currentTrack = null;
    state.playbackStartedAtEpochMs = null;

    return text("start.cancelled");
  };

  let spawned: Awaited<ReturnType<typeof spawnMusicStream>> | null = null;
  const audioAbort = new AbortController();
  const watchAbort = setInterval(() => {
    if (!stillCurrent() || state.skipWaiters > 0 || state.endAction === "stop") {
      audioAbort.abort();
    }
  }, 40);
  const metadataRequest =
    track.sourceId === "yandex"
      ? createFetch(resolveMetadataProxy(options.config, "yandex"))
      : directFetch;
  let request = metadataRequest;
  let opened: ResolvedAudio | null = null;

  try {
    const audio = await openTrackAudio(track, options, audioAbort.signal, {
      error: (message, detail) => ctx.logger.error(message, detail),
    });

    opened = audio;
    request = audio.fetchImpl ?? metadataRequest;
    state.preparedAudio = {
      url: audio.url,
      decryptionKey: audio.decryptionKey,
      codec: audio.codec,
      remove: audio.remove ?? null,
      body: audio.body ?? null,
      streamInput: audio.streamInput ?? null,
      fetchImpl: request,
      reopen: audio.reopen ?? null,
    };

    if (!stillCurrent() || audioAbort.signal.aborted) return cancelStart(null);

    const playing = audio.preview
      ? {
          ...track,
          durationSeconds: Math.min(track.durationSeconds ?? 30, 30),
          preview: true,
        }
      : track;

    state.currentTrack = playing;

    const router = ctx.voice.getRouter(channelId);
    const { announcedAddress, ip } = ctx.voice.getListenInfo();

    state.router = router;
    state.routerCloseHandler = () => {
      ctx.logger.log("Router closed, cleaning up channel", channelId);
      requestChannelStop(ctx, channelId, false);
    };
    router.on("@close", state.routerCloseHandler);

    const audioSsrc = Math.floor(Math.random() * 1e9);

    const transport = await router.createPlainTransport({
      listenIp: {
        ip,
        announcedIp: announcedAddress,
      },
      rtcpMux: true,
      comedia: true,
      enableSrtp: false,
    });

    state.audioTransport = transport;

    if (!stillCurrent()) return cancelStart(null);

    const producer = await transport.produce({
      kind: "audio",
      rtpParameters: {
        codecs: [
          {
            mimeType: "audio/opus",
            payloadType: 111,
            clockRate: 48000,
            channels: 2,
            parameters: opusRtpCodecParameters(options.bitrate),
            rtcpFeedback: [],
          },
        ],
        encodings: [{ ssrc: audioSsrc }],
      },
    });

    state.audioProducer = producer;

    if (!stillCurrent()) return cancelStart(null);

    // A fast ffmpeg exit queues onEnd before this function returns. onEnd
    // waits for the channel lock and checks ffmpegEpoch again, so the previous
    // track's exit cannot start a second stream.
    state.audioSsrc = audioSsrc;
    state.rtpHost = ip;

    if (state.audioLocalPort === null) {
      state.audioLocalPort = await reserveUdpPort();
    }

    if (!stillCurrent()) return cancelStart(null);

    spawned = await spawnMusicStream({
      sourceUrl: audio.url,
      decryptionKey: audio.decryptionKey,
      codec: audio.codec,
      audioPayloadType: 111,
      audioSsrc,
      rtpHost: ip,
      audioRtpPort: transport.tuple.localPort,
      localRtpPort: state.audioLocalPort,
      bitrate: options.bitrate,
      fetchImpl: request,
      body: audio.body ?? null,
      streamInput: audio.streamInput ?? null,
      log: ctx.logger.log,
      error: ctx.logger.error,
      debug: ctx.logger.debug,
      onEnd: scheduleTrackEnd(ctx, channelId, options, generation),
    });
    state.ffmpegProcess = spawned;

    if (!stillCurrent()) return cancelStart(spawned);

    const handle = ctx.voice.createStream({
      key: "yandex-music",
      channelId,
      title: playing.label,
      avatarUrl: avatarUrlForTrack(playing.sourceId),
      bannerUrl: artworkUrlForTrack(options.config, playing.sourceId, playing.coverUrl) ?? undefined,
      producers: { audio: producer },
    });

    state.externalStreams.push(handle);
    state.streamHandle = handle;

    state.producerCloseHandler = () => {
      requestChannelStop(ctx, channelId, false);
    };
    producer.observer.on("close", state.producerCloseHandler);

    if (!stillCurrent()) return cancelStart(spawned);

    state.playbackStartedAtEpochMs = Date.now();
    state.streamActive = true;
    state.streamStarting = false;
    state.playbackError = null;
    ctx.logger.log(
      audio.route ? `Playback started with ${audio.route}` : "Playback started",
      playing.label,
    );
    publishPlayerState(ctx, channelId);

    return text("now.playing", { label: playing.label });
  } catch (error) {
    if (!stillCurrent() || audioAbort.signal.aborted || state.skipWaiters > 0) {
      return cancelStart(spawned);
    }

    if (state.ffmpegEpoch === generation) state.ffmpegEpoch += 1;

    state.currentTrack = null;
    state.playbackStartedAtEpochMs = null;
    state.fastFails = failedStarts + 1;
    const route = opened?.route ? ` (${opened.route})` : "";

    ctx.logger.error(`Playback did not start${route}`, failureLine(error));

    const nextItem = continueAfterFailedStart(state.queue.length, state.fastFails)
      ? takeNextFromQueue(channelId)
      : null;

    state.playbackError = noticeOf(error);
    releaseOwnedResources(ctx, channelId, state);

    if (nextItem) return startMusicStream(ctx, channelId, nextItem, options, state.fastFails);

    state.endAction = "stop";
    throw error;
  } finally {
    clearInterval(watchAbort);
  }
};

const finishTrack = async (
  ctx: TMusicContext,
  channelId: number,
  options: PlaybackSettings,
): Promise<void> => {
  const state = getState(channelId);

  // The ffmpeg we just killed also exits and would call this again.
  state.ffmpegEpoch += 1;

  const endAction = state.endAction;
  const played = state.currentTrack;
  const startedAt = state.playbackStartedAtEpochMs;
  const playedSeconds = startedAt
    ? Math.max(0, (Date.now() - startedAt) / 1000)
    : (played?.durationSeconds ?? 0);
  const queueHasItems = state.queue.length > 0;

  state.endAction = "none";
  cleanupChannel(ctx, channelId);
  state.currentTrack = null;
  state.playbackStartedAtEpochMs = null;

  if (endAction === "stop") {
    publishPlayerState(ctx, channelId);

    return;
  }

  const failedFast = endAction !== "next" && playedSeconds < 2;

  state.fastFails = failedFast ? state.fastFails + 1 : 0;

  if (state.fastFails >= FAST_FAIL_LIMIT) {
    ctx.logger.error(
      "Stopped advancing the queue after repeated tracks that died immediately",
    );
    publishPlayerState(ctx, channelId);

    return;
  }

  const shouldContinue = endAction === "next" || queueHasItems;

  if (!shouldContinue) return;

  if (state.queue.length === 0) {
    publishPlayerState(ctx, channelId);

    return;
  }

  await playNextInQueue(ctx, channelId, options);
};

const playNextInQueue = async (
  ctx: TMusicContext,
  channelId: number,
  options: PlaybackSettings,
): Promise<UserText> => {
  const nextItem = takeNextFromQueue(channelId);

  if (!nextItem) {
    publishPlayerState(ctx, channelId);

    return text("queue.empty");
  }

  return startMusicStream(ctx, channelId, nextItem, options);
};

const retireLivePlayback = (ctx: TCleanupContext, channelId: number): void => {
  const state = getState(channelId);

  // The dying process's onEnd must not start another track. This caller does.
  state.ffmpegEpoch += 1;
  state.endAction = "stop";
  cleanupChannel(ctx, channelId);
  state.currentTrack = null;
  state.playbackStartedAtEpochMs = null;
};

const consumeSkips = async (
  ctx: TMusicContext,
  channelId: number,
  options: PlaybackSettings,
): Promise<UserText> => {
  const state = getState(channelId);
  const skips = claimSkips(state);

  if (skips <= 0) return text("skip.busy");

  state.fastFails = 0;

  if (channelHasLivePlayback(state)) {
    const drops = queuedDropsForExtraSkips(skips, state.queue.length);

    retireLivePlayback(ctx, channelId);

    for (let left = drops; left > 0; left -= 1) {
      takeNextFromQueue(channelId);
    }
  }

  return playNextInQueue(ctx, channelId, options);
};

const formatClock = (seconds: number): string => {
  const safe = Math.max(0, Math.floor(seconds));

  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
};

const seekMusicStream = async (
  ctx: TMusicContext,
  channelId: number,
  seconds: number,
  options: PlaybackSettings,
): Promise<void> => {
  const state = getState(channelId);
  const audio: PreparedAudio | null = state.preparedAudio;
  const transport = state.audioTransport;
  const audioSsrc = state.audioSsrc;
  const rtpHost = state.rtpHost;
  const localRtpPort = state.audioLocalPort;

  if (
    !state.streamActive ||
    !audio ||
    !transport ||
    audioSsrc === null ||
    !rtpHost ||
    localRtpPort === null
  ) {
    throw userError("seek.nothing");
  }

  if (audio.body && !audio.reopen) throw userError("seek.unsupported");

  state.paused = false;
  state.pausedAtEpochMs = null;

  const session = currentPlaybackSession();

  state.ffmpegEpoch += 1;

  const generation = state.ffmpegEpoch;

  // The transport already learned this source port. The old ffmpeg has to
  // release it before the new one binds the same port.
  const previous = state.ffmpegProcess;

  killMusicStream(previous);
  state.ffmpegProcess = null;

  if (previous) await previous.ffmpeg.exited;

  let spawned: Awaited<ReturnType<typeof spawnMusicStream>> | null = null;
  let sourceUrl = audio.url;
  let decryptionKey = audio.decryptionKey;
  let codec = audio.codec;
  let body: PreparedAudio["body"] = null;
  let streamInput: PreparedAudio["streamInput"] = null;
  const fetchImpl = audio.fetchImpl ?? directFetch;

  try {
    if (audio.reopen) {
      const next = await audio.reopen(new AbortController().signal);

      sourceUrl = next.url;
      decryptionKey = next.decryptionKey;
      codec = next.codec;
      body = next.body ?? null;
      streamInput = next.streamInput ?? null;

      if (next.route) ctx.logger.log(`Playback continued with ${next.route}`);
      state.preparedAudio = {
        ...audio,
        url: next.url,
        decryptionKey: next.decryptionKey,
        codec: next.codec,
        body: next.body ?? null,
        remove: next.remove ?? null,
      streamInput: next.streamInput ?? null,
        reopen: next.reopen ?? null,
      };
    }

    spawned = await spawnMusicStream({
      sourceUrl,
      decryptionKey,
      codec,
      seekSeconds: seconds,
      audioPayloadType: 111,
      audioSsrc,
      rtpHost,
      audioRtpPort: transport.tuple.localPort,
      localRtpPort,
      bitrate: options.bitrate,
      fetchImpl,
      body,
      streamInput,
      log: ctx.logger.log,
      error: ctx.logger.error,
      debug: ctx.logger.debug,
      onEnd: scheduleTrackEnd(ctx, channelId, options, generation),
    });

    if (
      currentPlaybackSession() !== session ||
      getExistingState(channelId) !== state ||
      state.ffmpegEpoch !== generation
    ) {
      killMusicStream(spawned);
      throw userError("seek.nothing");
    }

    state.ffmpegProcess = spawned;
    state.playbackStartedAtEpochMs = Date.now() - Math.round(seconds * 1000);
    publishPlayerState(ctx, channelId);
  } catch (error) {
    if (getExistingState(channelId) === state) {
      state.endAction = "stop";
      state.currentTrack = null;
      state.playbackStartedAtEpochMs = null;
      cleanupChannel(ctx, channelId);
    }

    throw error;
  }
};

const queueOrStart = async (
  ctx: TMusicContext,
  channelId: number,
  tracks: readonly PlayableTrack[],
  invokerUserId: number,
  options: PlaybackSettings,
): Promise<UserText> => {
  const state = getState(channelId);
  const [first, ...rest] = tracks;

  if (!first) throw userError("queue.nothing");

  if (state.streamActive || state.streamStarting) {
    const positions = tracks.map(
      (track) => enqueueTrack(channelId, track, invokerUserId),
    );
    const last = positions.at(-1) ?? positions[0] ?? 1;

    return tracks.length === 1
      ? text("queue.added", { position: last, label: first.label })
      : text("queue.addedMany", { count: tracks.length, position: last });
  }

  const prefixIntro = shouldPrefixIntro(state.queue.length);

  if (channelHasLivePlayback(state)) {
    retireLivePlayback(ctx, channelId);
  }

  if (prefixIntro) {
    const intro = introQueueItem(invokerUserId, options.config.introEnabled !== false);

    if (intro) {
      for (const track of tracks) enqueueTrack(channelId, track, invokerUserId);

      const started = await startMusicStream(ctx, channelId, intro, options);
      const label = String(started.params?.label ?? "");

      if (label !== intro.label) {
        return state.queue.length > 0
          ? text("now.withMore", { label, count: state.queue.length })
          : started;
      }

      return text("now.withNext", {
        label,
        next: first.label,
        count: Math.max(0, tracks.length - 1),
      });
    }
  }

  for (const track of rest) enqueueTrack(channelId, track, invokerUserId);

  const started = await startMusicStream(
    ctx,
    channelId,
    { ...first, invokerUserId },
    options,
  );

  return rest.length === 0
    ? started
    : text("now.withMore", {
        label: String(started.params?.label ?? ""),
        count: rest.length,
      });
};

export {
  consumeSkips,
  continueAfterFailedStart,
  formatClock,
  queueOrStart,
  retireLivePlayback,
  seekMusicStream,
  startMusicStream,
};
