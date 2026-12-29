import type { HealthStatus, SelectorKey, SelectorOverrides } from './types';

export const DEFAULT_SELECTORS: Record<SelectorKey, string[]> = {
  scrollContainer: [
    'infinite-scroller.chat-history',
    '#chat-history > infinite-scroller',
    'infinite-scroller[data-test-id="chat-history-container"]',
    'infinite-scroller',
  ],
  turnContainer: [
    '.conversation-container',
    '[data-test-id="conversation-turn"]',
  ],
  userQuery: [
    'user-query',
    '[data-test-id="user-query"]',
  ],
  userQueryText: [
    '.query-text .query-text-line',
    '.query-text',
    '.user-query-bubble-with-background',
  ],
  modelResponse: [
    'model-response',
    '[data-test-id="model-response"]',
  ],
  modelResponseContent: [
    '.markdown-main-panel',
    'div.response-content .markdown',
    'div.response-content',
    'message-content .markdown',
    'message-content',
  ],
  composer: [
    'rich-textarea [contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    '.ql-editor[contenteditable="true"]',
    'textarea',
  ],
  sendButton: [
    'button[aria-label*="Send"]',
    'button.send-button',
    'button[data-test-id="send-button"]',
  ],
  stopButton: [
    'button[aria-label*="Stop"]',
    'button.stop-button',
    'button[data-test-id="stop-button"]',
    '.stop-icon',
  ],
  errorBanner: [
    '.response-error',
    '[role="alert"]',
    'snack-bar-container',
    '.error-message',
  ],
  editPromptButton: [
    'user-query button[aria-label*="Edit" i]',
    'user-query button[mattooltip*="Edit" i]',
    'user-query button[data-test-id*="edit" i]',
    'button[aria-label*="Edit prompt" i]',
    'button[aria-label*="Edit text" i]',
  ],
};

export const USER_TEXT_EXCLUDE_SELECTORS = [
  '.cdk-visually-hidden',
  '.sr-only',
  'button',
  'mat-icon',
];

export const RESPONSE_MIRROR_EXCLUDE_SELECTORS = [
  'immersive-entry-chip',
  'inline-preview',
  'gem-processing-card',
  'model-thoughts',
  '.thoughts-container',
  '.thought-container',
  '.thinking-process',
  'message-actions',
  '.response-footer',
  '.response-container-footer',
  '.buttons-container',
  'feedback-buttons',
  'tts-control',
  'sources-carousel',
  'button.copy-button',
  '.code-block-decoration button',
  'script',
  'style',
  'iframe',
];

export const HEALTH_REQUIRED_KEYS: SelectorKey[] = [
  'scrollContainer',
  'composer',
];

/** Advisory selectors reported in health details but not required for ok.
 * `sendButton` only renders once the composer has text, so it is absent at
 * idle; turn selectors may be absent before history renders. */
export const HEALTH_ADVISORY_KEYS: SelectorKey[] = [
  'sendButton',
  'turnContainer',
  'userQuery',
  'modelResponse',
];

export class SelectorRegistry {
  private overrides: SelectorOverrides = {};

  constructor(overrides?: SelectorOverrides) {
    if (overrides) {
      this.setOverrides(overrides);
    }
  }

  setOverrides(overrides: SelectorOverrides): void {
    this.overrides = overrides ?? {};
  }

  getSelectors(key: SelectorKey): string[] {
    const custom = this.overrides[key];
    const defaults = DEFAULT_SELECTORS[key];
    if (!custom || custom.length === 0) {
      return defaults;
    }
    const seen = new Set<string>();
    const merged: string[] = [];
    for (const sel of [...custom, ...defaults]) {
      if (typeof sel === 'string' && sel.trim() && !seen.has(sel)) {
        seen.add(sel);
        merged.push(sel);
      }
    }
    return merged;
  }

  query<T extends Element = HTMLElement>(
    key: SelectorKey,
    root: ParentNode = document,
  ): T | null {
    for (const selector of this.getSelectors(key)) {
      try {
        const match = root.querySelector<T>(selector);
        if (match) {
          return match;
        }
      } catch {
        // Ignore invalid user-supplied selector syntax
      }
    }
    return null;
  }

  queryAll<T extends Element = HTMLElement>(
    key: SelectorKey,
    root: ParentNode = document,
  ): T[] {
    for (const selector of this.getSelectors(key)) {
      try {
        const matches = root.querySelectorAll<T>(selector);
        if (matches.length > 0) {
          return Array.from(matches);
        }
      } catch {
        // Ignore invalid user-supplied selector syntax
      }
    }
    return [];
  }

  matches(el: Element, key: SelectorKey): boolean {
    for (const selector of this.getSelectors(key)) {
      try {
        if (el.matches(selector)) {
          return true;
        }
      } catch {
        // Ignore invalid user-supplied selector syntax
      }
    }
    return false;
  }

  closest<T extends Element = HTMLElement>(
    el: Element | null,
    key: SelectorKey,
  ): T | null {
    if (!el) return null;
    for (const selector of this.getSelectors(key)) {
      try {
        const match = el.closest<T>(selector);
        if (match) return match;
      } catch {
        // Ignore invalid selector
      }
    }
    return null;
  }

