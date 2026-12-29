import {
  formatFollowUpPrompt,
  formatInitialPrompt,
  parseInlinePrompt,
} from '../shared/protocol';
import {
  RESPONSE_MIRROR_EXCLUDE_SELECTORS,
  selectors,
} from '../shared/selectors';
import type { InlineTransport, SendQuestionParams } from './transport';

const SCROLL_LOCK_FAILSAFE_MS = 60_000;
const SEND_POLL_TIMEOUT_MS = 1_500;
const SEND_POLL_INTERVAL_MS = 50;
const COMPLETION_IDLE_MS = 400;
const STALL_TIMEOUT_MS = 30_000;
const MIN_COMPLETE_WAIT_MS = 900;

/**
 * Clone and sanitize a Gemini `model-response` element into clean HTML safe for
 * mirroring inside the Shadow DOM comment card.
 */
export function sanitizeMirroredHtml(modelResponseEl: Element): string {
  const contentRoot =
    selectors.query('modelResponseContent', modelResponseEl) ?? modelResponseEl;
  const clone = contentRoot.cloneNode(true) as Element;

  for (const excludeSel of RESPONSE_MIRROR_EXCLUDE_SELECTORS) {
    try {
      clone.querySelectorAll(excludeSel).forEach((node) => node.remove());
    } catch {
      // Ignore selector error
    }
  }

  // Strip inline event handlers and dangerous javascript: URLs
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_ELEMENT);
  let node = walker.nextNode();
  while (node) {
    const el = node as Element;
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if (
        (name === 'href' || name === 'src' || name === 'xlink:href') &&
        (val.startsWith('javascript:') || val.startsWith('data:text/html'))
      ) {
        el.removeAttribute(attr.name);
      }
    }
    node = walker.nextNode();
  }

  return clone.innerHTML.trim();
}

function readComposerText(composer: HTMLElement): string {
  if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
    return composer.value;
  }
  return (composer.innerText ?? composer.textContent ?? '').replace(/\u200B/g, '');
}

function writeComposerText(
  composer: HTMLElement,
  text: string,
  focusComposer: boolean,
): void {
  const prevActive = document.activeElement as HTMLElement | null;

  if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
    if (focusComposer) composer.focus();
    composer.value = text;
    composer.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }),
    );
    composer.dispatchEvent(new Event('change', { bubbles: true }));
    if (!focusComposer && prevActive && prevActive !== composer) {
      prevActive.focus?.();
    }
    return;
  }

  // Contenteditable / rich-textarea / Quill
  composer.focus();

  // Select all existing contents and clear
  const sel = window.getSelection();
  if (sel) {
    const range = document.createRange();
    range.selectNodeContents(composer);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  let inserted = false;
  try {
    document.execCommand('delete', false);
    if (text) {
      inserted = document.execCommand('insertText', false, text);
    } else {
      inserted = true;
    }
  } catch {
    inserted = false;
  }

  // Verify Strategy A succeeded; otherwise fallback to Strategy B
  const current = readComposerText(composer).trim();
  if (!inserted || (text.trim() && !current)) {
    composer.textContent = text;
    composer.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'insertText',
        data: text,
      }),
    );
  }

  if (!focusComposer && prevActive && prevActive !== composer) {
    try {
      prevActive.focus();
    } catch {
      composer.blur();
    }
  }
}

