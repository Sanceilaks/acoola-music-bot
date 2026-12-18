import type { CSSProperties } from "react";

const CSS = `
.akoola-search-hint { padding: 0 14px 8px; color: #aaa; font-size: 11px; }
.akoola-results-overlay[data-slot="popover-content"] {
  z-index: 51; width: var(--radix-popover-trigger-width, 378px); padding: 8px;
  box-sizing: border-box;
  max-height: min(320px, 45dvh, var(--radix-popover-content-available-height, 45dvh));
  overflow-y: auto; overscroll-behavior: contain;
  background: #141414; color: #fff; border: 1px solid #393939; border-radius: 12px;
}
.akoola-search-status {
  display: flex; gap: 8px; align-items: center; padding: 10px; font-size: 13px; overflow-wrap: anywhere;
}
.akoola-search-result {
  display: flex; flex-direction: column; gap: 4px; width: 100%; padding: 10px;
  text-align: left; background: #242424; color: #fff; border: 0; border-radius: 6px;
  margin-bottom: 4px; cursor: pointer;
}
.akoola-search-result small { color: #aaa; }
.akoola-search-result:hover, .akoola-search-result:focus-visible { background: #383838; }
.akoola-search-result:disabled { opacity: 0.5; cursor: default; }

@property --akoola-search {
  syntax: "<color>";
  inherits: true;
  initial-value: #ffdb4d;
}
@property --akoola-search-ink {
  syntax: "<color>";
  inherits: true;
  initial-value: #000000;
}
@property --akoola-wash {
  syntax: "<color>";
  inherits: true;
  initial-value: #2a2614;
}
@property --akoola-play {
  syntax: "<color>";
  inherits: true;
  initial-value: #ffdb4d;
}

.akoola-popover {
  background: linear-gradient(180deg, var(--akoola-wash) 0%, #141414 38%, #121212 100%);
  transition: --akoola-wash 0.45s ease;
}
.akoola-panel {
  color: #fff; font-size: 13px;
  transition:
    --akoola-search 0.2s cubic-bezier(0.22, 1, 0.36, 1),
    --akoola-search-ink 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.akoola-panel *, .akoola-panel *::before, .akoola-panel *::after { box-sizing: border-box; }

.akoola-providers {
  position: relative; display: flex; gap: 6px; padding: 12px 12px 0;
}
.akoola-providers::before {
  content: ""; position: absolute; top: 12px; right: 12px; bottom: 0; left: 12px;
  border-radius: 999px; background: #242424;
}
.akoola-provider-glide {
  position: absolute; top: 12px; bottom: 0; left: 12px; z-index: 1;
  width: calc((100% - 24px - 18px) / 4);
  border-radius: 999px; background: var(--akoola-search); pointer-events: none;
  transform: translateX(calc(var(--akoola-tab, 3) * (100% + 6px)));
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.akoola-provider {
  position: relative; z-index: 2; flex: 1; min-width: 0; min-height: 32px; border: 0; border-radius: 999px;
  background: transparent; color: #fff; font: inherit; font-weight: 700;
  cursor: pointer; transition: color 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.akoola-provider-label {
  display: block; min-width: 0; padding: 0 4px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap;
}
.akoola-provider[aria-selected="true"] { color: var(--akoola-search-ink); }
.akoola-provider:disabled { opacity: 0.35; cursor: not-allowed; }
.akoola-search { display: flex; align-items: center; gap: 8px; padding: 12px; }
.akoola-search-field {
  flex: 1; display: flex; align-items: center; gap: 10px; height: 38px;
  padding: 0 14px; border-radius: 999px; background: #242424;
  transition: background 0.15s ease, box-shadow 0.15s ease;
}
.akoola-search-field:focus-within { background: #2a2a2a; box-shadow: inset 0 0 0 1px var(--akoola-search); }
.akoola-search-field svg { color: #a7a7a7; flex: none; }
.akoola-search-input {
  flex: 1; min-width: 0; border: 0; outline: 0; background: transparent;
  color: #fff; font: inherit;
}
.akoola-search-input::placeholder { color: #a7a7a7; }
.akoola-search-input:disabled { cursor: not-allowed; }

.akoola-add {
  flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  height: 38px; padding: 0 18px; border: 0; border-radius: 999px;
  background: var(--akoola-search); color: var(--akoola-search-ink); font: inherit; font-weight: 700;
  letter-spacing: 0.02em; cursor: pointer;
  transition: transform 0.1s ease, filter 0.15s ease;
}
.akoola-add:hover:not(:disabled) { filter: brightness(0.92); transform: scale(1.04); }
.akoola-add:disabled { opacity: 0.4; cursor: not-allowed; }
.akoola-spinner {
  width: 14px; height: 14px; flex: none; border: 2px solid currentColor;
  border-right-color: transparent; border-radius: 50%; animation: akoola-spin 0.7s linear infinite;
}
@keyframes akoola-spin { to { transform: rotate(360deg); } }
.akoola-toolbar-icon {
  display: block; width: 22px; height: 22px; background: currentColor;
  mask-position: center; mask-repeat: no-repeat; mask-size: contain;
  -webkit-mask-position: center; -webkit-mask-repeat: no-repeat; -webkit-mask-size: contain;
}

.akoola-hero {
  display: grid; grid-template-columns: 88px 1fr; gap: 14px;
  align-items: center; padding: 4px 16px 12px;
}
.akoola-art {
  width: 88px; height: 88px; border-radius: 8px; overflow: hidden;
  display: grid; place-items: center; background: #282828;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
}
.akoola-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
.akoola-art-fallback { color: #6a6a6a; }

.akoola-eyebrow {
  font-size: 10px; font-weight: 700; letter-spacing: 0.12em;
  text-transform: uppercase; color: var(--akoola-play);
}
.akoola-eyebrow-idle { color: #a7a7a7; }
.akoola-title {
  margin-top: 5px; font-size: 16px; font-weight: 700; line-height: 1.25;
  overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2;
  -webkit-box-orient: vertical; overflow: hidden;
}
.akoola-sub { margin-top: 3px; font-size: 12px; color: #b3b3b3; }
.akoola-track-link { color: inherit; text-decoration: none; }
.akoola-track-link:hover, .akoola-track-link:focus-visible { text-decoration: underline; }

.akoola-progress { padding: 0 16px; }
.akoola-bar-hit { padding: 8px 0; cursor: pointer; touch-action: none; }
.akoola-bar-hit[data-disabled="true"] { cursor: default; }
.akoola-bar { height: 4px; border-radius: 999px; background: #4d4d4d; overflow: hidden; }
.akoola-bar-fill {
  height: 100%; width: 0; border-radius: 999px; background: #fff;
  transition: width 1s linear, background 0.15s ease;
}
.akoola-bar-fill-scrub { transition: none; }
.akoola-panel:hover .akoola-bar-fill { background: var(--akoola-play); }
.akoola-times {
  display: flex; justify-content: space-between; margin-top: 6px;
  font-size: 11px; color: #a7a7a7; font-variant-numeric: tabular-nums;
}

.akoola-controls {
  display: flex; justify-content: center; align-items: center;
  padding: 12px 16px 16px;
}
.akoola-transport {
  display: flex; align-items: center; gap: 24px;
}
.akoola-tip { display: grid; }
.akoola-ctrl {
  display: grid; place-items: center; padding: 4px; border: 0;
  background: transparent; color: #b3b3b3; cursor: pointer;
  transition: color 0.15s ease, transform 0.1s ease;
}
.akoola-ctrl:hover:not(:disabled) { color: #fff; transform: scale(1.1); }
.akoola-ctrl:disabled { opacity: 0.35; cursor: not-allowed; }
.akoola-mode[aria-pressed="true"], .akoola-mode[aria-pressed="true"]:hover:not(:disabled) { color: var(--akoola-play); }
.akoola-ctrl-main {
  width: 48px; height: 48px; padding: 0; border-radius: 50%;
  background: #fff; color: #000;
}
.akoola-ctrl-main:hover:not(:disabled) { color: #000; transform: scale(1.06); }
.akoola-ctrl-main:disabled { background: #535353; color: #1a1a1a; }

.akoola-section { border-top: 1px solid #242424; padding: 12px 8px 10px; }
.akoola-section-head {
  display: flex; align-items: baseline; justify-content: space-between;
  gap: 8px; padding: 0 8px 8px;
}
.akoola-section-title {
  font-size: 11px; font-weight: 700; letter-spacing: 0.1em;
  text-transform: uppercase; color: #b3b3b3;
}
.akoola-section-count { font-size: 11px; color: #a7a7a7; }

.akoola-list { list-style: none; margin: 0; padding: 0; max-height: 216px; overflow-y: auto; }
.akoola-list::-webkit-scrollbar { width: 8px; }
.akoola-list::-webkit-scrollbar-track { background: transparent; }
.akoola-list::-webkit-scrollbar-thumb { background: #4d4d4d; border-radius: 4px; }
.akoola-list::-webkit-scrollbar-thumb:hover { background: #6a6a6a; }

.akoola-row {
  display: grid; grid-template-columns: 24px 1fr auto; gap: 10px;
  align-items: center; padding: 7px 8px; border-radius: 6px;
  transition: background 0.15s ease;
}
.akoola-row:hover, .akoola-row:focus-within { background: #1f1f1f; }
.akoola-row-lead { display: grid; place-items: center; height: 20px; }
.akoola-row-num { font-size: 12px; color: #a7a7a7; font-variant-numeric: tabular-nums; }
.akoola-row:hover .akoola-row-num, .akoola-row:focus-within .akoola-row-num { display: none; }
.akoola-row-play { display: none; }
.akoola-row:hover .akoola-row-play, .akoola-row:focus-within .akoola-row-play { display: grid; }
.akoola-row-label {
  min-width: 0; font-size: 13px; line-height: 1.3; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  overflow: hidden;
}
.akoola-row-meta { margin-top: 2px; font-size: 11px; color: #a7a7a7; }
.akoola-row-provider { display: inline-flex; vertical-align: text-bottom; margin-right: 6px; }
.akoola-provider-icon { display: inline-block; flex-shrink: 0; background-color: currentColor; mask: no-repeat center / contain; -webkit-mask: no-repeat center / contain; }
.akoola-row-actions {
  display: flex; align-items: center; gap: 4px;
  opacity: 0; visibility: hidden; pointer-events: none; transition: opacity 0.15s ease;
}
.akoola-row:hover .akoola-row-actions,
.akoola-row:focus-within .akoola-row-actions { opacity: 1; visibility: visible; pointer-events: auto; }
.akoola-row[draggable="true"] { cursor: grab; }
.akoola-row[data-dragging="true"] { opacity: 0.4; }
.akoola-row[data-drop-edge="before"] { box-shadow: inset 0 2px var(--akoola-play); }
.akoola-row[data-drop-edge="after"] { box-shadow: inset 0 -2px var(--akoola-play); }

.akoola-note { padding: 0 16px 12px; font-size: 12px; color: #f5a3a3; overflow-wrap: anywhere; }
.akoola-empty { padding: 6px 16px 8px; font-size: 12px; color: #a7a7a7; text-align: center; }

.akoola-credit { padding: 4px 12px 14px; text-align: center; }
.akoola-madeby {
  font-size: 46px; font-weight: 900; line-height: 0.95; letter-spacing: 0.02em;
  background-image: linear-gradient(
    90deg,
    #ff2a2a, #ff9a00, #ffe600, #39ff14, #00f0ff, #3d6bff, #c000ff, #ff2a2a
  );
  background-size: 220% 100%;
  -webkit-background-clip: text; background-clip: text; color: transparent;
  animation: akoola-rgb 2.2s linear infinite;
}
.akoola-god {
  display: block; width: 100%; height: auto; margin-top: 8px; border-radius: 10px;
}
@keyframes akoola-rgb {
  from { background-position: 0% 50%; }
  to { background-position: 220% 50%; }
}

.akoola-dot {
  position: absolute; right: 6px; top: 6px; width: 7px; height: 7px;
  border-radius: 50%; background: var(--akoola-play);
  animation: akoola-pulse 1.8s ease-in-out infinite;
}
@keyframes akoola-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }

@media (prefers-reduced-motion: reduce) {
  .akoola-popover, .akoola-dot, .akoola-panel, .akoola-panel *, .akoola-panel *::before, .akoola-panel *::after {
    animation-duration: 0.01ms !important; transition-duration: 0.01ms !important;
  }
}
.akoola-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); border: 0; }
`;

const STYLE_ID = "yandex-music-player-styles";

if (typeof document !== "undefined" && !document.getElementById(STYLE_ID)) {
	const element = document.createElement("style");

	element.id = STYLE_ID;
	element.textContent = CSS;

	document.head.append(element);
}

const panelStyle: CSSProperties = {
	width: "min(380px, calc(100vw - 20px))",
	padding: 0,
	border: "1px solid #2a2a2a",
	borderRadius: 14,
	background: "linear-gradient(180deg, var(--akoola-wash, #2a2614) 0%, #141414 38%, #121212 100%)",
	maxHeight: "var(--radix-popover-content-available-height, calc(100dvh - 20px))",
	overflowY: "auto"
};

export { panelStyle };
