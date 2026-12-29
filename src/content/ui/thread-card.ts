import { normalizeQuoteExcerpt } from '../../shared/protocol';
import { selectors } from '../../shared/selectors';
import type { InlineThread } from '../../shared/types';

export interface DraftContext {
  quoteText: string;
  range: Range;
  responseEl: HTMLElement;
}

export interface ThreadCardCallbacks {
  onSendInitial: (draft: DraftContext, question: string) => void;
  onSendFollowUp: (threadId: string, question: string) => void;
  onAbort: () => void;
  onDeleteThread: (threadId: string) => void;
  onPromoteToMain: (threadId: string) => void;
  onRetry: (threadId: string) => void;
  onRevealHiddenTurns: () => void;
  onClose: () => void;
  onOpenUnanchored: (threadId: string) => void;
  onLoadHistoryFromChat: (threadId: string) => void;
  onCustomSizeChange: (size: { width: number; height: number } | null) => void;
  getRangeForThread: (threadId: string) => Range | null;
  isBusy: () => boolean;
}

const WIDE_VIEWPORT_MIN = 1280;
const RIGHT_GUTTER_MIN = 360;
const CARD_MARGIN = 14;

/**
 * Anchored Google Docs-style comment card + Unanchored Threads drawer.
 */
export class ThreadCard {
  private readonly cardEl: HTMLElement;
  private readonly headerEl: HTMLDivElement;
  private readonly resizeHandleEl: HTMLDivElement;
  private readonly quoteEl: HTMLDivElement;
  private readonly statusPillEl: HTMLSpanElement;
  private readonly jumpBtnEl: HTMLButtonElement;
  private readonly menuBtnEl: HTMLButtonElement;
  private readonly menuEl: HTMLDivElement;
  private readonly deleteItemEl: HTMLButtonElement;
  private readonly promoteBtnEl: HTMLButtonElement;
  private readonly closeBtnEl: HTMLButtonElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly textareaEl: HTMLTextAreaElement;
  private readonly sendBtnEl: HTMLButtonElement;
  private readonly footerNoteEl: HTMLDivElement;

  private readonly unanchoredWrapEl: HTMLDivElement;
  private readonly unanchoredBtnEl: HTMLButtonElement;
  private readonly unanchoredBadgeEl: HTMLSpanElement;
  private readonly unanchoredMenuEl: HTMLDivElement;

