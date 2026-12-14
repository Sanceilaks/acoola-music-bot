import type { CSSProperties } from "react";

const CSS = `
@property --ym-search {
  syntax: "<color>";
  inherits: true;
  initial-value: #ffdb4d;
}
@property --ym-search-ink {
  syntax: "<color>";
  inherits: true;
  initial-value: #000000;
}
@property --ym-wash {
  syntax: "<color>";
  inherits: true;
  initial-value: #2a2614;
}
@property --ym-play {
  syntax: "<color>";
  inherits: true;
  initial-value: #ffdb4d;
}

.ym-popover {
  background: linear-gradient(180deg, var(--ym-wash) 0%, #141414 38%, #121212 100%);
  transition: --ym-wash 0.45s ease;
}
.ym-panel {
  color: #fff; font-size: 13px;
  transition:
    --ym-search 0.2s cubic-bezier(0.22, 1, 0.36, 1),
    --ym-search-ink 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.ym-panel *, .ym-panel *::before, .ym-panel *::after { box-sizing: border-box; }

.ym-providers {
  position: relative; display: flex; gap: 6px; padding: 12px 12px 0;
}
.ym-providers::before {
  content: ""; position: absolute; top: 12px; right: 12px; bottom: 0; left: 12px;
  border-radius: 999px; background: #242424;
}
.ym-provider-glide {
  position: absolute; top: 12px; bottom: 0; left: 12px; z-index: 1;
  width: calc((100% - 24px - 18px) / 4);
  border-radius: 999px; background: var(--ym-search); pointer-events: none;
  transform: translateX(calc(var(--ym-tab, 3) * (100% + 6px)));
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.ym-provider {
  position: relative; z-index: 2; flex: 1; min-width: 0; min-height: 32px; border: 0; border-radius: 999px;
  background: transparent; color: #fff; font: inherit; font-weight: 700;
  cursor: pointer; transition: color 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.ym-provider-label {
  display: block; min-width: 0; padding: 0 4px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap;
}
.ym-provider[aria-selected="true"] { color: var(--ym-search-ink); }
.ym-provider:disabled { opacity: 0.35; cursor: not-allowed; }
.ym-search { display: flex; align-items: center; gap: 8px; padding: 12px; }
.ym-search-field {
  flex: 1; display: flex; align-items: center; gap: 10px; height: 38px;
  padding: 0 14px; border-radius: 999px; background: #242424;
  transition: background 0.15s ease, box-shadow 0.15s ease;
}
.ym-search-field:focus-within { background: #2a2a2a; box-shadow: inset 0 0 0 1px var(--ym-search); }
.ym-search-field svg { color: #a7a7a7; flex: none; }
.ym-search-input {
  flex: 1; min-width: 0; border: 0; outline: 0; background: transparent;
  color: #fff; font: inherit;
}
.ym-search-input::placeholder { color: #a7a7a7; }
.ym-search-input:disabled { cursor: not-allowed; }

.ym-add {
  flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  height: 38px; padding: 0 18px; border: 0; border-radius: 999px;
  background: var(--ym-search); color: var(--ym-search-ink); font: inherit; font-weight: 700;
  letter-spacing: 0.02em; cursor: pointer;
  transition: transform 0.1s ease, filter 0.15s ease;
}
.ym-add:hover:not(:disabled) { filter: brightness(0.92); transform: scale(1.04); }
.ym-add:disabled { opacity: 0.4; cursor: not-allowed; }
.ym-spinner {
  width: 14px; height: 14px; flex: none; border: 2px solid currentColor;
  border-right-color: transparent; border-radius: 50%; animation: ym-spin 0.7s linear infinite;
}
@keyframes ym-spin { to { transform: rotate(360deg); } }
.ym-toolbar-icon {
  display: block; width: 22px; height: 22px; background: currentColor;
  mask-position: center; mask-repeat: no-repeat; mask-size: contain;
  -webkit-mask-position: center; -webkit-mask-repeat: no-repeat; -webkit-mask-size: contain;
}

.ym-hero {
  display: grid; grid-template-columns: 88px 1fr; gap: 14px;
  align-items: center; padding: 4px 16px 12px;
}
.ym-art {
  width: 88px; height: 88px; border-radius: 8px; overflow: hidden;
  display: grid; place-items: center; background: #282828;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
}
.ym-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
.ym-art-fallback { color: #6a6a6a; }

.ym-eyebrow {
  font-size: 10px; font-weight: 700; letter-spacing: 0.12em;
  text-transform: uppercase; color: var(--ym-play);
}
.ym-eyebrow-idle { color: #a7a7a7; }
.ym-title {
  margin-top: 5px; font-size: 16px; font-weight: 700; line-height: 1.25;
  overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2;
  -webkit-box-orient: vertical; overflow: hidden;
}
.ym-sub { margin-top: 3px; font-size: 12px; color: #b3b3b3; }

.ym-progress { padding: 0 16px; }
.ym-bar-hit { padding: 8px 0; cursor: pointer; touch-action: none; }
.ym-bar-hit[data-disabled="true"] { cursor: default; }
.ym-bar { height: 4px; border-radius: 999px; background: #4d4d4d; overflow: hidden; }
.ym-bar-fill {
  height: 100%; width: 0; border-radius: 999px; background: #fff;
  transition: width 1s linear, background 0.15s ease;
}
.ym-bar-fill-scrub { transition: none; }
.ym-panel:hover .ym-bar-fill { background: var(--ym-play); }
.ym-times {
  display: flex; justify-content: space-between; margin-top: 6px;
  font-size: 11px; color: #a7a7a7; font-variant-numeric: tabular-nums;
}

.ym-controls {
  display: flex; justify-content: center; align-items: center;
  padding: 12px 16px 16px;
}
.ym-transport {
  display: flex; align-items: center; gap: 24px;
}
.ym-tip { display: grid; }
.ym-ctrl {
  display: grid; place-items: center; padding: 4px; border: 0;
  background: transparent; color: #b3b3b3; cursor: pointer;
  transition: color 0.15s ease, transform 0.1s ease;
}
.ym-ctrl:hover:not(:disabled) { color: #fff; transform: scale(1.1); }
.ym-ctrl:disabled { opacity: 0.35; cursor: not-allowed; }
.ym-ctrl-main {
  width: 48px; height: 48px; padding: 0; border-radius: 50%;
  background: #fff; color: #000;
}
.ym-ctrl-main:hover:not(:disabled) { color: #000; transform: scale(1.06); }
.ym-ctrl-main:disabled { background: #535353; color: #1a1a1a; }

.ym-section { border-top: 1px solid #242424; padding: 12px 8px 10px; }
.ym-section-head {
  display: flex; align-items: baseline; justify-content: space-between;
  gap: 8px; padding: 0 8px 8px;
}
.ym-section-title {
  font-size: 11px; font-weight: 700; letter-spacing: 0.1em;
  text-transform: uppercase; color: #b3b3b3;
}
.ym-section-count { font-size: 11px; color: #a7a7a7; }

.ym-list { list-style: none; margin: 0; padding: 0; max-height: 216px; overflow-y: auto; }
.ym-list::-webkit-scrollbar { width: 8px; }
.ym-list::-webkit-scrollbar-track { background: transparent; }
.ym-list::-webkit-scrollbar-thumb { background: #4d4d4d; border-radius: 4px; }
.ym-list::-webkit-scrollbar-thumb:hover { background: #6a6a6a; }

.ym-row {
  display: grid; grid-template-columns: 24px 1fr auto; gap: 10px;
  align-items: center; padding: 7px 8px; border-radius: 6px;
  transition: background 0.15s ease;
}
.ym-row:hover, .ym-row:focus-within { background: #1f1f1f; }
.ym-row-lead { display: grid; place-items: center; height: 20px; }
.ym-row-num { font-size: 12px; color: #a7a7a7; font-variant-numeric: tabular-nums; }
.ym-row:hover .ym-row-num, .ym-row:focus-within .ym-row-num { display: none; }
.ym-row-play { display: none; }
.ym-row:hover .ym-row-play, .ym-row:focus-within .ym-row-play { display: grid; }
.ym-row-label {
  min-width: 0; font-size: 13px; line-height: 1.3; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  overflow: hidden;
}
.ym-row-meta { margin-top: 2px; font-size: 11px; color: #a7a7a7; }
.ym-row-remove { opacity: 0; transition: opacity 0.15s ease, color 0.15s ease; }
.ym-row:hover .ym-row-remove, .ym-row:focus-within .ym-row-remove { opacity: 1; }
.ym-row-remove:focus-visible { opacity: 1; }

.ym-note { padding: 0 16px 12px; font-size: 12px; color: #f5a3a3; overflow-wrap: anywhere; }
.ym-empty { padding: 6px 16px 8px; font-size: 12px; color: #a7a7a7; text-align: center; }

.ym-credit { padding: 4px 12px 14px; text-align: center; }
.ym-madeby {
  font-size: 46px; font-weight: 900; line-height: 0.95; letter-spacing: 0.02em;
  background-image: linear-gradient(
    90deg,
    #ff2a2a, #ff9a00, #ffe600, #39ff14, #00f0ff, #3d6bff, #c000ff, #ff2a2a
  );
  background-size: 220% 100%;
  -webkit-background-clip: text; background-clip: text; color: transparent;
  animation: ym-rgb 2.2s linear infinite;
}
.ym-god {
  display: block; width: 100%; height: auto; margin-top: 8px; border-radius: 10px;
}
@keyframes ym-rgb {
  from { background-position: 0% 50%; }
  to { background-position: 220% 50%; }
}

.ym-dot {
  position: absolute; right: 6px; top: 6px; width: 7px; height: 7px;
  border-radius: 50%; background: var(--ym-play);
  animation: ym-pulse 1.8s ease-in-out infinite;
}
@keyframes ym-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }

@media (prefers-reduced-motion: reduce) {
  .ym-popover, .ym-dot, .ym-panel, .ym-panel *, .ym-panel *::before, .ym-panel *::after {
    animation-duration: 0.01ms !important; transition-duration: 0.01ms !important;
  }
}
.ym-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); border: 0; }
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
  background: "linear-gradient(180deg, var(--ym-wash, #2a2614) 0%, #141414 38%, #121212 100%)",
  overflow: "hidden",
};

export { panelStyle };