  /**
   * Extract clean user query text from a `user-query` element while excluding
   * visually hidden accessibility duplicates (.cdk-visually-hidden, etc.).
   */
  extractUserQueryText(userQueryEl: Element): string {
    const lineEls = this.queryAll('userQueryText', userQueryEl);
    const targets = lineEls.length > 0 ? lineEls : [userQueryEl];

    const lines: string[] = [];
    for (const target of targets) {
      const clone = target.cloneNode(true) as Element;
      for (const excludeSel of USER_TEXT_EXCLUDE_SELECTORS) {
        clone.querySelectorAll(excludeSel).forEach((node) => node.remove());
      }
      const text = (clone.textContent ?? '').trim();
      if (text) {
        lines.push(text);
      }
    }
    return lines.join('\n').trim();
  }

  /**
   * Find all turn wrappers in the chat scroller (falling back to pairing
   * user-query elements if turn containers are absent).
   */
  findTurnContainers(root: ParentNode = document): HTMLElement[] {
    const containers = this.queryAll<HTMLElement>('turnContainer', root);
    if (containers.length > 0) {
      return containers;
    }
    const queries = this.queryAll<HTMLElement>('userQuery', root);
    const parents: HTMLElement[] = [];
    const seen = new Set<HTMLElement>();
    for (const q of queries) {
      const parent = q.parentElement;
      if (parent && !seen.has(parent)) {
        seen.add(parent);
        parents.push(parent);
      }
    }
    return parents;
  }

  /**
   * Find the conversation scroller, preferring an `<infinite-scroller>` that
   * actually contains turn containers AND scrolls (a bare `infinite-scroller`
   * match can be the sidebar list, or a non-overflowing wrapper).
   */
  findChatScroller(root: ParentNode = document): HTMLElement | null {
    const isScrollable = (el: HTMLElement): boolean => {
      if (el.scrollHeight <= el.clientHeight + 4) return false;
      const oy = window.getComputedStyle(el).overflowY;
      return oy === 'auto' || oy === 'scroll' || oy === 'overlay';
    };

    const scrollers = Array.from(
      root.querySelectorAll<HTMLElement>('infinite-scroller'),
    );
    for (const el of scrollers) {
      if (this.queryAll('turnContainer', el).length > 0 && isScrollable(el)) {
        return el;
      }
    }

    // Walk up from the first turn container in case a parent container owns the scrollbar.
    const firstTurn = this.query<HTMLElement>('turnContainer', root);
    let ancestor: HTMLElement | null = firstTurn?.parentElement ?? null;
    while (
      ancestor &&
      ancestor !== document.body &&
      ancestor !== document.documentElement
    ) {
      if (isScrollable(ancestor)) return ancestor;
      ancestor = ancestor.parentElement;
    }

    for (const el of scrollers) {
      if (this.queryAll('turnContainer', el).length > 0) return el;
    }
    for (const el of scrollers) {
      if (el.scrollHeight > el.clientHeight) return el;
    }
    return this.query<HTMLElement>('scrollContainer', root);
  }

  /**
   * Returns all visible (non-inline-hidden and non-capturing) model-response elements in DOM order.
   */
  getVisibleModelResponses(root: ParentNode = document): HTMLElement[] {
    return this.queryAll<HTMLElement>('modelResponse', root).filter((el) => {
      if (
        el.getAttribute('data-inline-hidden') === 'true' ||
        el.getAttribute('data-inline-capturing') === 'true'
      ) {
        return false;
      }
      const hiddenAncestor = el.closest(
        '[data-inline-hidden="true"], [data-inline-capturing="true"]',
      );
      return !hiddenAncestor;
    });
  }

  /**
   * Check whether Gemini's stop button is currently visible/active.
   */
  isStopButtonActive(root: ParentNode = document): boolean {
    const btn = this.query<HTMLElement>('stopButton', root);
    if (!btn) return false;
    const style = window.getComputedStyle(btn);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    return btn.offsetParent !== null || btn.getClientRects().length > 0;
  }

  /**
   * Run startup DOM health check for critical selectors.
   */
  runHealthCheck(): HealthStatus {
    const details: Partial<Record<SelectorKey, boolean>> = {};
    const missing: SelectorKey[] = [];

    for (const key of HEALTH_REQUIRED_KEYS) {
      const found = Boolean(this.query(key));
      details[key] = found;
      if (!found) {
        missing.push(key);
      }
    }
    for (const key of HEALTH_ADVISORY_KEYS) {
      details[key] = Boolean(this.query(key));
    }

    const ok = missing.length === 0;
    if (!ok) {
      console.warn(
        '[Aside] Selector health check missing targets:',
        missing,
        'Configure overrides in the extension popup.',
      );
    }

    return {
      ok,
      checkedAt: Date.now(),
      url: typeof location !== 'undefined' ? location.href : '',
      missing,
      details,
    };
  }
}

export const selectors = new SelectorRegistry();