  private activeThread: InlineThread | null = null;
  private activeDraft: DraftContext | null = null;
  private isStreaming = false;
  private loadHistoryBtnEl: HTMLButtonElement | null = null;
  private historyHintEl: HTMLParagraphElement | null = null;
  private historyLoading = false;
  private manualPosition = false;
  private dragState: {
    pointerId: number;
    startX: number;
    startY: number;
    startLeft: number;
    startTop: number;
  } | null = null;
  private resizeState: {
    pointerId: number;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null = null;
  private unanchoredMenuOpen = false;
  private repositionRaf: number | null = null;
  private attachedScroller: HTMLElement | null = null;
  private readonly callbacks: ThreadCardCallbacks;

  constructor(container: HTMLElement, callbacks: ThreadCardCallbacks) {
    this.callbacks = callbacks;

    this.cardEl = document.createElement('aside');
    this.cardEl.className = 'git-card git-hidden';
    this.cardEl.setAttribute('role', 'dialog');
    this.cardEl.setAttribute('aria-label', 'Gemini inline thread');

    this.cardEl.innerHTML = `
      <div class="git-card-header">
        <div class="git-card-quote-wrap">
          <div class="git-card-quote"></div>
          <div class="git-status-row">
            <span class="git-status-pill">Inline thread</span>
            <button type="button" class="git-jump-btn git-hidden">↑ Back to highlight</button>
          </div>
        </div>
        <div class="git-card-actions">
          <div class="git-menu-wrap">
            <button type="button" class="git-icon-btn" data-action="menu" title="More actions" aria-haspopup="menu" aria-expanded="false">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="12" cy="5" r="1.8"></circle>
                <circle cx="12" cy="12" r="1.8"></circle>
                <circle cx="12" cy="19" r="1.8"></circle>
              </svg>
            </button>
            <div class="git-menu git-hidden" role="menu">
              <button type="button" class="git-menu-item git-menu-item-danger" data-action="delete" role="menuitem">Delete thread</button>
            </div>
          </div>
          <button type="button" class="git-icon-btn" data-action="promote" title="Promote summary to main chat">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M7 17L17 7"></path>
              <path d="M7 7h10v10"></path>
            </svg>
          </button>
          <button type="button" class="git-icon-btn" data-action="close" title="Close (Esc)">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      </div>
      <div class="git-card-body"></div>
      <div class="git-card-footer">
        <div class="git-input-row">
          <textarea class="git-textarea" rows="1" placeholder="Ask a clarifying question..."></textarea>
          <button type="button" class="git-send-btn" title="Send (Enter)">Send</button>
        </div>
        <div class="git-footer-note">Enter to send · Shift+Enter for newline</div>
      </div>
      <div class="git-resize-handle" title="Drag to resize"></div>
    `;

    this.headerEl = this.cardEl.querySelector('.git-card-header')!;
    this.resizeHandleEl = this.cardEl.querySelector('.git-resize-handle')!;
    this.quoteEl = this.cardEl.querySelector('.git-card-quote')!;
    this.statusPillEl = this.cardEl.querySelector('.git-status-pill')!;
    this.jumpBtnEl = this.cardEl.querySelector('.git-jump-btn')!;
    this.menuBtnEl = this.cardEl.querySelector('[data-action="menu"]')!;
    this.menuEl = this.cardEl.querySelector('.git-menu')!;
    this.deleteItemEl = this.cardEl.querySelector('[data-action="delete"]')!;
    this.promoteBtnEl = this.cardEl.querySelector('[data-action="promote"]')!;
    this.closeBtnEl = this.cardEl.querySelector('[data-action="close"]')!;
    this.bodyEl = this.cardEl.querySelector('.git-card-body')!;
    this.textareaEl = this.cardEl.querySelector('.git-textarea')!;
    this.sendBtnEl = this.cardEl.querySelector('.git-send-btn')!;
    this.footerNoteEl = this.cardEl.querySelector('.git-footer-note')!;

    // Unanchored threads drawer
    this.unanchoredWrapEl = document.createElement('div');
    this.unanchoredWrapEl.className = 'git-unanchored-wrap git-hidden';
    this.unanchoredWrapEl.innerHTML = `
      <button type="button" class="git-unanchored-btn">
        <span>Unanchored Threads</span>
        <span class="git-unanchored-badge">0</span>
      </button>
      <div class="git-unanchored-menu git-hidden"></div>
    `;
    this.unanchoredBtnEl = this.unanchoredWrapEl.querySelector('.git-unanchored-btn')!;
    this.unanchoredBadgeEl = this.unanchoredWrapEl.querySelector('.git-unanchored-badge')!;
    this.unanchoredMenuEl = this.unanchoredWrapEl.querySelector('.git-unanchored-menu')!;

    container.appendChild(this.cardEl);
    container.appendChild(this.unanchoredWrapEl);

    this.bindEvents();
  }

  get openThreadId(): string | null {
    return this.activeThread?.id ?? null;
  }

  isOpen(): boolean {
    return !this.cardEl.classList.contains('git-hidden');
  }

  openDraft(draft: DraftContext): void {
    this.activeThread = null;
    this.activeDraft = draft;
    this.isStreaming = false;
    this.manualPosition = false;

    this.quoteEl.textContent = `"${normalizeQuoteExcerpt(draft.quoteText, 120)}"`;
    this.statusPillEl.textContent = 'New inline question';
    this.statusPillEl.className = 'git-status-pill';
    this.closeMenu();
    this.menuBtnEl.classList.add('git-hidden');
    this.promoteBtnEl.classList.add('git-hidden');

    this.bodyEl.innerHTML = `<p class="git-empty-hint">Ask a quick question about this passage. Gemini's concise answer stays here without scrolling your feed.</p>`;
    this.textareaEl.placeholder = 'Ask a clarifying question...';
    this.textareaEl.value = '';
    this.autoResizeTextarea();
    this.updateFooterState();

    this.cardEl.classList.remove('git-hidden');
    this.attachScrollListener();
    this.schedulePositionUpdate();
    window.setTimeout(() => this.textareaEl.focus(), 0);
  }

  openThread(thread: InlineThread, focusInput = false): void {
    this.activeDraft = null;
    this.activeThread = thread;
    this.manualPosition = false;
    this.closeMenu();
    this.renderThread();
    this.cardEl.classList.remove('git-hidden');
    this.attachScrollListener();
    this.schedulePositionUpdate();
    if (focusInput) {
      window.setTimeout(() => this.textareaEl.focus(), 0);
    }
  }

  updateThread(thread: InlineThread): void {
    if (this.activeThread?.id !== thread.id) return;
    this.activeThread = thread;
    this.renderThread();
    this.schedulePositionUpdate();
  }

  close(): void {
    if (!this.isOpen()) return;
    this.closeMenu();
    this.activeThread = null;
    this.activeDraft = null;
    this.isStreaming = false;
    this.cardEl.classList.add('git-hidden');
    this.detachScrollListener();
    this.callbacks.onClose();
  }

  updateUnanchoredDrawer(unanchoredThreads: InlineThread[]): void {
    if (unanchoredThreads.length === 0) {
      this.unanchoredWrapEl.classList.add('git-hidden');
      this.unanchoredMenuOpen = false;
      this.unanchoredMenuEl.classList.add('git-hidden');
      return;
    }

    this.unanchoredWrapEl.classList.remove('git-hidden');
    this.unanchoredBadgeEl.textContent = String(unanchoredThreads.length);
    this.unanchoredMenuEl.innerHTML = '';

    for (const t of unanchoredThreads) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'git-unanchored-item';
      const quote = t.quoteExcerpt || `Thread #${t.id}`;
      const count = Math.ceil(t.messages.length / 2);
      btn.innerHTML = `
        <span class="git-unanchored-item-quote"></span>
        <span class="git-unanchored-item-meta"></span>
      `;
      btn.querySelector('.git-unanchored-item-quote')!.textContent = `"${quote}"`;
      btn.querySelector('.git-unanchored-item-meta')!.textContent =
        `${count} Q&A`;
      btn.addEventListener('click', () => {
        this.unanchoredMenuOpen = false;
        this.unanchoredMenuEl.classList.add('git-hidden');
        this.callbacks.onOpenUnanchored(t.id);
      });
      this.unanchoredMenuEl.appendChild(btn);
    }
  }

