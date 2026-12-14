import { Button, Popover, PopoverContent, PopoverTrigger, Tooltip } from "@sharkord/ui";
import { useUserData } from "@sharkord/plugin-sdk/client";
import type { TSharkord } from "../contract";
import { memo, useEffect, useState, type PointerEvent } from "react";
import { parseUserText } from "../i18n/text";
import { godGifUrl, musicNoteUrl } from "./assets/credit-assets";
import { usePluginT } from "./i18n";
import { NoteIcon, PauseIcon, PlayIcon, SearchIcon, SkipIcon, StopIcon } from "./icons";
import { Queue } from "./queue";
import { providerForLink } from "./link-provider";
import { UserPreferences } from "./user-settings";
import { useUserName } from "./store";
import { panelStyle } from "./styles";
import { PROVIDERS, accentVars, isProviderId, providerById } from "./providers";
import { formatDuration, usePlayer } from "./use-player";


type PlayerPanelProps = {
  controller: ReturnType<typeof usePlayer>;
};

const PlayerPanel = ({ controller }: PlayerPanelProps) => {
  const t = usePluginT();
  const { data: userData } = useUserData<TSharkord>();
  const hideCredit = userData.hideCredit === true;
  const {
    can,
    elapsedSeconds,
    error,
    isBusy,
    isAdding,
    jumpTo,
    pause,
    play,
    player,
    remove,
    seek,
    skip,
    source,
    stop,
  } = controller;
  const [query, setQuery] = useState("");
  const [failedArtworkUrl, setFailedArtworkUrl] = useState<string | null>(null);
  const [scrubSeconds, setScrubSeconds] = useState<number | null>(null);
  const [pendingSeek, setPendingSeek] = useState<number | null>(null);

  const addedBy = useUserName(player.currentInvokerUserId);
  const isPlaying = player.streamActive;
  const isLoading = player.streamStarting;
  const canStopNow = can.stop && (isPlaying || isLoading || player.queue.length > 0);
  const selected = providerById(source);
  const playing = providerById(player.currentProvider);
  const canSubmit = query.trim() !== "" && !isBusy && can.play && controller.availability[source];
  const duration = player.currentTrackDurationSeconds;
  const canSeek =
    isPlaying && !isBusy && can.seek && duration !== null && duration > 0;
  const shownElapsed = scrubSeconds ?? pendingSeek ?? elapsedSeconds;
  const shownProgress =
    shownElapsed !== null && duration !== null && duration > 0
      ? Math.min(100, (shownElapsed / duration) * 100)
      : 0;

  useEffect(() => {
    setPendingSeek(null);
  }, [player.playbackStartedAtEpochMs, player.currentSong]);

  useEffect(() => {
    if (error) setPendingSeek(null);
  }, [error]);

  const secondsFromBar = (event: PointerEvent<HTMLDivElement>): number => {
    if (duration === null || duration <= 0) return 0;

    const rect = event.currentTarget.getBoundingClientRect();
    const raw = rect.width <= 0 ? 0 : (event.clientX - rect.left) / rect.width;
    const ratio = Math.min(1, Math.max(0, raw));

    return ratio * duration;
  };

  const submit = () => {
    if (!canSubmit) return;

    play(query.trim());
    setQuery("");
  };

  const changeQuery = (next: string) => {
    setQuery(next);

    const provider = providerForLink(next);

    if (provider && controller.availability[provider]) controller.setSource(provider);
  };

  const parsedError = error ? parseUserText(error) : null;
  const errorText = parsedError
    ? t(parsedError.key, parsedError.params ?? {})
    : error || null;
  const trackLabel = player.currentLabelKey
    ? t(player.currentLabelKey)
    : (player.currentSong ?? t("player.unknownTrack"));
  const title = isPlaying
    ? trackLabel
    : isLoading
      ? t("player.starting")
      : t("player.silence");

  return (
    <div className="ym-panel" style={accentVars(source, player.currentProvider)}>
      <div className="ym-providers" role="tablist" aria-label={t("player.providerLabel")}>
        <span className="ym-provider-glide" aria-hidden="true" />
        {PROVIDERS.map((provider) => {
          const enabled = controller.availability[provider.id];

          return (
            <button
              key={provider.id}
              type="button"
              role="tab"
              className="ym-provider"
              aria-label={t(provider.labelKey)}
              aria-selected={source === provider.id}
              aria-disabled={!enabled}
              disabled={!enabled}
              onClick={() => controller.setSource(provider.id)}
            >
              <span className="ym-provider-label" title={t(provider.labelKey)}>{t(provider.shortLabelKey)}</span>
            </button>
          );
        })}
      </div>
      <div className="ym-search">
        <div className="ym-search-field">
          <SearchIcon />
          <input
            className="ym-search-input"
            value={query}
            placeholder={t(selected.searchKey)}
            aria-label={t("player.searchLabel")}
            disabled={!can.play}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;

              event.preventDefault();
              submit();
            }}
          />
        </div>

        <button
          type="button"
          className="ym-add"
          disabled={!canSubmit}
          aria-busy={isAdding}
          onClick={submit}
        >
          {isAdding ? <span className="ym-spinner" aria-hidden="true" /> : null}
          {isAdding ? t("player.adding") : isPlaying || isLoading ? t("player.queue") : t("player.play")}
        </button>
      </div>

      <div className="ym-hero">
        <div className="ym-art">
          {player.currentThumbnailUrl && player.currentThumbnailUrl !== failedArtworkUrl ? (
            <img src={player.currentThumbnailUrl} alt="" onError={() => setFailedArtworkUrl(player.currentThumbnailUrl)} />
          ) : (
            <span className="ym-art-fallback">
              <NoteIcon size={34} />
            </span>
          )}
        </div>

        <div>
          <div
            className={isPlaying ? "ym-eyebrow" : "ym-eyebrow ym-eyebrow-idle"}
          >
            {player.paused
              ? t("player.paused")
              : isPlaying
                ? t("player.playingFrom", { provider: t(playing.labelKey) })
                : t("player.silence")}
          </div>
          <div className="ym-title">
            {title}
            {isPlaying && player.currentPreview ? (
              <span className="ym-preview"> {t("player.preview")}</span>
            ) : null}
          </div>
          <div className="ym-sub">
            {!can.play
              ? t("player.noPermission")
              : isPlaying && addedBy
                ? t("player.addedBy", { name: addedBy })
                : t("player.hint")}
          </div>
        </div>
      </div>

      <div className="ym-progress">
        <div
          className="ym-bar-hit"
          data-disabled={canSeek ? "false" : "true"}
          role="slider"
          aria-label={t("player.seek")}
          aria-valuemin={0}
          aria-valuemax={duration ?? 0}
          aria-valuenow={shownElapsed ?? 0}
          onPointerDown={(event) => {
            if (!canSeek) return;

            event.currentTarget.setPointerCapture(event.pointerId);
            setScrubSeconds(secondsFromBar(event));
          }}
          onPointerMove={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;

            setScrubSeconds(secondsFromBar(event));
          }}
          onPointerUp={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;

            const seconds = secondsFromBar(event);

            setScrubSeconds(null);
            setPendingSeek(seconds);
            seek(seconds);
          }}
        >
          <div className="ym-bar">
            <div
              className={
                scrubSeconds === null ? "ym-bar-fill" : "ym-bar-fill ym-bar-fill-scrub"
              }
              style={{ width: `${shownProgress}%` }}
            />
          </div>
        </div>
        <div className="ym-times">
          <span>{formatDuration(shownElapsed)}</span>
          <span>{formatDuration(duration)}</span>
        </div>
      </div>

      <div className="ym-controls">
        <div className="ym-transport">
          <Tooltip content={canStopNow ? t("player.stop") : t("player.nothingToStop")}>
            <span className="ym-tip">
              <button
                type="button"
                className="ym-ctrl"
                aria-label={canStopNow ? t("player.stop") : t("player.nothingToStop")}
                disabled={isBusy || !canStopNow}
                onClick={stop}
              >
                <StopIcon size={22} />
              </button>
            </span>
          </Tooltip>

          <Tooltip content={player.paused ? t("player.resume") : t("player.pause")}>
            <span className="ym-tip">
              <button
                type="button"
                className="ym-ctrl ym-ctrl-main"
                aria-label={player.paused ? t("player.resume") : t("player.pause")}
                disabled={isBusy || !isPlaying || !can.pause}
                onClick={pause}
              >
                {player.paused ? <PlayIcon size={22} /> : <PauseIcon size={22} />}
              </button>
            </span>
          </Tooltip>

          <Tooltip content={t("player.next")}>
            <span className="ym-tip">
              <button
                type="button"
                className="ym-ctrl"
                aria-label={t("player.next")}
                disabled={
                  isBusy || !can.skip || (!isPlaying && player.queue.length === 0)
                }
                onClick={skip}
              >
                <SkipIcon size={22} />
              </button>
            </span>
          </Tooltip>
        </div>
      </div>

      {errorText ? <div className="ym-note">{errorText}</div> : null}

      {player.queue.length > 0 ? (
        <Queue
          queue={player.queue}
          isBusy={isBusy}
          canJump={can.jump}
          canRemove={can.remove}
          onJump={jumpTo}
          onRemove={remove}
        />
      ) : (
        <div className="ym-empty">{t("player.emptyQueue")}</div>
      )}

      {!hideCredit ? (
        <div className="ym-credit">
          <div className="ym-madeby">{t("player.madeBy")}</div>
          <img className="ym-god" src={godGifUrl} alt={t("credit.alt")} />
        </div>
      ) : null}
    </div>
  );
};

