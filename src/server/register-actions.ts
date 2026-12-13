import { Permission } from "@sharkord/plugin-sdk";
import { beginSkip, withChannelLock } from "./playback-lock";
import { getExistingState, getPlayerStateSnapshot, getState, removeQueueItem } from "./player-state";
import { signalMusicStream } from "./ffmpeg";
import { assertFfmpegReady } from "./ffmpeg-status";
import { resolveMusic } from "./sources/registry";
import { buildActionResult, channelHasLivePlayback, requireVoiceChannelId } from "./channel-runtime";
import type { PlaybackSettings, TMusicContext } from "./context";
import {
  consumeSkips,
  formatClock,
  queueOrStart,
  retireLivePlayback,
  seekMusicStream,
  startMusicStream,
} from "./playback";

const registerPlayerActions = (
  ctx: TMusicContext,
  getPlaybackSettings: () => PlaybackSettings,
): void => {
  ctx.actions.register({
    name: "getPlayerState",
    description: "Reads what is playing in the caller's voice channel",
    executes: async (invoker) =>
      getPlayerStateSnapshot(invoker.currentVoiceChannelId),
  });

  ctx.actions.register({
    name: "playMusic",
    description: "Plays a track, album, or playlist from Yandex Music, or queues it",
    requires: Permission.JOIN_VOICE_CHANNELS,
    executes: async (invoker, payload) => {
      await assertFfmpegReady();

      const channelId = requireVoiceChannelId(
        invoker.currentVoiceChannelId,
        "Зайди в голосовой канал, потом включай.",
      );
      const options = getPlaybackSettings();
      const loaded = await resolveMusic(payload.query, payload.source, options);
      const message = await withChannelLock(channelId, () =>
        queueOrStart(ctx, channelId, loaded.tracks, invoker.userId, options),
      );
      const text = loaded.title ? `«${loaded.title}». ${message}` : message;

      return buildActionResult(ctx, text, channelId);
    },
  });

  ctx.actions.register({
    name: "removeQueueItem",
    description: "Removes one track from the queue",
    requires: Permission.JOIN_VOICE_CHANNELS,
    executes: async (invoker, payload) => {
      const channelId = requireVoiceChannelId(
        invoker.currentVoiceChannelId,
        "Зайди в голосовой канал, чтобы править очередь.",
      );
      const removedItem = await withChannelLock(channelId, () =>
        removeQueueItem(channelId, payload.position),
      );

      if (!removedItem) throw new Error("В очереди такого номера нет.");

      return buildActionResult(
        ctx,
        `Убрал из очереди: ${removedItem.label}`,
        channelId,
      );
    },
  });

  ctx.actions.register({
    name: "nextMusic",
    description: "Skips to the next queued track",
    requires: Permission.JOIN_VOICE_CHANNELS,
    executes: async (invoker) => {
      await assertFfmpegReady();

      const channelId = requireVoiceChannelId(
        invoker.currentVoiceChannelId,
        "Зайди в голосовой канал, чтобы скипнуть.",
      );
      const options = getPlaybackSettings();

      // Count the click before waiting. The lock holder applies every click
      // that landed while it was busy, and starts one stream.
      beginSkip(getState(channelId));

      const message = await withChannelLock(channelId, () =>
        consumeSkips(ctx, channelId, options),
      );

      return buildActionResult(ctx, message, channelId);
    },
  });

  ctx.actions.register({
    name: "jumpToQueueItem",
    description: "Plays a queued track right away",
    requires: Permission.JOIN_VOICE_CHANNELS,
    executes: async (invoker, payload) => {
      await assertFfmpegReady();

      const channelId = requireVoiceChannelId(
        invoker.currentVoiceChannelId,
        "Зайди в голосовой канал, чтобы прыгнуть по очереди.",
      );
      const options = getPlaybackSettings();
      const message = await withChannelLock(channelId, async () => {
        const state = getState(channelId);
        const selectedItem = removeQueueItem(channelId, payload.position);

        if (!selectedItem) throw new Error("В очереди такого номера нет.");

        state.fastFails = 0;

        if (channelHasLivePlayback(state)) {
          retireLivePlayback(ctx, channelId);
        }

        return startMusicStream(ctx, channelId, selectedItem, options);
      });

      return buildActionResult(ctx, message, channelId);
    },
  });

  ctx.actions.register({
    name: "seekMusic",
    description: "Seeks the current track",
    requires: Permission.JOIN_VOICE_CHANNELS,
    executes: async (invoker, payload) => {
      await assertFfmpegReady();

      const channelId = requireVoiceChannelId(
        invoker.currentVoiceChannelId,
        "Зайди в голосовой канал, чтобы перемотать.",
      );
      const options = getPlaybackSettings();
      const seconds = await withChannelLock(channelId, async () => {
        const state = getState(channelId);

        if (!state.streamActive || state.streamStarting || !state.currentTrack) {
          throw new Error("Сейчас нечего перематывать.");
        }

        if (!Number.isFinite(payload.seconds)) {
          throw new Error("Не понял, куда перематывать.");
        }

        const duration = state.currentTrack.durationSeconds;
        let target = Math.max(0, payload.seconds);

        if (duration !== null && duration > 1) {
          target = Math.min(target, duration - 0.25);
        }

        await seekMusicStream(ctx, channelId, target, options);

        return target;
      });

      return buildActionResult(ctx, `Перемотал на ${formatClock(seconds)}.`, channelId);
    },
  });

  ctx.actions.register({
    name: "pauseMusic",
    description: "Pauses or resumes the current track",
    requires: Permission.JOIN_VOICE_CHANNELS,
    executes: async (invoker) => {
      const channelId = requireVoiceChannelId(
        invoker.currentVoiceChannelId,
        "Зайди в голосовой канал, чтобы поставить на паузу.",
      );
      const message = await withChannelLock(channelId, () => {
        const state = getState(channelId);

        if (!state.streamActive || state.streamStarting || !state.ffmpegProcess) {
          throw new Error("Сейчас нечего ставить на паузу.");
        }

        if (state.paused) {
          signalMusicStream(state.ffmpegProcess, "SIGCONT");

          if (state.playbackStartedAtEpochMs !== null && state.pausedAtEpochMs !== null) {
            state.playbackStartedAtEpochMs += Date.now() - state.pausedAtEpochMs;
          }

          state.paused = false;
          state.pausedAtEpochMs = null;

          return "Дальше.";
        }

        signalMusicStream(state.ffmpegProcess, "SIGSTOP");
        state.paused = true;
        state.pausedAtEpochMs = Date.now();

        return "Пауза.";
      });

      return buildActionResult(ctx, message, channelId);
    },
  });

  ctx.actions.register({
    name: "stopMusic",
    description: "Stops playback and clears the channel queue",
    requires: Permission.JOIN_VOICE_CHANNELS,
    executes: async (invoker) => {
      const channelId = requireVoiceChannelId(
        invoker.currentVoiceChannelId,
        "Зайди в голосовой канал, чтобы остановить.",
      );

      await withChannelLock(channelId, () => {
        const state = getExistingState(channelId);

        if (!state) return;

        state.skipWaiters = 0;
        state.queue = [];
        state.fastFails = 0;
        retireLivePlayback(ctx, channelId);
      });

      return buildActionResult(ctx, "Остановил.", channelId);
    },
  });
};

export { registerPlayerActions };