  destroy(): void {
    this.detachScrollListener();
    window.removeEventListener('resize', this.handleViewportChange);
    document.removeEventListener('keydown', this.handleGlobalKeyDown);
    document.removeEventListener('click', this.handleOutsideClick, true);
    if (this.repositionRaf !== null) {
      cancelAnimationFrame(this.repositionRaf);
    }
    this.cardEl.remove();
    this.unanchoredWrapEl.remove();
  }

  private renderThread(): void {
    const thread = this.activeThread;
    if (!thread) return;

    this.quoteEl.textContent = thread.quoteExcerpt
      ? `"${normalizeQuoteExcerpt(thread.quoteExcerpt, 120)}"`
      : `Inline thread #${thread.id}`;

    this.isStreaming = thread.messages.some((m) => m.streaming);

    if (thread.unanchored) {
      this.statusPillEl.textContent = 'Unanchored';
    } else {
      this.statusPillEl.textContent = 'Inline thread';
    }
    this.statusPillEl.className = 'git-status-pill';

    this.menuBtnEl.classList.remove('git-hidden');
    this.promoteBtnEl.classList.remove('git-hidden');

    const wasNearBottom =
      this.bodyEl.scrollHeight - this.bodyEl.scrollTop - this.bodyEl.clientHeight <
      48;

    this.bodyEl.innerHTML = '';

    if (thread.messages.length === 0) {
      // Restored from storage before the exchange turns rendered.
      const hint = document.createElement('p');
      hint.className = 'git-empty-hint';
      hint.textContent =
        "This aside's exchange hasn't rendered in the chat yet.";
      this.bodyEl.appendChild(hint);
      this.historyHintEl = hint;

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'git-btn-sm';
      loadBtn.textContent = 'Load Q&A from chat';
      loadBtn.addEventListener('click', () => {
        this.setHistoryLoading(true);
        this.callbacks.onLoadHistoryFromChat(thread.id);
      });
      this.bodyEl.appendChild(loadBtn);
      this.loadHistoryBtnEl = loadBtn;
      this.setHistoryLoading(this.historyLoading);
    } else {
      this.loadHistoryBtnEl = null;
      this.historyHintEl = null;
    }

    for (const msg of thread.messages) {
      const wrap = document.createElement('div');
      wrap.className = 'git-msg';

      if (msg.role === 'user') {
        const bubble = document.createElement('div');
        bubble.className = 'git-msg-user';
        bubble.textContent = msg.text ?? '';
        wrap.appendChild(bubble);
      } else {
        const box = document.createElement('div');
        box.className = 'git-msg-model';

        if (msg.html) {
          box.innerHTML = msg.html;
        } else if (msg.text) {
          box.textContent = msg.text;
        } else if (msg.streaming) {
          box.innerHTML = `<span class="git-streaming-bar"><span class="git-pulse-dot"></span>Gemini is answering…</span>`;
        }

        if (msg.streaming && msg.html) {
          const bar = document.createElement('div');
          bar.className = 'git-streaming-bar';
          bar.innerHTML = `<span class="git-pulse-dot"></span>Streaming…`;
          box.appendChild(bar);
        }

        if (msg.stopped) {
          const badge = document.createElement('span');
          badge.className = 'git-stopped-badge';
          badge.textContent = '(Stopped)';
          box.appendChild(badge);
        }

        if (msg.error) {
          const errDiv = document.createElement('div');
          errDiv.className = 'git-error-banner';
          const errText = document.createElement('div');
          errText.textContent = msg.error;
          errDiv.appendChild(errText);

          const actions = document.createElement('div');
          actions.className = 'git-error-actions';

          const retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.className = 'git-btn-sm';
          retryBtn.textContent = 'Retry';
          retryBtn.addEventListener('click', () => this.callbacks.onRetry(thread.id));

          const revealBtn = document.createElement('button');
          revealBtn.type = 'button';
          revealBtn.className = 'git-btn-sm';
          revealBtn.textContent = 'Reveal turn in chat';
          revealBtn.addEventListener('click', () =>
            this.callbacks.onRevealHiddenTurns(),
          );

          actions.appendChild(retryBtn);
          actions.appendChild(revealBtn);
          errDiv.appendChild(actions);
          box.appendChild(errDiv);
        }

        wrap.appendChild(box);
      }

      this.bodyEl.appendChild(wrap);
    }

    if (wasNearBottom) {
      this.bodyEl.scrollTop = this.bodyEl.scrollHeight;
    }

    this.textareaEl.placeholder = 'Ask a follow-up...';
    this.updateFooterState();
  }

