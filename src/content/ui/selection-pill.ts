import { selectors } from '../../shared/selectors';
import { extractCleanSelectionText } from '../math-extract';

const MIN_SELECTION_CHARS = 2;
const MAX_SELECTION_CHARS = 1500;

export interface SelectionTriggerPayload {
  range: Range;
  responseEl: HTMLElement;
  quoteText: string;
}

export class SelectionPill {
  private readonly pillBtn: HTMLButtonElement;
  private pending: SelectionTriggerPayload | null = null;
  private enabled = true;
  private onAsk: (payload: SelectionTriggerPayload) => void;

  constructor(
    container: HTMLElement,
    onAsk: (payload: SelectionTriggerPayload) => void,
  ) {
    this.onAsk = onAsk;

    this.pillBtn = document.createElement('button');
    this.pillBtn.type = 'button';
    this.pillBtn.className = 'git-pill git-hidden';
    this.pillBtn.title = 'Ask an inline clarifying question (Alt+I)';
    this.pillBtn.innerHTML = `
      <span class="git-pill-icon" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
          <path d="M12 7v6"></path>
          <path d="M9 10h6"></path>
        </svg>
      </span>
      <span>Ask inline</span>
      <span class="git-pill-kbd">Alt+I</span>
    `;

    this.pillBtn.addEventListener('mousedown', (e) => {
      // Prevent collapsing the user's text selection before click fires
      e.preventDefault();
      e.stopPropagation();
    });

    this.pillBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.trigger();
    });

    container.appendChild(this.pillBtn);

    document.addEventListener('mouseup', this.handleSelectionChange, true);
    document.addEventListener('keyup', this.handleKeyUp, true);
    document.addEventListener('keydown', this.handleKeyDown, true);
    document.addEventListener('mousedown', this.handleMouseDown, true);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.hide();
  }

  hide(): void {
    this.pending = null;
    this.pillBtn.classList.add('git-hidden');
  }

  destroy(): void {
    document.removeEventListener('mouseup', this.handleSelectionChange, true);
    document.removeEventListener('keyup', this.handleKeyUp, true);
    document.removeEventListener('keydown', this.handleKeyDown, true);
    document.removeEventListener('mousedown', this.handleMouseDown, true);
    this.pillBtn.remove();
  }

  private trigger(): void {
    if (!this.pending) return;
    const payload = this.pending;
    this.hide();
    window.getSelection()?.removeAllRanges();
    this.onAsk(payload);
  }

  private readonly handleMouseDown = (e: MouseEvent): void => {
    const target = e.target as Node | null;
    if (target && (target === this.pillBtn || this.pillBtn.contains(target))) {
      return;
    }
    const host = document.getElementById('aside-host');
    if (host && target && (target === host || host.contains(target))) {
      return;
    }
    this.hide();
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      this.hide();
      return;
    }
    if (this.enabled && e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'i') {
      if (!this.pending) {
        this.evaluateSelection();
      }
      if (this.pending) {
        e.preventDefault();
        e.stopPropagation();
        this.trigger();
      }
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') return;
    if (e.shiftKey || e.key.startsWith('Arrow')) {
      this.handleSelectionChange(e);
    }
  };

  private readonly handleSelectionChange = (e: Event): void => {
    if (!this.enabled) return;
    const target = e.target as Element | null;
    if (target?.closest?.('#aside-host')) return;

    // Defer by a tick so browser finalizes selection bounds
    window.setTimeout(() => this.evaluateSelection(), 0);
  };

  private evaluateSelection(): void {
    if (!this.enabled) {
      this.hide();
      return;
    }

    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      this.hide();
      return;
    }

    const range = selection.getRangeAt(0);
    const rawText = selection.toString().trim();
    if (
      rawText.length < MIN_SELECTION_CHARS ||
      rawText.length > MAX_SELECTION_CHARS
    ) {
      this.hide();
      return;
    }

    const startEl =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as Element)
        : range.startContainer.parentElement;
    const endEl =
      range.endContainer.nodeType === Node.ELEMENT_NODE
        ? (range.endContainer as Element)
        : range.endContainer.parentElement;

    const startResp = selectors.closest<HTMLElement>(startEl, 'modelResponse');
    const endResp = selectors.closest<HTMLElement>(endEl, 'modelResponse');

    // Selection must fall completely within a single visible model-response
    if (!startResp || startResp !== endResp) {
      this.hide();
      return;
    }
    if (
      startResp.getAttribute('data-inline-hidden') === 'true' ||
      startResp.getAttribute('data-inline-capturing') === 'true' ||
      startResp.closest('[data-inline-hidden="true"], [data-inline-capturing="true"]')
    ) {
      this.hide();
      return;
    }

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      this.hide();
      return;
    }

    const quoteText = extractCleanSelectionText(range) || rawText;
    this.pending = {
      range: range.cloneRange(),
      responseEl: startResp,
      quoteText,
    };

    this.showAt(rect);
  }

  private showAt(rect: DOMRect): void {
    this.pillBtn.classList.remove('git-hidden');
    const pillRect = this.pillBtn.getBoundingClientRect();
    const pillW = pillRect.width || 132;
    const pillH = pillRect.height || 32;

    const centerX = rect.left + rect.width / 2;
    let left = centerX - pillW / 2;
    let top = rect.top - pillH - 8;

    // Clamp within viewport
    left = Math.max(10, Math.min(left, window.innerWidth - pillW - 10));
    if (top < 10) {
      top = Math.min(rect.bottom + 8, window.innerHeight - pillH - 10);
    }

    this.pillBtn.style.left = `${Math.round(left)}px`;
    this.pillBtn.style.top = `${Math.round(top)}px`;
  }
}
