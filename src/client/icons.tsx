import type { ReactNode } from "react";
import type { MusicSourceId } from "../contract";

type IconProps = {
	size?: number;
};

type LucideIconProps = IconProps & {
	children: ReactNode;
	fill?: string;
};

const Icon = ({ size = 16, fill = "none", children }: LucideIconProps) =>
	(
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill={fill}
			stroke="currentColor"
			strokeWidth={2}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			{children}
		</svg>
	);

const NoteIcon = ({ size = 20 }: IconProps) =>
	(
		<Icon size={size}>
			<path d="M9 18V5l12-2v13" />
			<circle cx="6" cy="18" r="3" />
			<circle cx="18" cy="16" r="3" />
		</Icon>
	);

const SearchIcon = ({ size = 16 }: IconProps) =>
	(
		<Icon size={size}>
			<path d="m21 21-4.34-4.34" />
			<circle cx="11" cy="11" r="8" />
		</Icon>
	);

const PlayIcon = ({ size = 20 }: IconProps) =>
	(
		<Icon size={size} fill="currentColor">
			<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z" />
		</Icon>
	);

const PauseIcon = ({ size = 20 }: IconProps) =>
	(
		<Icon size={size} fill="currentColor">
			<rect x="5" y="4" width="4" height="16" rx="1" />
			<rect x="15" y="4" width="4" height="16" rx="1" />
		</Icon>
	);

const StopIcon = ({ size = 18 }: IconProps) =>
	(
		<Icon size={size} fill="currentColor">
			<rect width="18" height="18" x="3" y="3" rx="2" />
		</Icon>
	);

const SkipIcon = ({ size = 18 }: IconProps) =>
	(
		<Icon size={size} fill="currentColor">
			<path d="M21 4v16" />
			<path d="M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z" />
		</Icon>
	);

const CloseIcon = ({ size = 14 }: IconProps) =>
	(
		<Icon size={size}>
			<path d="M18 6 6 18" />
			<path d="m6 6 12 12" />
		</Icon>
	);

const PlayNextIcon = ({ size = 16 }: IconProps) =>
	(
		<Icon size={size}>
			<path d="M4 3h16M12 21V7m-5 5 5-5 5 5" />
		</Icon>
	);

const ShuffleIcon = ({ size = 20 }: IconProps) =>
	(
		<Icon size={size}>
			<path d="M3 5h3c5 0 7 14 12 14h3m-4-4 4 4-4 4M3 19h3c2 0 3-2 4-4m4-6c1-2 2-4 4-4h3m-4-4 4 4-4 4" />
		</Icon>
	);

const RepeatIcon = ({ size = 20, single = false }: IconProps & { single?: boolean }) =>
	(
		<Icon size={size}>
			<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-3v4a3 3 0 0 1-3 3H3" />
			{single && <path d="m10 11 2-1v5m-2 0h4" />}
		</Icon>
	);

const ProviderIcon = ({ provider, size = 16 }: IconProps & { provider: MusicSourceId }) =>
	(
		<svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
			{provider === "youtube" && (
				<>
					<rect x="1" y="4" width="22" height="16" rx="5" />
					<path d="m10 8 6 4-6 4z" fill="#fff" />
				</>
			)}
			{provider === "spotify" && (
				<>
					<circle cx="12" cy="12" r="11" />
					<g fill="none" stroke="#000" strokeLinecap="round">
						<path d="M5.5 9c4.5-1.6 9.5-1.1 13 1" strokeWidth="2" />
						<path d="M6.5 12.5c3.7-1.2 7.8-.8 10.8.9" strokeWidth="1.7" />
						<path d="M7.5 16c2.8-.8 5.9-.5 8.3.8" strokeWidth="1.5" />
					</g>
				</>
			)}
			{provider === "soundcloud" && (
				<>
					<path d="M11 7a6 6 0 0 1 11 4 3.5 3.5 0 0 1-1.5 6.7H11z" />
					<path d="M2 12v4m3-6v7m3-9v9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
				</>
			)}
			{provider === "yandex" && (
				<path d="m12 0 1.8 7.6L20.5 3l-4.1 7 7.6 2-7.6 1.8 4.1 7-6.7-4.4L12 24l-1.8-7.6L3 21l4.6-7.2L0 12l7.6-2L3 3l7.2 4.6z" />
			)}
		</svg>
	);

export { CloseIcon, NoteIcon, PauseIcon, PlayIcon, PlayNextIcon, ProviderIcon, RepeatIcon, SearchIcon, ShuffleIcon, SkipIcon, StopIcon };