  private updateFooterState(): void {
    const busyElsewhere = !this.isStreaming && this.callbacks.isBusy();

    if (this.isStreaming) {
      this.sendBtnEl.textContent = 'Stop';
      this.sendBtnEl.classList.add('stop');
      this.sendBtnEl.disabled = false;
      this.sendBtnEl.title = 'Stop inline reply';
      this.textareaEl.disabled = true;
      this.footerNoteEl.textContent = 'Inline reply streaming…';
    } else if (busyElsewhere) {
      this.sendBtnEl.textContent = 'Send';
      this.sendBtnEl.classList.remove('stop');
      this.sendBtnEl.disabled = true;
      this.textareaEl.disabled = false;
      this.footerNoteEl.textContent = 'Wait for Gemini to finish responding…';
    } else {
      this.sendBtnEl.textContent = 'Send';
      this.sendBtnEl.classList.remove('stop');
      this.sendBtnEl.disabled = this.textareaEl.value.trim().length === 0;
      this.sendBtnEl.title = 'Send (Enter)';
      this.textareaEl.disabled = false;
      this.footerNoteEl.textContent = 'Enter to send · Shift+Enter for newline';
    }
  }

  private submitCurrentInput(): void {
    if (this.isStreaming) {
      this.callbacks.onAbort();
      return;
    }

    const question = this.textareaEl.value.trim();
    if (!question) return;

    if (this.callbacks.isBusy()) {
      this.updateFooterState();
      return;
    }

    this.textareaEl.value = '';
    this.autoResizeTextarea();

    if (this.activeDraft) {
      const draft = this.activeDraft;
      this.activeDraft = null;
      this.callbacks.onSendInitial(draft, question);
    } else if (this.activeThread) {
      this.callbacks.onSendFollowUp(this.activeThread.id, question);
    }
  }

