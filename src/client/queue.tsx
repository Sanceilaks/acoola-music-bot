import type { PlayerQueueEntry } from "../contract";
import { providerById } from "./providers";
import { usePluginT } from "./i18n";
import { CloseIcon, PlayIcon, ProviderIcon } from "./icons";
import { useUserName } from "./store";

type QueueRowProps = {
	item: PlayerQueueEntry;
	isBusy: boolean;
	canJump: boolean;
	canRemove: boolean;
	onJump: (position: number) => void;
	onRemove: (position: number) => void;
};

const QueueRow = ({
	item,
	isBusy,
	canJump,
	canRemove,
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
		<li className="acoola-row">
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
						? <a className="acoola-track-link" href={item.url} target="_blank" rel="noopener noreferrer">{title}</a>
						: title}
				</div>
				{addedBy
					? (
						<div className="acoola-row-meta">{t("queue.addedBy", { name: addedBy })}</div>
					)
					: null}
			</div>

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
		</li>
	);
};

type QueueProps = {
	queue: PlayerQueueEntry[];
	isBusy: boolean;
	canJump: boolean;
	canRemove: boolean;
	onJump: (position: number) => void;
	onRemove: (position: number) => void;
};

const Queue = ({
	queue,
	isBusy,
	canJump,
	canRemove,
	onJump,
	onRemove
}: QueueProps) => {
	const t = usePluginT();

	return (
		<div className="acoola-section">
			<div className="acoola-section-head">
				<span className="acoola-section-title">{t("queue.next")}</span>
				<span className="acoola-section-count">
					{t("queue.count", { count: queue.length })}
				</span>
			</div>

			<ol className="acoola-list">
				{queue.map((item) =>
					(
						<QueueRow
							key={`${item.position}-${item.label}`}
							item={item}
							isBusy={isBusy}
							canJump={canJump}
							canRemove={canRemove}
							onJump={onJump}
							onRemove={onRemove}
						/>
					))}
			</ol>
		</div>
	);
};

export { Queue };
