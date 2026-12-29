import type {
  CardWidthPreference,
  DisplaySettings,
  FontSizePreference,
  ThemePreference,
} from '../../shared/types';

const HOST_ID = 'aside-host';

export type ThemeMode = 'light' | 'dark';

function parseRgbLuminance(color: string): number | null {
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(
    color,
  );
  if (!match) return null;
  const alpha = match[4] !== undefined ? parseFloat(match[4]) : 1;
  if (alpha === 0) return null;

  const r = parseInt(match[1]!, 10) / 255;
  const g = parseInt(match[2]!, 10) / 255;
  const b = parseInt(match[3]!, 10) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function detectGeminiTheme(): ThemeMode {
  const candidates = [document.body, document.documentElement];
  for (const el of candidates) {
    if (!el) continue;
    const bg = window.getComputedStyle(el).backgroundColor;
    const lum = parseRgbLuminance(bg);
    if (lum !== null) {
      return lum < 0.45 ? 'dark' : 'light';
    }
  }
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

const SHADOW_STYLES = `
:host {
  all: initial;
  font-family: 'Google Sans', 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--git-text);
}

*, *::before, *::after {
  box-sizing: border-box;
}

.git-root {
  --git-bg: #ffffff;
  --git-surface: #f8fafc;
  --git-surface-2: #f1f5f9;
  --git-text: #1f2937;
  --git-text-muted: #64748b;
  --git-border: #e2e8f0;
  --git-accent: #d97706;
  --git-accent-hover: #b45309;
  --git-accent-soft: rgba(245, 158, 11, 0.14);
  --git-user-bg: #eff6ff;
  --git-user-text: #1e3a8a;
  --git-code-bg: #f1f5f9;
  --git-danger: #dc2626;
  --git-danger-soft: rgba(220, 38, 38, 0.1);
  --git-success: #16a34a;
  --git-shadow: 0 10px 30px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.08);
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483640;
}

.git-root[data-theme="dark"] {
  --git-bg: #1e1f20;
  --git-surface: #282a2c;
  --git-surface-2: #333537;
  --git-text: #e3e3e3;
  --git-text-muted: #9aa0a6;
  --git-border: #3c4043;
  --git-accent: #f59e0b;
  --git-accent-hover: #fbbf24;
  --git-accent-soft: rgba(245, 158, 11, 0.18);
  --git-user-bg: #1f2d42;
  --git-user-text: #dbeafe;
  --git-code-bg: #131314;
  --git-danger: #f87171;
  --git-danger-soft: rgba(248, 113, 113, 0.16);
  --git-success: #4ade80;
  --git-shadow: 0 12px 32px rgba(0, 0, 0, 0.5), 0 2px 8px rgba(0, 0, 0, 0.35);
}

/* Selection Pill */
.git-pill {
  position: fixed;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--git-border);
  background: var(--git-bg);
  color: var(--git-text);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: var(--git-shadow);
  transition: transform 0.12s ease, background-color 0.12s ease, border-color 0.12s ease;
  user-select: none;
  z-index: 2147483642;
}

.git-pill:hover {
  background: var(--git-surface);
  border-color: var(--git-accent);
  transform: translateY(-1px);
}

.git-pill-icon {
  color: var(--git-accent);
  display: inline-flex;
  align-items: center;
}

.git-pill-kbd {
  font-size: 10.5px;
  color: var(--git-text-muted);
  background: var(--git-surface-2);
  padding: 1px 5px;
  border-radius: 4px;
}

/* Thread Card */
.git-card {
  position: fixed;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  width: 356px;
  max-width: 92vw;
  max-height: calc(100vh - 24px);
  background: var(--git-bg);
  color: var(--git-text);
  border: 1px solid var(--git-border);
  border-radius: 14px;
  box-shadow: var(--git-shadow);
  overflow: hidden;
  z-index: 2147483641;
}

.git-card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  background: var(--git-surface);
  border-bottom: 1px solid var(--git-border);
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.git-card-header:active {
  cursor: grabbing;
}

.git-resize-handle {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 20px;
  height: 20px;
  cursor: nwse-resize;
  touch-action: none;
  z-index: 5;
}

.git-resize-handle::after {
  content: '';
  position: absolute;
  right: 5px;
  bottom: 5px;
  width: 8px;
  height: 8px;
  border-right: 2px solid var(--git-text-muted);
  border-bottom: 2px solid var(--git-text-muted);
  opacity: 0.55;
}

.git-card-quote-wrap {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.git-card-quote {
  font-size: 12px;
  color: var(--git-text-muted);
  border-left: 2.5px solid var(--git-accent);
  padding-left: 8px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.git-status-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.git-status-pill {
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--git-accent-soft);
  color: var(--git-accent);
}

.git-jump-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 7px;
  font-size: 10.5px;
  font-weight: 500;
  border-radius: 999px;
  border: 1px solid var(--git-border);
  background: var(--git-bg);
  color: var(--git-text);
  cursor: pointer;
}

.git-jump-btn:hover {
  border-color: var(--git-accent);
  color: var(--git-accent);
}

.git-card-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.git-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--git-text-muted);
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.git-icon-btn:hover {
  background: var(--git-surface-2);
  color: var(--git-text);
}

.git-menu-wrap {
  position: relative;
  display: inline-flex;
}

.git-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 20;
  min-width: 160px;
  padding: 4px;
  border-radius: 9px;
  border: 1px solid var(--git-border);
  background: var(--git-bg);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
}

.git-menu-item {
  display: block;
  width: 100%;
  padding: 7px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--git-text);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.git-menu-item:hover {
  background: var(--git-surface-2);
}

.git-menu-item-danger {
  color: #dc2626;
}

.git-card-body {
  flex: 1 1 auto;
  overflow-y: auto;
  max-height: 360px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.git-empty-hint {
  font-size: 12.5px;
  color: var(--git-text-muted);
  margin: 0;
}

.git-msg {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.git-msg-user {
  align-self: flex-end;
  max-width: 90%;
  background: var(--git-user-bg);
  color: var(--git-user-text);
  padding: 7px 11px;
  border-radius: 12px 12px 3px 12px;
  font-size: 13px;
  white-space: pre-wrap;
  word-break: break-word;
}

.git-msg-model {
  background: var(--git-surface);
  border: 1px solid var(--git-border);
  border-radius: 10px;
  padding: 9px 11px;
  font-size: 13px;
  color: var(--git-text);
  overflow-x: auto;
}

.git-msg-model p {
  margin: 0 0 8px 0;
}

.git-msg-model p:last-child {
  margin-bottom: 0;
}

.git-msg-model ul, .git-msg-model ol {
  margin: 4px 0 8px 0;
  padding-left: 18px;
}

.git-msg-model li {
  margin-bottom: 3px;
}

.git-msg-model code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  background: var(--git-code-bg);
  padding: 1px 4px;
  border-radius: 4px;
}

.git-msg-model pre {
  background: var(--git-code-bg);
  border: 1px solid var(--git-border);
  border-radius: 8px;
  padding: 8px 10px;
  overflow-x: auto;
  margin: 6px 0;
}

.git-msg-model pre code {
  background: transparent;
  padding: 0;
}

.git-msg-model table {
  border-collapse: collapse;
  width: 100%;
  font-size: 12px;
  margin: 6px 0;
}

.git-msg-model th, .git-msg-model td {
  border: 1px solid var(--git-border);
  padding: 4px 6px;
  text-align: left;
}

.git-msg-model blockquote {
  margin: 6px 0;
  padding-left: 10px;
  border-left: 3px solid var(--git-border);
  color: var(--git-text-muted);
}

.git-msg-model a {
  color: var(--git-accent);
  text-decoration: underline;
}

.git-streaming-bar {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--git-text-muted);
  margin-top: 4px;
}

.git-pulse-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--git-accent);
  animation: git-pulse 1.1s infinite ease-in-out;
}

@keyframes git-pulse {
  0%, 100% { opacity: 0.35; transform: scale(0.85); }
  50% { opacity: 1; transform: scale(1.15); }
}

.git-stopped-badge {
  display: inline-block;
  margin-top: 4px;
  font-size: 11px;
  color: var(--git-text-muted);
  background: var(--git-surface-2);
  padding: 1px 6px;
  border-radius: 4px;
}

.git-error-banner {
  background: var(--git-danger-soft);
  border: 1px solid var(--git-danger);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 12px;
  color: var(--git-danger);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.git-error-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.git-btn-sm {
  font-size: 11.5px;
  font-weight: 500;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--git-border);
  background: var(--git-bg);
  color: var(--git-text);
  cursor: pointer;
}

.git-btn-sm:hover {
  border-color: var(--git-accent);
}

.git-card-footer {
  padding: 8px 10px;
  border-top: 1px solid var(--git-border);
  background: var(--git-surface);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.git-input-row {
  display: flex;
  align-items: flex-end;
  gap: 6px;
}

.git-textarea {
  flex: 1;
  min-height: 34px;
  max-height: 110px;
  resize: none;
  padding: 7px 10px;
  border-radius: 9px;
  border: 1px solid var(--git-border);
  background: var(--git-bg);
  color: var(--git-text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.4;
  outline: none;
}

.git-textarea:focus {
  border-color: var(--git-accent);
}

.git-send-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 34px;
  min-width: 34px;
  padding: 0 10px;
  border: none;
  border-radius: 9px;
  background: var(--git-accent);
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.12s ease, opacity 0.12s ease;
}

.git-send-btn:hover:not(:disabled) {
  background: var(--git-accent-hover);
}

.git-send-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.git-send-btn.stop {
  background: var(--git-danger);
}

.git-footer-note {
  font-size: 11px;
  color: var(--git-text-muted);
}

/* Unanchored Threads Drawer */
.git-unanchored-wrap {
  position: fixed;
  top: 66px;
  right: 18px;
  pointer-events: auto;
  z-index: 2147483640;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.git-unanchored-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: 999px;
  border: 1px solid var(--git-border);
  background: var(--git-bg);
  color: var(--git-text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: var(--git-shadow);
}

.git-unanchored-btn:hover {
  border-color: var(--git-accent);
}

.git-unanchored-badge {
  background: var(--git-accent);
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  padding: 0 6px;
  border-radius: 999px;
}

.git-unanchored-menu {
  width: 280px;
  max-height: 280px;
  overflow-y: auto;
  background: var(--git-bg);
  border: 1px solid var(--git-border);
  border-radius: 12px;
  box-shadow: var(--git-shadow);
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.git-unanchored-item {
  width: 100%;
  text-align: left;
  border: none;
  background: transparent;
  color: var(--git-text);
  padding: 7px 9px;
  border-radius: 8px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.git-unanchored-item:hover {
  background: var(--git-surface-2);
}

.git-unanchored-item-quote {
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.git-unanchored-item-meta {
  font-size: 11px;
  color: var(--git-text-muted);
}

/* Display preferences: font size + card width */
.git-root[data-card-width="wide"] .git-card {
  width: 430px;
}

.git-root[data-font-size="small"] .git-msg-model,
.git-root[data-font-size="small"] .git-msg-user,
.git-root[data-font-size="small"] .git-textarea {
  font-size: 12.5px;
}
.git-root[data-font-size="small"] .git-card-quote { font-size: 11.5px; }
.git-root[data-font-size="small"] .git-pill { font-size: 12px; }
.git-root[data-font-size="small"] .git-footer-note,
.git-root[data-font-size="small"] .git-empty-hint { font-size: 11.5px; }
.git-root[data-font-size="small"] .git-msg-model code { font-size: 11.5px; }

.git-root[data-font-size="large"] .git-msg-model,
.git-root[data-font-size="large"] .git-msg-user,
.git-root[data-font-size="large"] .git-textarea {
  font-size: 14.5px;
}
.git-root[data-font-size="large"] .git-card-quote { font-size: 13px; }
.git-root[data-font-size="large"] .git-pill { font-size: 13.5px; }
.git-root[data-font-size="large"] .git-footer-note,
.git-root[data-font-size="large"] .git-empty-hint { font-size: 12.5px; }
.git-root[data-font-size="large"] .git-msg-model code { font-size: 13px; }

.git-root[data-font-size="xlarge"] .git-msg-model,
.git-root[data-font-size="xlarge"] .git-msg-user,
.git-root[data-font-size="xlarge"] .git-textarea {
  font-size: 16.5px;
}
.git-root[data-font-size="xlarge"] .git-card-quote { font-size: 14.5px; }
.git-root[data-font-size="xlarge"] .git-pill { font-size: 15px; }
.git-root[data-font-size="xlarge"] .git-footer-note,
.git-root[data-font-size="xlarge"] .git-empty-hint { font-size: 13.5px; }
.git-root[data-font-size="xlarge"] .git-msg-model code { font-size: 14.5px; }

/* Formatting panel (bottom-left 'Aa' button) */
.git-format-wrap {
  position: fixed;
  left: 18px;
  bottom: 18px;
  pointer-events: auto;
  z-index: 2147483640;
  display: flex;
  flex-direction: column-reverse;
  align-items: flex-start;
  gap: 8px;
}

.git-format-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: 1px solid var(--git-border);
  background: var(--git-bg);
  color: var(--git-text);
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: var(--git-shadow);
}

.git-format-btn:hover {
  border-color: var(--git-accent);
  color: var(--git-accent);
}

.git-format-panel {
  width: 248px;
  padding: 12px;
  border-radius: 12px;
  border: 1px solid var(--git-border);
  background: var(--git-bg);
  box-shadow: var(--git-shadow);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.git-format-label {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--git-text-muted);
  margin-bottom: 6px;
}

.git-format-options {
  display: flex;
  gap: 4px;
}

.git-format-options button {
  flex: 1;
  padding: 6px 4px;
  border-radius: 7px;
  border: 1px solid var(--git-border);
  background: var(--git-surface);
  color: var(--git-text);
  font-size: 12px;
  cursor: pointer;
}

.git-format-options button:hover {
  border-color: var(--git-accent);
}

.git-format-options button.selected {
  background: var(--git-accent);
  border-color: var(--git-accent);
  color: #ffffff;
  font-weight: 600;
}

/* Edit-above-asides warning banner */
.git-edit-warn {
  position: fixed;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  width: min(500px, 92vw);
  pointer-events: auto;
  z-index: 2147483643;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1.5px solid var(--git-accent);
  background: var(--git-bg);
  color: var(--git-text);
  box-shadow: var(--git-shadow);
}

.git-edit-warn-icon {
  color: var(--git-accent);
  flex-shrink: 0;
  margin-top: 1px;
}

.git-edit-warn-body {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  flex: 1;
}

.git-edit-warn-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--git-text);
}

.git-edit-warn-detail {
  font-size: 12px;
  color: var(--git-text-muted);
  line-height: 1.45;
}

.git-edit-warn-actions {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.git-hidden {
  display: none !important;
}
`;

export class ShadowHost {
  readonly hostEl: HTMLDivElement;
  readonly shadow: ShadowRoot;
  readonly rootEl: HTMLDivElement;

  private themeObserver: MutationObserver | null = null;
  private mediaQuery: MediaQueryList | null = null;
  private onThemeChange: ((theme: ThemeMode) => void) | null = null;
  private onDisplayChange: ((patch: Partial<DisplaySettings>) => void) | null = null;
  private currentTheme: ThemeMode = 'light';
  private display: DisplaySettings = {
    fontSize: 'medium',
    theme: 'auto',
    cardWidth: 'compact',
    customSize: null,
  };
  private formatWrapEl: HTMLDivElement | null = null;
  private formatPanelEl: HTMLDivElement | null = null;
  private formatBtnEl: HTMLButtonElement | null = null;

  constructor(
    onThemeChange?: (theme: ThemeMode) => void,
    onDisplayChange?: (patch: Partial<DisplaySettings>) => void,
  ) {
    this.onThemeChange = onThemeChange ?? null;
    this.onDisplayChange = onDisplayChange ?? null;

    const existing = document.getElementById(HOST_ID) as HTMLDivElement | null;
    if (existing) {
      existing.remove();
    }

    this.hostEl = document.createElement('div');
    this.hostEl.id = HOST_ID;
    this.shadow = this.hostEl.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = SHADOW_STYLES;
    this.shadow.appendChild(style);

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'git-root';
    this.shadow.appendChild(this.rootEl);

    this.buildFormatPanel();

    (document.body ?? document.documentElement).appendChild(this.hostEl);

    this.syncTheme();
    this.watchTheme();
  }

  get theme(): ThemeMode {
    return this.currentTheme;
  }

  syncTheme(): void {
    const next =
      this.display.theme === 'auto' ? detectGeminiTheme() : this.display.theme;
    if (next !== this.currentTheme || !this.rootEl.dataset.theme) {
      this.currentTheme = next;
      this.rootEl.dataset.theme = next;
      this.onThemeChange?.(next);
    }
  }

  setFontSize(fontSize: FontSizePreference): void {
    this.display.fontSize = fontSize;
    this.rootEl.dataset.fontSize = fontSize;
    this.refreshDisplayControls();
  }

  setThemePreference(theme: ThemePreference): void {
    this.display.theme = theme;
    this.syncTheme();
    this.refreshDisplayControls();
  }

  setCardWidth(cardWidth: CardWidthPreference): void {
    this.display.cardWidth = cardWidth;
    this.rootEl.dataset.cardWidth = cardWidth;
    this.refreshDisplayControls();
  }

  private buildFormatPanel(): void {
    const wrap = document.createElement('div');
    wrap.className = 'git-format-wrap';
    wrap.innerHTML = `
      <button type="button" class="git-format-btn" title="Aside formatting" aria-haspopup="dialog" aria-expanded="false">Aa</button>
      <div class="git-format-panel git-hidden" role="dialog" aria-label="Aside formatting">
        <div>
          <div class="git-format-label">Text size</div>
          <div class="git-format-options" data-setting="fontSize">
            <button type="button" data-value="small">Small</button>
            <button type="button" data-value="medium">Medium</button>
            <button type="button" data-value="large">Large</button>
            <button type="button" data-value="xlarge">XL</button>
          </div>
        </div>
        <div>
          <div class="git-format-label">Theme</div>
          <div class="git-format-options" data-setting="theme">
            <button type="button" data-value="auto">Auto</button>
            <button type="button" data-value="light">Light</button>
            <button type="button" data-value="dark">Dark</button>
          </div>
        </div>
        <div>
          <div class="git-format-label">Card width</div>
          <div class="git-format-options" data-setting="cardWidth">
            <button type="button" data-value="compact">Compact</button>
            <button type="button" data-value="wide">Wide</button>
          </div>
        </div>
      </div>`;
    this.rootEl.appendChild(wrap);
    this.formatWrapEl = wrap;
    this.formatBtnEl = wrap.querySelector('.git-format-btn')!;
    this.formatPanelEl = wrap.querySelector('.git-format-panel')!;

    this.formatBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const opening = this.formatPanelEl!.classList.contains('git-hidden');
      this.formatPanelEl!.classList.toggle('git-hidden', !opening);
      this.formatBtnEl!.setAttribute('aria-expanded', String(opening));
    });

    wrap.querySelectorAll<HTMLButtonElement>('.git-format-options button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const setting = btn.closest<HTMLElement>('.git-format-options')?.dataset.setting;
        if (!setting) return;
        const patch = { [setting]: btn.dataset.value } as Partial<DisplaySettings>;
        if (setting === 'fontSize') this.setFontSize(patch.fontSize!);
        else if (setting === 'theme') this.setThemePreference(patch.theme!);
        else if (setting === 'cardWidth') {
          patch.customSize = null;
          this.setCardWidth(patch.cardWidth!);
        }
        this.onDisplayChange?.(patch);
      });
    });

    document.addEventListener('click', this.handleFormatOutsideClick, true);
    this.refreshDisplayControls();
  }

  private refreshDisplayControls(): void {
    if (!this.formatPanelEl) return;
    this.formatPanelEl.querySelectorAll<HTMLButtonElement>('.git-format-options button').forEach((btn) => {
      const setting = btn.closest<HTMLElement>('.git-format-options')?.dataset.setting as
        | keyof DisplaySettings
        | undefined;
      btn.classList.toggle('selected', Boolean(setting) && this.display[setting!] === btn.dataset.value);
    });
  }

  private readonly handleFormatOutsideClick = (e: Event): void => {
    if (
      this.formatPanelEl &&
      !this.formatPanelEl.classList.contains('git-hidden') &&
      this.formatWrapEl &&
      !e.composedPath().includes(this.formatWrapEl)
    ) {
      this.formatPanelEl.classList.add('git-hidden');
      this.formatBtnEl?.setAttribute('aria-expanded', 'false');
    }
  };

  private watchTheme(): void {
    this.themeObserver = new MutationObserver(() => {
      this.syncTheme();
    });

    if (document.body) {
      this.themeObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme'],
      });
    }
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme'],
    });

    if (typeof window.matchMedia === 'function') {
      this.mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      this.mediaQuery.addEventListener?.('change', this.handleMediaChange);
    }
  }

  private readonly handleMediaChange = (): void => {
    this.syncTheme();
  };

  destroy(): void {
    document.removeEventListener('click', this.handleFormatOutsideClick, true);
    this.themeObserver?.disconnect();
    this.mediaQuery?.removeEventListener?.('change', this.handleMediaChange);
    this.hostEl.remove();
  }
}
