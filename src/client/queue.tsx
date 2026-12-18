import type { PlayerQueueEntry } from "../contract";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { providerById } from "./providers";
import { usePluginT } from "./i18n";
import { CloseIcon, PlayIcon, PlayNextIcon, ProviderIcon } from "./icons";
import { useUserName } from "./store";
import { queueDropBeforeId, queueScrollVelocity } from "./queue-drag";

type QueueRowProps = {
	item: PlayerQueueEntry;
	isBusy: boolean;
	canJump: boolean;
	canRemove: boolean;
	canMove: boolean;
	dragging: boolean;
	dropEdge: "before" | "after" | null;
	onPlayNext: () => void;
	onJump: (position: number) => void;
	onRemove: (position: number) => void;
};

const QueueRow = ({
	item,
	isBusy,
	canJump,
	canRemove,
	canMove,
	dragging,
	dropEdge,
	onPlayNext,
	onJump,
	onRemove
}: QueueRowProps) => {
	const t = usePluginT();
	const addedBy = useUserName(item.invokerUserId);

	const title = (
		<>
			{item.provider !== "local" && (
				<span
					className="acoola-row-provider"
					style={{ color: providerById(item.provider).accent }}
					role="img"
					aria-label={t(providerById(item.provider).labelKey)}
				>
					<ProviderIcon provider={item.provider} />
				</span>
			)}
			{item.label}
		</>
	);

	return (
		<li
			className="acoola-row"
			data-queue-id={item.id}
			data-dragging={dragging}
			data-drop-edge={dropEdge}
			draggable={canMove && !isBusy}
			tabIndex={canMove && !isBusy ? 0 : undefined}
		>
			<div className="acoola-row-lead">
				<span className="acoola-row-num">{item.position}</span>
				<button
					type="button"
					className="acoola-ctrl acoola-row-play"
					title={t("queue.playNow", { label: item.label })}
					aria-label={t("queue.playNow", { label: item.label })}
					disabled={isBusy || !canJump}
					onClick={() =>
						onJump(item.position)}
				>
					<PlayIcon size={14} />
				</button>
			</div>

			<div>
				<div className="acoola-row-label">
					{item.url
						? <a className="acoola-track-link" href={item.url} target="_blank" rel="noopener noreferrer" draggable={false}>{title}</a>
						: title}
				</div>
				{addedBy
					? (
						<div className="acoola-row-meta">{t("queue.addedBy", { name: addedBy })}</div>
					)
					: null}
			</div>

			<div className="acoola-row-actions">
				<button
					type="button"
					className="acoola-ctrl acoola-row-next"
					title={t("queue.playNext", { label: item.label })}
					aria-label={t("queue.playNext", { label: item.label })}
					disabled={isBusy || !canMove || item.position === 1}
					onClick={onPlayNext}
				>
					<PlayNextIcon />
				</button>
				<button
					type="button"
					className="acoola-ctrl acoola-row-remove"
					title={t("queue.removeTitle")}
					aria-label={t("queue.remove", { label: item.label })}
					disabled={isBusy || !canRemove}
					onClick={() =>
						onRemove(item.position)}
				>
					<CloseIcon />
				</button>
			</div>
		</li>
	);
};

type QueueProps = {
	queue: PlayerQueueEntry[];
	isBusy: boolean;
	canJump: boolean;
	canRemove: boolean;
	canMove: boolean;
	onMove: (id: string, beforeId: string | null) => void;
	onJump: (position: number) => void;
	onRemove: (position: number) => void;
};

