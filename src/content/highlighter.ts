import { selectors } from '../shared/selectors';
import type { InlineThread } from '../shared/types';
import { findQuoteInResponses, resolveTextQuoteSelector } from './anchor';

const LIGHT_STYLE_ID = 'aside-light-styles';
const HOVER_CLASS = 'git-highlight-hover';

const HIGHLIGHT_NAMES = {
  open: 'aside-open',
  active: 'aside-active',
} as const;

interface TrackedHighlight {
  range: Range;
}

export interface HighlightClickCallback {
  (threadId: string, range: Range): void;
}

/**
 * Manages non-destructive CSS Custom Highlight API ranges and viewport-relative
 * getClientRects() pointer hit-testing.
 */
export class Highlighter {
  private readonly items = new Map<string, TrackedHighlight>();
  private activeThreadId: string | null = null;
  private hoveredContainer: Element | null = null;
  private mouseMoveRaf: number | null = null;
  private lastMouseEvent: MouseEvent | null = null;
  private onClickCallback: HighlightClickCallback | null = null;
  private enabled = true;
  private installed = false;

  private readonly handleClick = (e: MouseEvent): void => {
    if (!this.enabled) return;
    if (e.button !== 0) return;

    // Ignore clicks originating inside the extension Shadow DOM host
    const target = e.target as Element | null;
    if (target?.closest?.('#aside-host')) return;

    // Ignore if user just completed a text selection
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
      return;
    }

    const hitId = this.hitTestPoint(e.clientX, e.clientY);
    if (hitId) {
      const item = this.items.get(hitId);
      if (item && this.onClickCallback) {
        this.onClickCallback(hitId, item.range);
      }
    }
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    if (!this.enabled || this.items.size === 0) return;
    this.lastMouseEvent = e;
    if (this.mouseMoveRaf !== null) return;

