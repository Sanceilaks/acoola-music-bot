import type { CSSProperties } from "react";

const CSS = `
.acoola-search-hint { padding: 0 14px 8px; color: #aaa; font-size: 11px; }
.acoola-results-overlay[data-slot="popover-content"] {
  z-index: 51; width: var(--radix-popover-trigger-width, 378px); padding: 8px;
  box-sizing: border-box;
  max-height: min(320px, 45dvh, var(--radix-popover-content-available-height, 45dvh));
  overflow-y: auto; overscroll-behavior: contain;
  background: #141414; color: #fff; border: 1px solid #393939; border-radius: 12px;
}
.acoola-search-status {
  display: flex; gap: 8px; align-items: center; padding: 10px; font-size: 13px; overflow-wrap: anywhere;
}
.acoola-search-result {
  display: flex; flex-direction: column; gap: 4px; width: 100%; padding: 10px;
  text-align: left; background: #242424; color: #fff; border: 0; border-radius: 6px;
  margin-bottom: 4px; cursor: pointer;
}
.acoola-search-result small { color: #aaa; }
.acoola-search-result:hover, .acoola-search-result:focus-visible { background: #383838; }
.acoola-search-result:disabled { opacity: 0.5; cursor: default; }

@property --acoola-search {
  syntax: "<color>";
  inherits: true;
  initial-value: #ffdb4d;
}
@property --acoola-search-ink {
  syntax: "<color>";
  inherits: true;
  initial-value: #000000;
}
@property --acoola-wash {
  syntax: "<color>";
  inherits: true;
  initial-value: #2a2614;
}
@property --acoola-play {
  syntax: "<color>";
  inherits: true;
  initial-value: #ffdb4d;
}

.acoola-popover {
  background: linear-gradient(180deg, var(--acoola-wash) 0%, #141414 38%, #121212 100%);
  transition: --acoola-wash 0.45s ease;
}
.acoola-panel {
  color: #fff; font-size: 13px;
  transition:
    --acoola-search 0.2s cubic-bezier(0.22, 1, 0.36, 1),
    --acoola-search-ink 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.acoola-panel *, .acoola-panel *::before, .acoola-panel *::after { box-sizing: border-box; }

.acoola-providers {
  position: relative; display: flex; gap: 6px; padding: 12px 12px 0;
}
.acoola-providers::before {
  content: ""; position: absolute; top: 12px; right: 12px; bottom: 0; left: 12px;
  border-radius: 999px; background: #242424;
}
.acoola-provider-glide {
  position: absolute; top: 12px; bottom: 0; left: 12px; z-index: 1;
  width: calc((100% - 24px - 18px) / 4);
  border-radius: 999px; background: var(--acoola-search); pointer-events: none;
  transform: translateX(calc(var(--acoola-tab, 3) * (100% + 6px)));
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.acoola-provider {
  position: relative; z-index: 2; flex: 1; min-width: 0; min-height: 32px; border: 0; border-radius: 999px;
  background: transparent; color: #fff; font: inherit; font-weight: 700;
  cursor: pointer; transition: color 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.acoola-provider-label {
  display: block; min-width: 0; padding: 0 4px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap;
}
.acoola-provider[aria-selected="true"] { color: var(--acoola-search-ink); }
.acoola-provider:disabled { opacity: 0.35; cursor: not-allowed; }
.acoola-search { display: flex; align-items: center; gap: 8px; padding: 12px; }
.acoola-search-field {
  flex: 1; display: flex; align-items: center; gap: 10px; height: 38px;
  padding: 0 14px; border-radius: 999px; background: #242424;
  transition: background 0.15s ease, box-shadow 0.15s ease;
}
.acoola-search-field:focus-within { background: #2a2a2a; box-shadow: inset 0 0 0 1px var(--acoola-search); }
.acoola-search-field svg { color: #a7a7a7; flex: none; }
.acoola-search-input {
  flex: 1; min-width: 0; border: 0; outline: 0; background: transparent;
  color: #fff; font: inherit;
}
.acoola-search-input::placeholder { color: #a7a7a7; }
.acoola-search-input:disabled { cursor: not-allowed; }

.acoola-add {
  flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  height: 38px; padding: 0 18px; border: 0; border-radius: 999px;
  background: var(--acoola-search); color: var(--acoola-search-ink); font: inherit; font-weight: 700;
  letter-spacing: 0.02em; cursor: pointer;
  transition: transform 0.1s ease, filter 0.15s ease;
}
.acoola-add:hover:not(:disabled) { filter: brightness(0.92); transform: scale(1.04); }
.acoola-add:disabled { opacity: 0.4; cursor: not-allowed; }
.acoola-spinner {
  width: 14px; height: 14px; flex: none; border: 2px solid currentColor;
  border-right-color: transparent; border-radius: 50%; animation: acoola-spin 0.7s linear infinite;
}
@keyframes acoola-spin { to { transform: rotate(360deg); } }
.acoola-toolbar-icon {
  display: block; width: 22px; height: 22px; background: currentColor;
  mask-position: center; mask-repeat: no-repeat; mask-size: contain;
  -webkit-mask-position: center; -webkit-mask-repeat: no-repeat; -webkit-mask-size: contain;
}

.acoola-hero {
  display: grid; grid-template-columns: 88px 1fr; gap: 14px;
  align-items: center; padding: 4px 16px 12px;
}
.acoola-art {
  width: 88px; height: 88px; border-radius: 8px; overflow: hidden;
  display: grid; place-items: center; background: #282828;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
}
.acoola-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
.acoola-art-fallback { color: #6a6a6a; }

.acoola-eyebrow {
  font-size: 10px; font-weight: 700; letter-spacing: 0.12em;
  text-transform: uppercase; color: var(--acoola-play);
}
.acoola-eyebrow-idle { color: #a7a7a7; }
.acoola-title {
  margin-top: 5px; font-size: 16px; font-weight: 700; line-height: 1.25;
  overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2;
  -webkit-box-orient: vertical; overflow: hidden;
}
.acoola-sub { margin-top: 3px; font-size: 12px; color: #b3b3b3; }
.acoola-track-link { color: inherit; text-decoration: none; }
.acoola-track-link:hover, .acoola-track-link:focus-visible { text-decoration: underline; }

.acoola-progress { padding: 0 16px; }
.acoola-bar-hit { padding: 8px 0; cursor: pointer; touch-action: none; }
.acoola-bar-hit[data-disabled="true"] { cursor: default; }
.acoola-bar { height: 4px; border-radius: 999px; background: #4d4d4d; overflow: hidden; }
.acoola-bar-fill {
  height: 100%; width: 0; border-radius: 999px; background: #fff;
  transition: width 1s linear, background 0.15s ease;
}
.acoola-bar-fill-scrub { transition: none; }
.acoola-panel:hover .acoola-bar-fill { background: var(--acoola-play); }
.acoola-times {
  display: flex; justify-content: space-between; margin-top: 6px;
  font-size: 11px; color: #a7a7a7; font-variant-numeric: tabular-nums;
}

.acoola-controls {
  display: flex; justify-content: center; align-items: center;
  padding: 12px 16px 16px;
}
.acoola-transport {
  display: flex; align-items: center; gap: 24px;
}
.acoola-tip { display: grid; }
.acoola-ctrl {
  display: grid; place-items: center; padding: 4px; border: 0;
  background: transparent; color: #b3b3b3; cursor: pointer;
  transition: color 0.15s ease, transform 0.1s ease;
}
.acoola-ctrl:hover:not(:disabled) { color: #fff; transform: scale(1.1); }
.acoola-ctrl:disabled { opacity: 0.35; cursor: not-allowed; }
.acoola-mode[aria-pressed="true"], .acoola-mode[aria-pressed="true"]:hover:not(:disabled) { color: var(--acoola-play); }
.acoola-ctrl-main {
  width: 48px; height: 48px; padding: 0; border-radius: 50%;
  background: #fff; color: #000;
}
.acoola-ctrl-main:hover:not(:disabled) { color: #000; transform: scale(1.06); }
.acoola-ctrl-main:disabled { background: #535353; color: #1a1a1a; }

.acoola-section { border-top: 1px solid #242424; padding: 12px 8px 10px; }
.acoola-section-head {
  display: flex; align-items: baseline; justify-content: space-between;
  gap: 8px; padding: 0 8px 8px;
}
.acoola-section-title {
  font-size: 11px; font-weight: 700; letter-spacing: 0.1em;
  text-transform: uppercase; color: #b3b3b3;
}
.acoola-section-count { font-size: 11px; color: #a7a7a7; }

.acoola-list { list-style: none; margin: 0; padding: 0; max-height: 216px; overflow-y: auto; }
.acoola-list::-webkit-scrollbar { width: 8px; }
.acoola-list::-webkit-scrollbar-track { background: transparent; }
.acoola-list::-webkit-scrollbar-thumb { background: #4d4d4d; border-radius: 4px; }
.acoola-list::-webkit-scrollbar-thumb:hover { background: #6a6a6a; }

.acoola-row {
  display: grid; grid-template-columns: 24px 1fr auto; gap: 10px;
  align-items: center; padding: 7px 8px; border-radius: 6px;
  transition: background 0.15s ease;
}
.acoola-row:hover, .acoola-row:focus-within { background: #1f1f1f; }
.acoola-row-lead { display: grid; place-items: center; height: 20px; }
.acoola-row-num { font-size: 12px; color: #a7a7a7; font-variant-numeric: tabular-nums; }
.acoola-row:hover .acoola-row-num, .acoola-row:focus-within .acoola-row-num { display: none; }
.acoola-row-play { display: none; }
.acoola-row:hover .acoola-row-play, .acoola-row:focus-within .acoola-row-play { display: grid; }
.acoola-row-label {
  min-width: 0; font-size: 13px; line-height: 1.3; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  overflow: hidden;
}
.acoola-row-meta { margin-top: 2px; font-size: 11px; color: #a7a7a7; }
.acoola-row-provider { display: inline-flex; vertical-align: text-bottom; margin-right: 6px; }
.acoola-provider-icon { display: inline-block; flex-shrink: 0; background-color: currentColor; mask: no-repeat center / contain; -webkit-mask: no-repeat center / contain; }
.acoola-row-actions {
  display: flex; align-items: center; gap: 4px;
  opacity: 0; visibility: hidden; pointer-events: none; transition: opacity 0.15s ease;
}
.acoola-row:hover .acoola-row-actions,
.acoola-row:focus-within .acoola-row-actions { opacity: 1; visibility: visible; pointer-events: auto; }
.acoola-row[draggable="true"] { cursor: grab; }
.acoola-row[data-dragging="true"] { opacity: 0.4; }
.acoola-row[data-drop-edge="before"] { box-shadow: inset 0 2px var(--acoola-play); }
.acoola-row[data-drop-edge="after"] { box-shadow: inset 0 -2px var(--acoola-play); }

.acoola-note { padding: 0 16px 12px; font-size: 12px; color: #f5a3a3; overflow-wrap: anywhere; }
.acoola-empty { padding: 6px 16px 8px; font-size: 12px; color: #a7a7a7; text-align: center; }

.acoola-credit { padding: 4px 12px 14px; text-align: center; }
.acoola-madeby {
  font-size: 46px; font-weight: 900; line-height: 0.95; letter-spacing: 0.02em;
  background-image: linear-gradient(
    90deg,
    #ff2a2a, #ff9a00, #ffe600, #39ff14, #00f0ff, #3d6bff, #c000ff, #ff2a2a
  );
  background-size: 220% 100%;
  -webkit-background-clip: text; background-clip: text; color: transparent;
  animation: acoola-rgb 2.2s linear infinite;
}
.acoola-god {
  display: block; width: 100%; height: auto; margin-top: 8px; border-radius: 10px;
}
@keyframes acoola-rgb {
  from { background-position: 0% 50%; }
  to { background-position: 220% 50%; }
}

.acoola-dot {
  position: absolute; right: 6px; top: 6px; width: 7px; height: 7px;
  border-radius: 50%; background: var(--acoola-play);
  animation: acoola-pulse 1.8s ease-in-out infinite;
}
@keyframes acoola-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }

@media (prefers-reduced-motion: reduce) {
  .acoola-popover, .acoola-dot, .acoola-panel, .acoola-panel *, .acoola-panel *::before, .acoola-panel *::after {
    animation-duration: 0.01ms !important; transition-duration: 0.01ms !important;
  }
}
.acoola-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); border: 0; }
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
	background: "linear-gradient(180deg, var(--acoola-wash, #2a2614) 0%, #141414 38%, #121212 100%)",
	maxHeight: "var(--radix-popover-content-available-height, calc(100dvh - 20px))",
	overflowY: "auto"
};

export { panelStyle };