  private autoResizeTextarea(): void {
    this.textareaEl.style.height = 'auto';
    this.textareaEl.style.height = `${Math.min(110, Math.max(34, this.textareaEl.scrollHeight))}px`;
  }

  private getAnchorRange(): Range | null {
    if (this.activeDraft) {
      return this.activeDraft.range.startContainer.isConnected
        ? this.activeDraft.range
        : null;
    }
    if (this.activeThread) {
      return this.callbacks.getRangeForThread(this.activeThread.id);
    }
    return null;
  }

  private schedulePositionUpdate(): void {
    if (this.repositionRaf !== null || !this.isOpen()) return;
    this.repositionRaf = requestAnimationFrame(() => {
      this.repositionRaf = null;
      this.positionCard();
    });
  }

  setHistoryLoading(loading: boolean): void {
    this.historyLoading = loading;
    if (!this.loadHistoryBtnEl) return;
    this.loadHistoryBtnEl.disabled = loading;
    this.loadHistoryBtnEl.textContent = loading
      ? 'Searching chat history…'
      : 'Load Q&A from chat';
  }

  setHistoryHint(text: string): void {
    if (this.historyHintEl) {
      this.historyHintEl.textContent = text;
    }
  }

  /** Apply (or clear, when null) a user-dragged card size. */
  setCustomSize(size: { width: number; height: number } | null): void {
    if (size) {
      this.cardEl.style.width = `${size.width}px`;
      this.cardEl.style.height = `${size.height}px`;
    } else {
      this.cardEl.style.width = '';
      this.cardEl.style.height = '';
    }
  }