const Player = memo(() => {
  const t = usePluginT();
  const [open, setOpen] = useState(false);
  const controller = usePlayer();

  const handleOpenChange = (next: boolean) => {
    setOpen(next);

    const currentProvider = controller.player.currentProvider;

    if (next && isProviderId(currentProvider)) {
      controller.setSource(currentProvider);
    }
  };

  if (controller.isDisconnected) return null;

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <Tooltip content={t("player.open")}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("player.open")}
            style={{ position: "relative", ...accentVars(controller.source, controller.player.currentProvider) }}
          >
            <span
              className="ym-toolbar-icon"
              aria-hidden="true"
              style={{ maskImage: `url("${musicNoteUrl}")`, WebkitMaskImage: `url("${musicNoteUrl}")` }}
            />
            {controller.player.streamActive ? (
              <span className="ym-dot">
                <span className="ym-sr">
                  {t("player.playingFrom", {
                    provider: t(providerById(controller.player.currentProvider).labelKey),
                  })}
                </span>
              </span>
            ) : null}
          </Button>
        </PopoverTrigger>
      </Tooltip>

      <PopoverContent
        align="end"
        className="ym-popover"
        style={{ ...panelStyle, ...accentVars(controller.source, controller.player.currentProvider) }}
      >
        <PlayerPanel controller={controller} />
      </PopoverContent>
    </Popover>
  );
});

export { Player };
