import { Button, Popover, PopoverContent, PopoverTrigger, Tooltip } from "@sharkord/ui";
import { memo, useEffect, useState, type PointerEvent } from "react";
import { godGifUrl, yandexIconUrl } from "./assets/credit-assets";
import { NoteIcon, PauseIcon, PlayIcon, SearchIcon, SkipIcon, StopIcon } from "./icons";
import { Queue } from "./queue";
import { useUserName } from "./store";
import { panelStyle } from "./styles";
import { formatDuration, usePlayer } from "./use-player";


type PlayerPanelProps = {
  controller: ReturnType<typeof usePlayer>;
};

const PlayerPanel = ({ controller }: PlayerPanelProps) => {
  const {
    can,
    elapsedSeconds,
    error,
    isBusy,
    jumpTo,
    pause,
    play,
    player,
    remove,
    seek,
    skip,
    stop,
  } = controller;
  const [query, setQuery] = useState("");
  const [scrubSeconds, setScrubSeconds] = useState<number | null>(null);
  const [pendingSeek, setPendingSeek] = useState<number | null>(null);

  const addedBy = useUserName(player.currentInvokerUserId);
  const isPlaying = player.streamActive;
  const isLoading = player.streamStarting;
  const canSubmit = query.trim() !== "" && !isBusy && can.play;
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

  const title = isPlaying
    ? (player.currentSong ?? "Неизвестный трек")
    : isLoading
      ? "Запускаю…"
      : "Тишина";

  return (
    <div className="ym-panel">
      <div className="ym-search">
        <div className="ym-search-field">
          <SearchIcon />
          <input
            className="ym-search-input"
            value={query}
            placeholder="Трек, альбом или плейлист"
            aria-label="Поиск, трек, альбом или плейлист"
            disabled={!can.play}
            onChange={(event) => setQuery(event.target.value)}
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
          onClick={submit}
        >
          {isPlaying || isLoading ? "В очередь" : "Играть"}
        </button>
      </div>

      <div className="ym-hero">
        <div className="ym-art">
          {player.currentThumbnailUrl ? (
            <img src={player.currentThumbnailUrl} alt="" />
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
            {player.paused ? "Пауза" : isPlaying ? "Сейчас играет" : "Тишина"}
          </div>
          <div className="ym-title">{title}</div>
          <div className="ym-sub">
            {!can.play
              ? "Нет прав крутить плеер"
              : isPlaying && addedBy
                ? `Включил ${addedBy}`
                : "Напиши трек сверху или вставь ссылку на альбом или плейлист"}
          </div>
        </div>
      </div>

      <div className="ym-progress">
        <div
          className="ym-bar-hit"
          data-disabled={canSeek ? "false" : "true"}
          role="slider"
          aria-label="Перемотка"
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
          <Tooltip content={isPlaying ? "Стоп" : "Нечего останавливать"}>
            <span className="ym-tip">
              <button
                type="button"
                className="ym-ctrl"
                aria-label={isPlaying ? "Остановить" : "Нечего останавливать"}
                disabled={isBusy || !isPlaying || !can.stop}
                onClick={stop}
              >
                <StopIcon size={22} />
              </button>
            </span>
          </Tooltip>

          <Tooltip content={player.paused ? "Продолжить" : "Пауза"}>
            <span className="ym-tip">
              <button
                type="button"
                className="ym-ctrl ym-ctrl-main"
                aria-label={player.paused ? "Продолжить" : "Пауза"}
                disabled={isBusy || !isPlaying || !can.pause}
                onClick={pause}
              >
                {player.paused ? <PlayIcon size={22} /> : <PauseIcon size={22} />}
              </button>
            </span>
          </Tooltip>

          <Tooltip content="Следующий трек">
            <span className="ym-tip">
              <button
                type="button"
                className="ym-ctrl"
                aria-label="Следующий трек"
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

      {error ? <div className="ym-note">{error}</div> : null}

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
        <div className="ym-empty">Очередь пустая.</div>
      )}

      <div className="ym-credit">
        <div className="ym-madeby">Made by</div>
        <img className="ym-god" src={godGifUrl} alt="БОГ ИМГУИ" />
      </div>
    </div>
  );
};

const Player = memo(() => {
  const [open, setOpen] = useState(false);
  const controller = usePlayer();

  if (controller.isDisconnected) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content={"Яндекс Музыка"}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={"Яндекс Музыка"}
            style={{ position: "relative" }}
          >
            <img
              src={yandexIconUrl}
              alt=""
              width={22}
              height={22}
              draggable={false}
              style={{ display: "block", objectFit: "contain" }}
            />
            {controller.player.streamActive ? <span className="ym-dot" /> : null}
          </Button>
        </PopoverTrigger>
      </Tooltip>

      <PopoverContent align="end" style={panelStyle}>
        <PlayerPanel controller={controller} />
      </PopoverContent>
    </Popover>
  );
});

export { Player };
