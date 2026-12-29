import { selectors } from '../shared/selectors';

const CHAT_ID_RE = /\/app\/([a-zA-Z0-9_-]+)/;

export function extractChatIdFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url, 'https://gemini.google.com');
    const match = CHAT_ID_RE.exec(parsed.pathname);
    return match?.[1] ?? null;
  } catch {
    const match = CHAT_ID_RE.exec(url);
    return match?.[1] ?? null;
  }
}

export interface RouterCallbacks {
  onRouteChange: (newChatId: string | null, prevChatId: string | null) => void;
  onTurnsMutated: () => void;
}

/**
 * Watches Gemini SPA navigation and lazy infinite-scroll DOM hydration.
 */
export class GeminiRouter {
  private currentUrl = location.href;
  private currentChatId: string | null = extractChatIdFromUrl(location.href);
  private urlPollTimer: number | null = null;
  private historyObserver: MutationObserver | null = null;
  private observedScroller: Element | null = null;
  private mutateDebounceTimer: number | null = null;
  private callbacks: RouterCallbacks | null = null;
  private navCleanup: (() => void) | null = null;

  get chatId(): string | null {
    return this.currentChatId;
  }

  start(callbacks: RouterCallbacks): void {
    this.callbacks = callbacks;
    this.currentUrl = location.href;
    this.currentChatId = extractChatIdFromUrl(this.currentUrl);

    const checkUrl = () => {
      if (location.href === this.currentUrl) return;
      const prevChatId = this.currentChatId;
      this.currentUrl = location.href;
      this.currentChatId = extractChatIdFromUrl(this.currentUrl);

      if (this.currentChatId !== prevChatId) {
        this.callbacks?.onRouteChange(this.currentChatId, prevChatId);
      }
      this.ensureHistoryObserver();
    };

    window.addEventListener('popstate', checkUrl);
    window.addEventListener('hashchange', checkUrl);

    const nav = (window as unknown as { navigation?: EventTarget }).navigation;
    const onNavEvent = () => {
      // Allow SPA router microtask to update location.href
      queueMicrotask(checkUrl);
      window.setTimeout(checkUrl, 50);
    };
    if (nav && typeof nav.addEventListener === 'function') {
      nav.addEventListener('currententrychange', onNavEvent);
      nav.addEventListener('navigatesuccess', onNavEvent);
    }

    this.urlPollTimer = window.setInterval(() => {
      checkUrl();
      this.ensureHistoryObserver();
    }, 500);

    this.navCleanup = () => {
      window.removeEventListener('popstate', checkUrl);
      window.removeEventListener('hashchange', checkUrl);
      if (nav && typeof nav.removeEventListener === 'function') {
        nav.removeEventListener('currententrychange', onNavEvent);
        nav.removeEventListener('navigatesuccess', onNavEvent);
      }
    };

    this.ensureHistoryObserver();
  }

  stop(): void {
    if (this.urlPollTimer !== null) {
      window.clearInterval(this.urlPollTimer);
      this.urlPollTimer = null;
    }
    if (this.mutateDebounceTimer !== null) {
      window.clearTimeout(this.mutateDebounceTimer);
      this.mutateDebounceTimer = null;
    }
    this.historyObserver?.disconnect();
    this.historyObserver = null;
    if (this.observedScroller) {
      this.observedScroller.removeEventListener('scroll', this.handleScroll);
    }
    this.observedScroller = null;
    this.navCleanup?.();
    this.navCleanup = null;
  }

  /**
   * Ensure a MutationObserver is attached to the active `<infinite-scroller>`
   * (or falls back to `<main>` / `document.body`) to detect newly loaded turns.
   */
  ensureHistoryObserver(): void {
    const target =
      selectors.query('scrollContainer') ??
      document.querySelector('main') ??
      document.body;

    if (!target || target === this.observedScroller) return;

    this.historyObserver?.disconnect();
    if (this.observedScroller) {
      this.observedScroller.removeEventListener('scroll', this.handleScroll);
    }
    this.observedScroller = target;

    this.historyObserver = new MutationObserver((mutations) => {
      let hasAddedElements = false;
      for (const m of mutations) {
        if (m.type === 'childList' && m.addedNodes.length > 0) {
          for (const node of Array.from(m.addedNodes)) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              hasAddedElements = true;
              break;
            }
          }
        }
        if (hasAddedElements) break;
      }

      if (!hasAddedElements) return;

      // Fire synchronously once so inline turns get hidden before paint, then debounce re-anchor
      this.callbacks?.onTurnsMutated();

      if (this.mutateDebounceTimer !== null) {
        window.clearTimeout(this.mutateDebounceTimer);
      }
      this.mutateDebounceTimer = window.setTimeout(() => {
        this.mutateDebounceTimer = null;
        this.callbacks?.onTurnsMutated();
      }, 120);
    });

    this.historyObserver.observe(target, {
      childList: true,
      subtree: true,
    });

    // Turns can also render on scroll without a fresh childList batch
    // (recycled nodes, replaced scroller). Hydrate on debounced scroll too.
    target.addEventListener('scroll', this.handleScroll, { passive: true });
  }

  private readonly handleScroll = (): void => {
    if (this.mutateDebounceTimer !== null) {
      window.clearTimeout(this.mutateDebounceTimer);
    }
    this.mutateDebounceTimer = window.setTimeout(() => {
      this.mutateDebounceTimer = null;
      this.callbacks?.onTurnsMutated();
    }, 250);
  };
}