const Queue = ({
	queue,
	isBusy,
	canJump,
	canRemove,
	canMove,
	onMove,
	onJump,
	onRemove
}: QueueProps) => {
	const t = usePluginT();
	const listRef = useRef<HTMLOListElement>(null);
	const pointerYRef = useRef<number | null>(null);
	const [draggedId, setDraggedId] = useState<string | null>(null);
	const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);

	const dragActive = !!draggedId && canMove && !isBusy && queue.some((item) =>
		item.id === draggedId);

	const endDrag = () => {
		pointerYRef.current = null;
		setDraggedId(null);
		setDropTarget(null);
	};

	useEffect(() => {
		if (!dragActive) {
			pointerYRef.current = null;
			setDraggedId(null);
			setDropTarget(null);

			return;
		}

		let frame = 0;
		let previous = performance.now();

		const scroll = (now: number) => {
			const list = listRef.current;
			const elapsed = Math.min(now - previous, 32) / 1000;

			previous = now;

			if (list && pointerYRef.current !== null) {
				const rect = list.getBoundingClientRect();

				list.scrollTop += queueScrollVelocity(pointerYRef.current, rect.top, rect.bottom) * elapsed;
			}

			frame = requestAnimationFrame(scroll);
		};

		frame = requestAnimationFrame(scroll);

		return () =>
			cancelAnimationFrame(frame);
	}, [dragActive]);

	const dropPosition = (event: DragEvent<HTMLOListElement>) => {
		const row = (event.target as Element).closest<HTMLElement>("[data-queue-id]");

		if (!row || !event.currentTarget.contains(row))
			return null;

		const rect = row.getBoundingClientRect();

		return { id: row.dataset.queueId!, after: event.clientY > rect.top + rect.height / 2 };
	};

	return (
		<div className="acoola-section">
			<div className="acoola-section-head">
				<span className="acoola-section-title">{t("queue.next")}</span>
				<span className="acoola-section-count">
					{t("queue.count", { count: queue.length })}
				</span>
			</div>

			<ol
				ref={listRef}
				className="acoola-list"
				aria-label={t("queue.reorderHint")}
				onDragStart={(event) => {
					const target = dropPosition(event);

					if (!canMove || isBusy || !target) {
						event.preventDefault();

						return;
					}

					event.dataTransfer.effectAllowed = "move";
					event.dataTransfer.setData("text/plain", target.id);
					setDraggedId(target.id);
				}}
				onDragOver={(event) => {
					if (!dragActive)
						return;

					event.preventDefault();
					event.dataTransfer.dropEffect = "move";
					pointerYRef.current = event.clientY;
					setDropTarget(dropPosition(event));
				}}
				onDragLeave={(event) => {
					if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
						return;

					pointerYRef.current = null;
					setDropTarget(null);
				}}
				onDragEnd={endDrag}
				onDrop={(event) => {
					event.preventDefault();

					const target = dropPosition(event);

					if (dragActive && draggedId && target && target.id !== draggedId)
						onMove(draggedId, queueDropBeforeId(queue, target.id, target.after));

					endDrag();
				}}
				onKeyDown={(event) => {
					if (!canMove || isBusy || !event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key))
						return;

					const row = (event.target as Element).closest<HTMLElement>("[data-queue-id]");

					const index = queue.findIndex((item) =>
						item.id === row?.dataset.queueId);

					const target = index + (event.key === "ArrowUp" ? -1 : 1);

					if (index < 0 || target < 0 || target >= queue.length)
						return;

					event.preventDefault();
					onMove(queue[index]!.id, event.key === "ArrowUp" ? queue[target]!.id : queue[target + 1]?.id ?? null);
				}}
			>
				{queue.map((item) =>
					(
						<QueueRow
							key={item.id}
							item={item}
							isBusy={isBusy}
							canJump={canJump}
							canRemove={canRemove}
							canMove={canMove}
							dragging={dragActive && draggedId === item.id}
							dropEdge={dragActive && dropTarget?.id === item.id && draggedId !== item.id ? dropTarget.after ? "after" : "before" : null}
							onPlayNext={() =>
								onMove(item.id, queue[0]!.id)}
							onJump={onJump}
							onRemove={onRemove}
						/>
					))}
			</ol>
		</div>
	);
};

export { Queue };