  private positionCard(): void {
    if (!this.isOpen()) return;
    if (this.manualPosition) {
      this.clampToViewport();
      return;
    }

    const range = this.getAnchorRange();
    const cardRect = this.cardEl.getBoundingClientRect();
    const cardW = cardRect.width || 356;
    const cardH = cardRect.height || 260;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Fallback centered-right placement for unanchored threads
    if (!range) {
      this.jumpBtnEl.classList.add('git-hidden');
      this.cardEl.style.left = `${Math.max(CARD_MARGIN, vw - cardW - 18)}px`;
      this.cardEl.style.top = `${Math.max(72, Math.min(110, vh - cardH - CARD_MARGIN))}px`;
      return;
    }

    const rect = range.getBoundingClientRect();
    const offScreen = rect.bottom < 0 || rect.top > vh;
    this.jumpBtnEl.classList.toggle('git-hidden', !offScreen);

    // Measure available right gutter from the containing model-response element
    const respEl =
      this.activeDraft?.responseEl ??
      selectors.closest<HTMLElement>(
        range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as Element)
          : range.startContainer.parentElement,
        'modelResponse',
      );
    const respRight = respEl ? respEl.getBoundingClientRect().right : rect.right;
    const rightGutter = vw - respRight;

    const useRightMargin =
      vw >= WIDE_VIEWPORT_MIN && rightGutter >= RIGHT_GUTTER_MIN;

    let left: number;
    let top: number;

    if (useRightMargin) {
      left = Math.min(vw - cardW - 18, Math.max(respRight + 16, vw - cardW - 24));
      top = Math.max(CARD_MARGIN, Math.min(rect.top, vh - cardH - CARD_MARGIN));
    } else if (offScreen) {
      // Pin cleanly to top-right or bottom-right edge depending on scroll direction
      left = Math.max(CARD_MARGIN, vw - cardW - 16);
      top = rect.bottom < 0 ? CARD_MARGIN + 56 : Math.max(CARD_MARGIN, vh - cardH - CARD_MARGIN);
    } else {
      // Narrow viewport popover below (or above if near bottom)
      left = rect.left + rect.width / 2 - cardW / 2;
      left = Math.max(CARD_MARGIN, Math.min(left, vw - cardW - CARD_MARGIN));

      const spaceBelow = vh - rect.bottom - CARD_MARGIN;
      if (spaceBelow >= cardH + 10 || rect.top < cardH + 16) {
        top = Math.min(rect.bottom + 10, vh - cardH - CARD_MARGIN);
      } else {
        top = Math.max(CARD_MARGIN, rect.top - cardH - 10);
      }
    }