    this.mouseMoveRaf = requestAnimationFrame(() => {
      this.mouseMoveRaf = null;
      const ev = this.lastMouseEvent;
      if (!ev) return;

      const target = ev.target as Element | null;
      if (target?.closest?.('#aside-host')) {
        this.clearHover();
        return;
      }

      const hitId = this.hitTestPoint(ev.clientX, ev.clientY);
      if (hitId) {
        const container = selectors.closest(target, 'modelResponse') ?? target;
        if (this.hoveredContainer !== container) {
          this.clearHover();
          if (container) {
            container.classList.add(HOVER_CLASS);
            this.hoveredContainer = container;
          }
        }
      } else {
        this.clearHover();
      }
    });
  };

  install(onHighlightClick: HighlightClickCallback): void {
    this.onClickCallback = onHighlightClick;
    this.injectLightDomStyles();
    if (this.installed) return;
    this.installed = true;

    document.addEventListener('click', this.handleClick, true);
    document.addEventListener('mousemove', this.handleMouseMove, { passive: true });
  }

  destroy(): void {
    if (this.installed) {
      document.removeEventListener('click', this.handleClick, true);
      document.removeEventListener('mousemove', this.handleMouseMove);
      this.installed = false;
    }
    if (this.mouseMoveRaf !== null) {
      cancelAnimationFrame(this.mouseMoveRaf);
      this.mouseMoveRaf = null;
    }
    this.clearHover();
    this.clear();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearHover();
      this.clearCssHighlights();
    } else {
      this.syncCssHighlights();
    }
  }

  setRevealHidden(reveal: boolean): void {
    if (reveal) {
      document.documentElement.dataset.asideRevealHidden = '1';
    } else {
      delete document.documentElement.dataset.asideRevealHidden;
    }
  }

  setTheme(theme: 'light' | 'dark'): void {
    document.documentElement.dataset.asideTheme = theme;
  }

  setRange(threadId: string, range: Range): void {
    this.items.set(threadId, { range });
    this.syncCssHighlights();
  }

  setActiveThread(threadId: string | null): void {
    if (this.activeThreadId === threadId) return;
    this.activeThreadId = threadId;
    this.syncCssHighlights();
  }

  getRange(threadId: string): Range | null {
    const item = this.items.get(threadId);
    if (!item) return null;
    if (!item.range.startContainer.isConnected || !item.range.endContainer.isConnected) {
      return null;
    }
    return item.range;
  }

  remove(threadId: string): void {
    this.items.delete(threadId);
    if (this.activeThreadId === threadId) {
      this.activeThreadId = null;
    }
    this.syncCssHighlights();
  }

  clear(): void {
    this.items.clear();
    this.activeThreadId = null;
    this.clearCssHighlights();
  }

  /**
   * Re-resolve all threads against currently visible model-response elements.
   * Updates `thread.unanchored` (and populates `thread.anchor` on storage-miss recovery).
   */
  reanchorAll(
    threads: Iterable<InlineThread>,
    visibleResponses: HTMLElement[],
  ): void {
    this.items.clear();

    for (const thread of threads) {
      let range: Range | null = null;

      if (thread.anchor) {
        const targetResp = visibleResponses[thread.anchor.sourceTurnIndex];
        if (targetResp) {
          range = resolveTextQuoteSelector(thread.anchor, targetResp);
        }
        // Fallback across other visible responses in case indices shifted
        if (!range) {
          for (let i = 0; i < visibleResponses.length; i++) {
            if (i === thread.anchor.sourceTurnIndex) continue;
            const candidate = resolveTextQuoteSelector(
              thread.anchor,
              visibleResponses[i]!,
            );
            if (candidate) {
              range = candidate;
              thread.anchor.sourceTurnIndex = i;
              break;
            }
          }
        }
        // Last resort: the stored quote may have been re-rendered (math,
        // code, formatting) so the exact selector no longer matches.
        // Recover from the protocol header quote instead.
        if (!range && thread.quoteExcerpt) {
          const recovered = findQuoteInResponses(
            thread.quoteExcerpt,
            visibleResponses,
          );
          if (recovered) {
            range = recovered.range;
            thread.anchor = recovered.selector;
          }
        }
      } else if (thread.quoteExcerpt) {
        const recovered = findQuoteInResponses(
          thread.quoteExcerpt,
          visibleResponses,
        );
        if (recovered) {
          range = recovered.range;
          thread.anchor = recovered.selector;
        }
      }

      if (range) {
        thread.unanchored = false;
        this.items.set(thread.id, { range });
      } else {
        thread.unanchored = true;
      }
    }

    this.syncCssHighlights();
  }

  /**
   * Hit-test viewport coordinates (clientX, clientY) against all active Ranges.
   */
  hitTestPoint(clientX: number, clientY: number): string | null {
    // Priority order: active thread first, then all other highlights.
    const orderedIds: string[] = [];
    if (this.activeThreadId && this.items.has(this.activeThreadId)) {
      orderedIds.push(this.activeThreadId);
    }
    for (const id of this.items.keys()) {
      if (id !== this.activeThreadId) {
        orderedIds.push(id);
      }
    }

    for (const id of orderedIds) {
      const item = this.items.get(id);
      if (!item) continue;
      if (!item.range.startContainer.isConnected) continue;

      const rects = item.range.getClientRects();
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i]!;
        if (r.width === 0 && r.height === 0) continue;
        if (
          clientX >= r.left &&
          clientX <= r.right &&
          clientY >= r.top &&
          clientY <= r.bottom
        ) {
          return id;
        }
      }
    }

    return null;
  }

  private clearHover(): void {
    if (this.hoveredContainer) {
      this.hoveredContainer.classList.remove(HOVER_CLASS);
      this.hoveredContainer = null;
    }
  }

  private clearCssHighlights(): void {
    if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
    CSS.highlights.delete(HIGHLIGHT_NAMES.open);
    CSS.highlights.delete(HIGHLIGHT_NAMES.active);
  }

  private syncCssHighlights(): void {
    if (!this.enabled) return;
    if (typeof CSS === 'undefined' || !('highlights' in CSS) || typeof Highlight === 'undefined') {
      return;
    }

    const openRanges: Range[] = [];
    const activeRanges: Range[] = [];

    for (const [id, item] of this.items) {
      if (!item.range.startContainer.isConnected || !item.range.endContainer.isConnected) {
        continue;
      }
      if (id === this.activeThreadId) {
        activeRanges.push(item.range);
      } else {
        openRanges.push(item.range);
      }
    }

    this.setHighlightGroup(HIGHLIGHT_NAMES.open, openRanges, 1);
    this.setHighlightGroup(HIGHLIGHT_NAMES.active, activeRanges, 2);
  }

  private setHighlightGroup(name: string, ranges: Range[], priority: number): void {
    if (ranges.length === 0) {
      CSS.highlights.delete(name);
      return;
    }
    const hl = new Highlight(...ranges);
    hl.priority = priority;
    CSS.highlights.set(name, hl);
  }

  /**
   * Inject Light DOM stylesheet for ::highlight() rules and frame-zero hidden turns.
   */
  injectLightDomStyles(): void {
    if (document.getElementById(LIGHT_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = LIGHT_STYLE_ID;
    style.textContent = `
[data-inline-capturing="true"] {
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
  max-height: 1px !important;
  overflow: hidden !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
}

[data-inline-hidden="true"] {
  display: none !important;
}

html[data-aside-sweeping="1"] [data-inline-hidden="true"] {
  display: block !important;
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
  max-height: 1px !important;
  overflow: hidden !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
}

html[data-aside-reveal-hidden="1"] [data-inline-hidden="true"],
html[data-aside-reveal-hidden="1"] [data-inline-capturing="true"] {
  display: block !important;
  visibility: visible !important;
  opacity: 0.65 !important;
  pointer-events: auto !important;
  max-height: none !important;
  overflow: visible !important;
  border-left: 3px solid #f59e0b !important;
  padding-left: 12px !important;
}

.${HOVER_CLASS} {
  cursor: pointer !important;
}

::highlight(${HIGHLIGHT_NAMES.open}) {
  background-color: rgba(251, 191, 36, 0.28);
  text-decoration: underline solid rgba(217, 119, 6, 0.65);
  text-underline-offset: 3px;
}

::highlight(${HIGHLIGHT_NAMES.active}) {
  background-color: rgba(245, 158, 11, 0.46);
  text-decoration: underline solid rgba(180, 83, 9, 0.9);
  text-underline-offset: 3px;
}

html[data-aside-theme="dark"] ::highlight(${HIGHLIGHT_NAMES.open}) {
  background-color: rgba(251, 191, 36, 0.22);
  text-decoration: underline solid rgba(251, 191, 36, 0.65);
}

html[data-aside-theme="dark"] ::highlight(${HIGHLIGHT_NAMES.active}) {
  background-color: rgba(245, 158, 11, 0.38);
  text-decoration: underline solid rgba(252, 211, 77, 0.95);
}
`;
    (document.head ?? document.documentElement).appendChild(style);
  }
}