function isButtonEnabled(btn: HTMLElement | null): btn is HTMLElement {
  if (!btn) return false;
  if ((btn as HTMLButtonElement).disabled) return false;
  if (btn.getAttribute('aria-disabled') === 'true') return false;
  const style = window.getComputedStyle(btn);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return true;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ActiveRun {
  threadId: string;
  params: SendQuestionParams;
  aborted: boolean;
  finished: boolean;
  startedAt: number;
  knownTurns: Set<Element>;
  capturedTurn: HTMLElement | null;
  capturedResponse: HTMLElement | null;
  lastHtml: string;
  sawGenerationStart: boolean;
  lastMutationAt: number;
  scrollerObserver: MutationObserver | null;
  responseObserver: MutationObserver | null;
  mirrorRaf: number | null;
  pollInterval: number | null;
  stallTimeout: number | null;
}

/**
 * Approach #3 ("In-Place Illusion") implementation of `InlineTransport`.
 * Submits inline questions to the active Gemini conversation, hides the
 * resulting turns on frame zero, suppresses programmatic auto-scrolling, and
 * mirrors Gemini's live streaming HTML into the anchored comment card.
 */
export class InPlaceTransport implements InlineTransport {
  private activeRun: ActiveRun | null = null;
  private scrollLockFailsafeTimer: number | null = null;
  private userScrollResetTimer: number | null = null;
  private activeScroller: HTMLElement | null = null;
  private scrollerCleanup: (() => void) | null = null;

  isBusy(): boolean {
    if (this.activeRun && !this.activeRun.finished) return true;
    return selectors.isStopButtonActive();
  }

  async sendQuestion(params: SendQuestionParams): Promise<void> {
    if (this.isBusy()) {
      const err = new Error('Wait for Gemini to finish responding…');
      params.onError(err);
      throw err;
    }

    const composer = selectors.query<HTMLElement>('composer');
    if (!composer) {
      const err = new Error(
        'Could not locate Gemini composer input. Check Selector Overrides in the extension popup.',
      );
      params.onError(err);
      throw err;
    }

    const scroller = selectors.query<HTMLElement>('scrollContainer');
    const savedDraft = readComposerText(composer);
    const knownTurns = new Set<Element>(selectors.findTurnContainers());
    const knownResponses = new Set<Element>(
      selectors.queryAll<HTMLElement>('modelResponse'),
    );

    const formattedPrompt = params.isFollowUp
      ? formatFollowUpPrompt(params.threadId, params.question)
      : formatInitialPrompt(
          params.threadId,
          params.quoteExcerpt ?? '',
          params.question,
          params.asideInstruction,
        );

    const run: ActiveRun = {
      threadId: params.threadId,
      params,
      aborted: false,
      finished: false,
      startedAt: Date.now(),
      knownTurns,
      capturedTurn: null,
      capturedResponse: null,
      lastHtml: '',
      sawGenerationStart: false,
      lastMutationAt: Date.now(),
      scrollerObserver: null,
      responseObserver: null,
      mirrorRaf: null,
      pollInterval: null,
      stallTimeout: null,
    };
    this.activeRun = run;

    // 1. Arm scroll lock before touching composer/submit
    if (scroller) {
      this.armScrollLock(scroller);
    }

    // 2. Arm frame-zero turn hiding MutationObserver
    this.attachTurnCaptureObserver(run, scroller ?? document.body, knownResponses);

    // 3. Inject formatted prompt & click Send
    try {
      writeComposerText(composer, formattedPrompt, true);
      const sendBtn = await this.waitForEnabledSendButton();
      if (!sendBtn) {
        throw new Error(
          'Gemini Send button did not become enabled. Check Selector Overrides in popup.',
        );
      }
      sendBtn.click();
    } catch (err) {
      this.restoreDraftIfNeeded(composer, savedDraft);
      this.finishWithError(
        run,
        err instanceof Error ? err : new Error(String(err)),
      );
      throw err;
    }

    // 4. Restore user's main composer draft once Gemini clears the composer
    if (savedDraft.trim()) {
      void this.waitAndRestoreDraft(composer, savedDraft);
    }

    // 5. Start completion & stall monitoring
    this.startCompletionMonitor(run);
  }

  abortActive(): void {
    const run = this.activeRun;
    if (!run || run.finished || run.aborted) return;
    run.aborted = true;

    const stopBtn = selectors.query<HTMLElement>('stopButton');
    if (stopBtn) {
      stopBtn.click();
    }

    window.setTimeout(() => {
      if (run.finished) return;
      if (run.capturedResponse) {
        run.lastHtml = sanitizeMirroredHtml(run.capturedResponse);
      }
      this.finishSuccess(run, run.lastHtml);
    }, 300);
  }

  private async waitForEnabledSendButton(): Promise<HTMLElement | null> {
    const deadline = Date.now() + SEND_POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const btn = selectors.query<HTMLElement>('sendButton');
      if (isButtonEnabled(btn)) {
        return btn;
      }
      await delay(SEND_POLL_INTERVAL_MS);
    }
    return null;
  }

  private async waitAndRestoreDraft(
    composer: HTMLElement,
    savedDraft: string,
  ): Promise<void> {
    const deadline = Date.now() + 800;
    while (Date.now() < deadline) {
      await delay(80);
      const current = readComposerText(composer).trim();
      if (!current) {
        writeComposerText(composer, savedDraft, false);
        return;
      }
    }
  }

  private restoreDraftIfNeeded(composer: HTMLElement, savedDraft: string): void {
    if (!savedDraft.trim()) return;
    try {
      writeComposerText(composer, savedDraft, false);
    } catch {
      // Best-effort draft restore
    }
  }

  private armScrollLock(scroller: HTMLElement): void {
    this.releaseScrollLock();
    this.activeScroller = scroller;
    scroller.dataset.asideScroller = '1';
    document.documentElement.dataset.asideScrollTop = String(scroller.scrollTop);
    document.documentElement.dataset.asideScrollLock = '1';
    delete document.documentElement.dataset.asideUserScrolling;

    const onUserScrollIntent = () => {
      document.documentElement.dataset.asideUserScrolling = '1';
      if (this.userScrollResetTimer !== null) {
        window.clearTimeout(this.userScrollResetTimer);
      }
      this.userScrollResetTimer = window.setTimeout(() => {
        if (this.activeScroller) {
          document.documentElement.dataset.asideScrollTop = String(
            this.activeScroller.scrollTop,
          );
        }
        delete document.documentElement.dataset.asideUserScrolling;
      }, 350);
    };

    scroller.addEventListener('wheel', onUserScrollIntent, { passive: true });
    scroller.addEventListener('touchstart', onUserScrollIntent, { passive: true });
    scroller.addEventListener('pointerdown', onUserScrollIntent, { passive: true });

    this.scrollerCleanup = () => {
      scroller.removeEventListener('wheel', onUserScrollIntent);
      scroller.removeEventListener('touchstart', onUserScrollIntent);
      scroller.removeEventListener('pointerdown', onUserScrollIntent);
    };

    this.scrollLockFailsafeTimer = window.setTimeout(() => {
      this.releaseScrollLock();
    }, SCROLL_LOCK_FAILSAFE_MS);
  }

  private releaseScrollLock(): void {
    delete document.documentElement.dataset.asideScrollLock;
    delete document.documentElement.dataset.asideUserScrolling;
    delete document.documentElement.dataset.asideScrollTop;

    if (this.scrollLockFailsafeTimer !== null) {
      window.clearTimeout(this.scrollLockFailsafeTimer);
      this.scrollLockFailsafeTimer = null;
    }
    if (this.userScrollResetTimer !== null) {
      window.clearTimeout(this.userScrollResetTimer);
      this.userScrollResetTimer = null;
    }
    if (this.scrollerCleanup) {
      this.scrollerCleanup();
      this.scrollerCleanup = null;
    }
    this.activeScroller = null;
  }

  private attachTurnCaptureObserver(
    run: ActiveRun,
    observeTarget: Element,
    knownResponses: Set<Element>,
  ): void {
    const inspectNewNodes = () => {
      if (run.finished) return;

      const currentTurns = selectors.findTurnContainers();
      for (const turn of currentTurns) {
        if (run.knownTurns.has(turn)) continue;

        // Immediately hide on frame zero before paint
        if (!run.capturedTurn) {
          const userQuery = selectors.query('userQuery', turn);
          const rawText = userQuery ? selectors.extractUserQueryText(userQuery) : '';
          const parsed = rawText ? parseInlinePrompt(rawText) : null;

          // Match either explicitly parsed threadId OR the very first new turn inserted right after send
          if (!parsed || parsed.threadId === run.threadId) {
            turn.setAttribute('data-inline-hidden', 'true');
            turn.setAttribute('data-inline-thread-id', run.threadId);
            run.capturedTurn = turn;
            run.lastMutationAt = Date.now();
          }
        }
      }

      // Look for the model-response inside the captured turn (or newly inserted)
      if (!run.capturedResponse) {
        let candidate: HTMLElement | null = null;
        if (run.capturedTurn) {
          candidate = selectors.query<HTMLElement>('modelResponse', run.capturedTurn);
        }
        if (!candidate) {
          const allResponses = selectors.queryAll<HTMLElement>('modelResponse');
          for (const resp of allResponses) {
            if (!knownResponses.has(resp)) {
              candidate = resp;
              resp.setAttribute('data-inline-hidden', 'true');
              resp.setAttribute('data-inline-thread-id', run.threadId);
              break;
            }
          }
        }

        if (candidate) {
          run.capturedResponse = candidate;
          run.sawGenerationStart = true;
          run.lastMutationAt = Date.now();
          this.attachResponseMirrorObserver(run, candidate);
          this.scheduleMirror(run);
        }
      }
    };

    const observer = new MutationObserver(() => {
      inspectNewNodes();
    });

    observer.observe(observeTarget, {
      childList: true,
      subtree: true,
    });
    run.scrollerObserver = observer;
  }

  private attachResponseMirrorObserver(
    run: ActiveRun,
    responseEl: HTMLElement,
  ): void {
    if (run.responseObserver) {
      run.responseObserver.disconnect();
    }
    const observer = new MutationObserver(() => {
      if (run.finished) return;
      run.lastMutationAt = Date.now();
      this.scheduleMirror(run);
    });
    observer.observe(responseEl, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    run.responseObserver = observer;
  }

  private scheduleMirror(run: ActiveRun): void {
    if (run.mirrorRaf !== null || run.finished) return;
    run.mirrorRaf = requestAnimationFrame(() => {
      run.mirrorRaf = null;
      if (run.finished || !run.capturedResponse) return;
      const html = sanitizeMirroredHtml(run.capturedResponse);
      if (html && html !== run.lastHtml) {
        run.lastHtml = html;
        run.params.onStreamHtml(html);
      }
    });
  }

  private startCompletionMonitor(run: ActiveRun): void {
    run.stallTimeout = window.setTimeout(() => {
      if (run.finished) return;
      if (run.lastHtml) {
        this.finishSuccess(run, run.lastHtml);
      } else {
        this.finishWithError(
          run,
          new Error('Timed out waiting for Gemini inline response.'),
        );
      }
    }, STALL_TIMEOUT_MS);

    run.pollInterval = window.setInterval(() => {
      if (run.finished) return;

      const stopActive = selectors.isStopButtonActive();
      if (stopActive) {
        run.sawGenerationStart = true;
      }

      // Check for visible error banners if no response has started
      if (!run.lastHtml && Date.now() - run.startedAt > 1500) {
        const errBanner = selectors.query<HTMLElement>('errorBanner');
        if (errBanner && errBanner.textContent?.trim()) {
          const style = window.getComputedStyle(errBanner);
          if (style.display !== 'none' && style.visibility !== 'hidden') {
            this.finishWithError(
              run,
              new Error(errBanner.textContent.trim().slice(0, 200)),
            );
            return;
          }
        }
      }

      if (run.capturedResponse) {
        const html = sanitizeMirroredHtml(run.capturedResponse);
        if (html && html !== run.lastHtml) {
          run.lastHtml = html;
          run.lastMutationAt = Date.now();
          run.params.onStreamHtml(html);
        }
      }

      const elapsed = Date.now() - run.startedAt;
      const idleMs = Date.now() - run.lastMutationAt;

      if (
        !stopActive &&
        run.capturedResponse &&
        idleMs >= COMPLETION_IDLE_MS &&
        (run.sawGenerationStart || elapsed >= MIN_COMPLETE_WAIT_MS)
      ) {
        const finalHtml = sanitizeMirroredHtml(run.capturedResponse);
        this.finishSuccess(run, finalHtml || run.lastHtml);
      }
    }, 120);
  }

  private cleanupRun(run: ActiveRun): void {
    run.finished = true;
    run.scrollerObserver?.disconnect();
    run.responseObserver?.disconnect();
    if (run.mirrorRaf !== null) {
      cancelAnimationFrame(run.mirrorRaf);
    }
    if (run.pollInterval !== null) {
      window.clearInterval(run.pollInterval);
    }
    if (run.stallTimeout !== null) {
      window.clearTimeout(run.stallTimeout);
    }
    if (this.activeRun === run) {
      this.activeRun = null;
    }
    this.releaseScrollLock();
  }

  private finishSuccess(run: ActiveRun, finalHtml: string): void {
    if (run.finished) return;
    this.cleanupRun(run);
    run.params.onComplete(finalHtml);
  }

  private finishWithError(run: ActiveRun, err: Error): void {
    if (run.finished) return;
    this.cleanupRun(run);
    run.params.onError(err);
  }
}