    this.cardEl.style.left = `${Math.round(left)}px`;
    this.cardEl.style.top = `${Math.round(top)}px`;
  }

  private clampToViewport(): void {
    const rect = this.cardEl.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - 80));
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - 60));
    if (left !== rect.left) this.cardEl.style.left = `${left}px`;
    if (top !== rect.top) this.cardEl.style.top = `${top}px`;
  }

  private toggleMenu(): void {
    const opening = this.menuEl.classList.contains('git-hidden');
    this.menuEl.classList.toggle('git-hidden', !opening);
    this.menuBtnEl.setAttribute('aria-expanded', String(opening));
  }

  private closeMenu(): void {
    this.menuEl.classList.add('git-hidden');
    this.menuBtnEl.setAttribute('aria-expanded', 'false');
  }

  private readonly handleOutsideClick = (e: Event): void => {
    if (!this.menuEl.classList.contains('git-hidden') && !e.composedPath().includes(this.cardEl)) {
      this.closeMenu();
    }
  };

  private readonly handleViewportChange = (): void => {
    this.schedulePositionUpdate();
  };

  private readonly handleGlobalKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.isOpen()) {
      e.preventDefault();
      this.close();
    }
  };

  private attachScrollListener(): void {
    const scroller = selectors.query<HTMLElement>('scrollContainer');
    if (scroller && scroller !== this.attachedScroller) {
      this.detachScrollListener();
      this.attachedScroller = scroller;
      scroller.addEventListener('scroll', this.handleViewportChange, {
        passive: true,
      });
    }
    window.addEventListener('scroll', this.handleViewportChange, { passive: true });
    window.addEventListener('resize', this.handleViewportChange, { passive: true });
  }

  private detachScrollListener(): void {
    if (this.attachedScroller) {
      this.attachedScroller.removeEventListener('scroll', this.handleViewportChange);
      this.attachedScroller = null;
    }
    window.removeEventListener('scroll', this.handleViewportChange);
    window.removeEventListener('resize', this.handleViewportChange);
  }

  private bindEvents(): void {
    this.headerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as Element).closest('button')) return;
      const rect = this.cardEl.getBoundingClientRect();
      this.dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startLeft: rect.left,
        startTop: rect.top,
      };
      this.manualPosition = true;
      this.headerEl.setPointerCapture(e.pointerId);
    });

    this.headerEl.addEventListener('pointermove', (e) => {
      if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
      const left = Math.max(
        8,
        Math.min(this.dragState.startLeft + e.clientX - this.dragState.startX, window.innerWidth - 80),
      );
      const top = Math.max(
        8,
        Math.min(this.dragState.startTop + e.clientY - this.dragState.startY, window.innerHeight - 60),
      );
      this.cardEl.style.left = `${left}px`;
      this.cardEl.style.top = `${top}px`;
    });

    const endDrag = (e: PointerEvent): void => {
      if (this.dragState && e.pointerId === this.dragState.pointerId) {
        this.dragState = null;
      }
    };
    this.headerEl.addEventListener('pointerup', endDrag);
    this.headerEl.addEventListener('pointercancel', endDrag);

    this.resizeHandleEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const rect = this.cardEl.getBoundingClientRect();
      this.resizeState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startW: rect.width,
        startH: rect.height,
      };
      this.resizeHandleEl.setPointerCapture(e.pointerId);
    });

    this.resizeHandleEl.addEventListener('pointermove', (e) => {
      if (!this.resizeState || e.pointerId !== this.resizeState.pointerId) return;
      const width = Math.max(
        280,
        Math.min(this.resizeState.startW + e.clientX - this.resizeState.startX, Math.min(720, window.innerWidth - 24)),
      );
      const height = Math.max(
        200,
        Math.min(this.resizeState.startH + e.clientY - this.resizeState.startY, window.innerHeight - 24),
      );
      this.cardEl.style.width = `${Math.round(width)}px`;
      this.cardEl.style.height = `${Math.round(height)}px`;
    });

    const endResize = (e: PointerEvent): void => {
      if (!this.resizeState || e.pointerId !== this.resizeState.pointerId) return;
      const rect = this.cardEl.getBoundingClientRect();
      this.resizeState = null;
      this.callbacks.onCustomSizeChange({
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      });
    };
    this.resizeHandleEl.addEventListener('pointerup', endResize);
    this.resizeHandleEl.addEventListener('pointercancel', endResize);

    this.closeBtnEl.addEventListener('click', () => this.close());

    this.menuBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleMenu();
    });

    this.deleteItemEl.addEventListener('click', () => {
      this.closeMenu();
      if (this.activeThread) {
        this.callbacks.onDeleteThread(this.activeThread.id);
      }
    });

    document.addEventListener('click', this.handleOutsideClick, true);

    this.promoteBtnEl.addEventListener('click', () => {
      if (this.activeThread) {
        this.callbacks.onPromoteToMain(this.activeThread.id);
      }
    });

    this.jumpBtnEl.addEventListener('click', () => {
      const range = this.getAnchorRange();
      const target =
        range?.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as Element)
          : range?.startContainer.parentElement;
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    this.textareaEl.addEventListener('input', () => {
      this.autoResizeTextarea();
      this.updateFooterState();
    });

    this.textareaEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        this.submitCurrentInput();
      }
    });

    this.sendBtnEl.addEventListener('click', () => this.submitCurrentInput());

    this.unanchoredBtnEl.addEventListener('click', () => {
      this.unanchoredMenuOpen = !this.unanchoredMenuOpen;
      this.unanchoredMenuEl.classList.toggle('git-hidden', !this.unanchoredMenuOpen);
    });

    document.addEventListener('keydown', this.handleGlobalKeyDown);
  }
}
