import {
  generateThreadId,
  normalizeQuoteExcerpt,
  parseInlinePrompt,
} from '../shared/protocol';
import { selectors } from '../shared/selectors';
import {
  DEFAULT_SETTINGS,
  getChatThreads,
  getSettings,
  migrateChatThreads,
  onSettingsChanged,
  saveHealthStatus,
  saveSettings,
  getDeletedThreadIds,
  markThreadDeleted,
  saveThreadRecord,
} from '../shared/storage';
import type {
  ExtensionSettings,
  HealthStatus,
  InlineMessage,
  InlineThread,
  InlineThreadRecord,
  PopupMessage,
  StatusResponse,
} from '../shared/types';
import { createTextQuoteSelector } from './anchor';
import { Highlighter } from './highlighter';
import { InPlaceTransport, sanitizeMirroredHtml } from './inplace-transport';
import { GeminiRouter } from './router';
import type { InlineTransport } from './transport';
import { SelectionPill } from './ui/selection-pill';
import { ShadowHost } from './ui/shadow-host';
import { ThreadCard, type DraftContext } from './ui/thread-card';

class GeminiInlineController {
  private settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
  private readonly threads = new Map<string, InlineThread>();
  private readonly pendingUnsavedRecords: Record<string, InlineThreadRecord> = {};
  /** Session-scoped tombstones for deletes made before a chat ID exists. */
  private readonly deletedSessionIds = new Set<string>();
  private lastHealth: HealthStatus = {
    ok: true,
    checkedAt: Date.now(),
    url: location.href,
    missing: [],
    details: {},
  };

  private readonly highlighter = new Highlighter();
  private readonly transport: InlineTransport = new InPlaceTransport();
  private readonly router = new GeminiRouter();
  private shadowHost!: ShadowHost;
  private selectionPill!: SelectionPill;
  private threadCard!: ThreadCard;
  private activeModelMsg: InlineMessage | null = null;
  private hydrateInFlight = false;
  private hydrateQueued = false;

  async init(): Promise<void> {
    this.settings = await getSettings();
    selectors.setOverrides(this.settings.selectorOverrides);

    this.shadowHost = new ShadowHost(
      (theme) => {
        this.highlighter.setTheme(theme);
      },
      (patch) => {
        void saveSettings(patch).then((next) => this.applySettings(next));
      },
    );
    this.shadowHost.setFontSize(this.settings.fontSize);
    this.shadowHost.setThemePreference(this.settings.theme);
    this.shadowHost.setCardWidth(this.settings.cardWidth);
    this.highlighter.setTheme(this.shadowHost.theme);
    this.highlighter.setRevealHidden(this.settings.revealHiddenTurns);
    this.highlighter.setEnabled(this.settings.enabled);
    this.highlighter.install((threadId) => {
      const thread = this.threads.get(threadId);
      if (!thread) return;
      this.highlighter.setActiveThread(threadId);
      this.threadCard.openThread(thread, false);
      // Re-check the DOM in case the exchange turns rendered but a
      // mutation-triggered hydration was missed.
      void this.hydrateFromDom();
    });

    this.selectionPill = new SelectionPill(
      this.shadowHost.rootEl,
      (payload) => this.handleAskInlineSelection(payload),
    );
    this.selectionPill.setEnabled(this.settings.enabled);

    this.threadCard = new ThreadCard(this.shadowHost.rootEl, {
      onSendInitial: (draft, question) => void this.handleSendInitial(draft, question),
      onSendFollowUp: (threadId, question) =>
        void this.handleSendFollowUp(threadId, question),
      onAbort: () => {
        if (this.activeModelMsg) {
          this.activeModelMsg.stopped = true;
        }
        this.transport.abortActive();
      },
      onDeleteThread: (threadId) => void this.handleDeleteThread(threadId),
      onPromoteToMain: (threadId) => this.handlePromoteToMain(threadId),
      onRetry: (threadId) => void this.handleRetry(threadId),
      onRevealHiddenTurns: () => void this.handleRevealHiddenTurns(),
      onClose: () => this.highlighter.setActiveThread(null),
      onOpenUnanchored: (threadId) => {
        const thread = this.threads.get(threadId);
        if (!thread) return;
        this.highlighter.setActiveThread(threadId);
        this.threadCard.openThread(thread, false);
        void this.hydrateFromDom();
      },
      onCustomSizeChange: (size) => {
        void saveSettings({ customSize: size });
      },
      onLoadHistoryFromChat: (threadId) => void this.handleLoadHistoryFromChat(threadId),
      getRangeForThread: (threadId) => this.highlighter.getRange(threadId),
      isBusy: () => this.transport.isBusy(),
    });
    this.threadCard.setCustomSize(this.settings.customSize);

    onSettingsChanged((next) => this.applySettings(next));
    this.bindRuntimeMessages();

    this.router.start({
      onRouteChange: (newChatId, prevChatId) =>
        void this.handleRouteChange(newChatId, prevChatId),
      onTurnsMutated: () => void this.hydrateFromDom(),
    });

    await this.hydrateFromDom();
    // Gemini renders history lazily; retry in case turns arrive after the
    // first pass (or a MutationObserver event was missed).
    window.setTimeout(() => void this.hydrateFromDom(), 1200);
    window.setTimeout(() => void this.hydrateFromDom(), 4000);
    this.scheduleHealthCheck(800);
  }

  private applySettings(next: ExtensionSettings): void {
    this.settings = next;
    selectors.setOverrides(next.selectorOverrides);
    this.shadowHost.setFontSize(next.fontSize);
    this.shadowHost.setThemePreference(next.theme);
    this.shadowHost.setCardWidth(next.cardWidth);
    this.threadCard.setCustomSize(next.customSize);
    this.highlighter.setRevealHidden(next.revealHiddenTurns);
    this.highlighter.setEnabled(next.enabled);
    this.selectionPill.setEnabled(next.enabled);

    if (!next.enabled) {
      this.threadCard.close();
    } else {
      void this.hydrateFromDom();
    }
    this.scheduleHealthCheck(150);
  }

  private bindRuntimeMessages(): void {
    if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
    chrome.runtime.onMessage.addListener(
      (message: PopupMessage, _sender, sendResponse) => {
        if (message?.type === 'ASIDE_GET_STATUS') {
          this.lastHealth = selectors.runHealthCheck();
          void saveHealthStatus(this.lastHealth);
          const unanchoredCount = Array.from(this.threads.values()).filter(
            (t) => t.unanchored,
          ).length;
          const resp: StatusResponse = {
            health: this.lastHealth,
            chatId: this.router.chatId,
            threadCount: this.threads.size,
            unanchoredCount,
            busy: this.transport.isBusy(),
          };
          sendResponse(resp);
          return true;
        }
        if (message?.type === 'ASIDE_SETTINGS_UPDATED') {
          void getSettings().then((s) => this.applySettings(s));
          sendResponse({ ok: true });
          return true;
        }
        return false;
      },
    );
  }

  private scheduleHealthCheck(delayMs: number): void {
    window.setTimeout(() => {
      this.lastHealth = selectors.runHealthCheck();
      void saveHealthStatus(this.lastHealth);
    }, delayMs);
  }

  private async handleRouteChange(
    newChatId: string | null,
    prevChatId: string | null,
  ): Promise<void> {
    // Migrate in-memory threads created on unsaved `/app` once Gemini assigns an ID
    if (prevChatId === null && newChatId !== null) {
      const unsavedKeys = Object.keys(this.pendingUnsavedRecords);
      if (unsavedKeys.length > 0) {
        await migrateChatThreads(newChatId, { ...this.pendingUnsavedRecords });
        for (const k of unsavedKeys) {
          delete this.pendingUnsavedRecords[k];
        }
        await this.hydrateFromDom();
        this.scheduleHealthCheck(600);
        return;
      }
    }

    // Switching to a different chat: reset state cleanly
    this.threadCard.close();
    this.highlighter.clear();
    this.threads.clear();

    await this.hydrateFromDom();
    this.scheduleHealthCheck(800);
  }

  /**
   * Scan rendered DOM turns, hide all `[Inline #...]` exchanges immediately,
   * hydrate thread messages, merge local anchor metadata, and re-anchor ranges.
   */
  private async hydrateFromDom(): Promise<void> {
    if (!this.settings.enabled) return;

    // 1. Synchronous pass: hide inline turns immediately to avoid flash
    const turns = selectors.findTurnContainers();
    const domGroups = new Map<
      string,
      { quoteExcerpt?: string; messages: InlineMessage[] }
    >();

    for (let i = 0; i < turns.length; i++) {
      const turn = turns[i]!;
      try {
        const userQueryEl = selectors.query('userQuery', turn);
        if (!userQueryEl) continue;

        const rawUserText = selectors.extractUserQueryText(userQueryEl);
        if (!rawUserText) continue;

        const parsed = parseInlinePrompt(rawUserText);
        if (!parsed) continue;

        turn.setAttribute('data-inline-hidden', 'true');
        turn.setAttribute('data-inline-thread-id', parsed.threadId);

        let group = domGroups.get(parsed.threadId);
        if (!group) {
          group = { quoteExcerpt: parsed.quoteExcerpt, messages: [] };
          domGroups.set(parsed.threadId, group);
        } else if (!group.quoteExcerpt && parsed.quoteExcerpt) {
          group.quoteExcerpt = parsed.quoteExcerpt;
        }

        group.messages.push({
          id: `dom-u-${parsed.threadId}-${i}`,
          role: 'user',
          text: parsed.cleanQuestion,
          createdAt: i,
        });

        const responseEl = selectors.query('modelResponse', turn);
        if (responseEl) {
          const html = sanitizeMirroredHtml(responseEl);
          if (html) {
            group.messages.push({
              id: `dom-m-${parsed.threadId}-${i}`,
              role: 'model',
              html,
              createdAt: i,
            });
          }
        }
      } catch (err) {
        // One malformed turn must not abort hiding/rebuilding the rest.
        console.warn('[Aside] Skipping malformed turn during hydration:', err);
      }
    }

    if (this.hydrateInFlight) {
      // Don't discard this pass: a briefly-rendered turn may only ever be
      // seen here. Re-run once the current hydration completes.
      this.hydrateQueued = true;
      return;
    }
    this.hydrateInFlight = true;

    try {
      const chatId = this.router.chatId;
      const storedRecords: Record<string, InlineThreadRecord> = chatId
        ? await getChatThreads(chatId)
        : this.pendingUnsavedRecords;
      const deletedIds = chatId ? await getDeletedThreadIds(chatId) : new Set<string>();

      for (const [threadId, group] of domGroups) {
        if (deletedIds.has(threadId) || this.deletedSessionIds.has(threadId)) continue;
        const existing = this.threads.get(threadId);
        const stored = storedRecords[threadId];
        const isStreamingNow = existing?.messages.some((m) => m.streaming);

        if (existing) {
          if (!isStreamingNow && group.messages.length >= existing.messages.length) {
            existing.messages = group.messages;
            // Backfill storage so DOM recovery is permanent for legacy
            // threads that predate message persistence.
            if (group.messages.length > (stored?.messages?.length ?? 0)) {
              void this.persistThreadMessages(existing);
            }
          }
          if (!existing.anchor && stored?.anchor) {
            existing.anchor = stored.anchor;
          }
          if (!existing.quoteExcerpt && (group.quoteExcerpt ?? stored?.quoteExcerpt)) {
            existing.quoteExcerpt = group.quoteExcerpt ?? stored?.quoteExcerpt ?? '';
          }
        } else {
          this.threads.set(threadId, {
            id: threadId,
            anchor: stored?.anchor ?? null,
            quoteExcerpt:
              group.quoteExcerpt ?? stored?.quoteExcerpt ?? stored?.anchor.exact ?? '',
            createdAt: stored?.createdAt ?? Date.now(),
            messages: group.messages,
            unanchored: false,
          });
        }
      }

      // Gemini's scroller renders turns lazily, so inline turns may not be
      // in the DOM yet on refresh. Restore threads from stored records so
      // they stay accessible (highlight or unanchored drawer); messages
      // merge in when the turns render.
      for (const [threadId, stored] of Object.entries(storedRecords)) {
        if (this.threads.has(threadId)) continue;
        if (deletedIds.has(threadId) || this.deletedSessionIds.has(threadId)) continue;
        if (!stored.anchor) continue;
        this.threads.set(threadId, {
          id: threadId,
          anchor: stored.anchor,
          quoteExcerpt: stored.quoteExcerpt ?? stored.anchor.exact ?? '',
          createdAt: stored.createdAt ?? Date.now(),
          // Restored history; never resume a stale streaming state.
          messages: (stored.messages ?? []).map((m) => ({ ...m, streaming: false })),
          unanchored: false,
        });
      }

      const visibleResponses = selectors.getVisibleModelResponses();
      this.highlighter.reanchorAll(this.threads.values(), visibleResponses);

      // Persist any storage-miss threads that successfully auto-recovered their anchor.
      // Isolated so a storage failure can't skip the UI refresh below.
      if (chatId) {
        try {
          for (const thread of this.threads.values()) {
            if (thread.anchor && !storedRecords[thread.id]) {
              await saveThreadRecord(chatId, {
                id: thread.id,
                anchor: thread.anchor,
                quoteExcerpt: thread.quoteExcerpt,
                createdAt: thread.createdAt,
                messages: thread.messages,
              });
            }
          }
        } catch (err) {
          console.warn('[Aside] Failed to persist recovered anchors:', err);
        }
      }

      // Refresh open card and unanchored drawer
      if (this.threadCard.openThreadId) {
        const active = this.threads.get(this.threadCard.openThreadId);
        if (active) {
          this.threadCard.updateThread(active);
        }
      }

      const unanchored = Array.from(this.threads.values()).filter(
        (t) => t.unanchored,
      );
      this.threadCard.updateUnanchoredDrawer(unanchored);

      console.info(
        `[Aside] Hydration: ${turns.length} turns scanned, ${domGroups.size} inline group(s), ${this.threads.size} thread(s), ${unanchored.length} unanchored`,
      );

      if (domGroups.size === 0 && turns.length > 0) {
        // Diagnose why no headers parsed: show what the first query looks like.
        try {
          const firstQuery = selectors.query('userQuery', turns[0]!);
          console.info(
            '[Aside] No inline headers parsed. First user-query text:',
            JSON.stringify(
              firstQuery ? selectors.extractUserQueryText(firstQuery) : null,
            )?.slice(0, 300),
          );
        } catch {
          // Diagnostic only
        }
      }

      if (domGroups.size > 0 && this.threads.size === 0) {
        console.warn(
          '[Aside] Hydration hid inline turns but rebuilt no threads.',
          { domGroups: domGroups.size, chatId },
        );
      }
    } finally {
      this.hydrateInFlight = false;
      if (this.hydrateQueued) {
        this.hydrateQueued = false;
        void this.hydrateFromDom();
      }
    }
  }

  private handleAskInlineSelection(payload: DraftContext): void {
    this.highlighter.setActiveThread(null);
    this.threadCard.openDraft(payload);
  }

  private async handleSendInitial(
    draft: DraftContext,
    question: string,
  ): Promise<void> {
    const visibleResponses = selectors.getVisibleModelResponses();
    const sourceTurnIndex = Math.max(0, visibleResponses.indexOf(draft.responseEl));
    const anchor = createTextQuoteSelector(
      draft.range,
      draft.responseEl,
      sourceTurnIndex,
    );

    const threadId = generateThreadId(6);
    const quoteExcerpt = normalizeQuoteExcerpt(draft.quoteText, 100);
    const now = Date.now();

    const userMsg: InlineMessage = {
      id: `u-${now}`,
      role: 'user',
      text: question,
      createdAt: now,
    };
    const modelMsg: InlineMessage = {
      id: `m-${now}`,
      role: 'model',
      html: '',
      streaming: true,
      createdAt: now,
    };

    const thread: InlineThread = {
      id: threadId,
      anchor,
      quoteExcerpt,
      createdAt: now,
      messages: [userMsg, modelMsg],
      unanchored: !anchor,
    };

    this.threads.set(threadId, thread);
    if (anchor) {
      this.highlighter.setRange(threadId, draft.range);
      const record: InlineThreadRecord = {
        id: threadId,
        anchor,
        quoteExcerpt,
        createdAt: now,
      };
      const chatId = this.router.chatId;
      if (chatId) {
        await saveThreadRecord(chatId, record);
      } else {
        this.pendingUnsavedRecords[threadId] = record;
      }
    }

    this.highlighter.setActiveThread(threadId);
    this.threadCard.openThread(thread, false);

    await this.dispatchQuestion(thread, modelMsg, question, false);
    await this.persistThreadMessages(thread);
  }

  private async handleSendFollowUp(
    threadId: string,
    question: string,
  ): Promise<void> {
    const thread = this.threads.get(threadId);
    if (!thread) return;

    const now = Date.now();
    const userMsg: InlineMessage = {
      id: `u-${now}`,
      role: 'user',
      text: question,
      createdAt: now,
    };
    const modelMsg: InlineMessage = {
      id: `m-${now}`,
      role: 'model',
      html: '',
      streaming: true,
      createdAt: now,
    };

    thread.messages.push(userMsg, modelMsg);

    this.threadCard.updateThread(thread);
    await this.dispatchQuestion(thread, modelMsg, question, true);
    await this.persistThreadMessages(thread);
  }

  /** Persist a thread's Q&A so history survives refresh without DOM turns. */
  private async persistThreadMessages(thread: InlineThread): Promise<void> {
    if (!thread.anchor) return;
    const record: InlineThreadRecord = {
      id: thread.id,
      anchor: thread.anchor,
      quoteExcerpt: thread.quoteExcerpt,
      createdAt: thread.createdAt,
      messages: thread.messages,
    };
    const chatId = this.router.chatId;
    if (chatId) {
      await saveThreadRecord(chatId, record);
    } else {
      this.pendingUnsavedRecords[thread.id] = record;
    }
  }

  private async dispatchQuestion(
    thread: InlineThread,
    modelMsg: InlineMessage,
    question: string,
    isFollowUp: boolean,
  ): Promise<void> {
    this.activeModelMsg = modelMsg;

    try {
      await this.transport.sendQuestion({
        threadId: thread.id,
        quoteExcerpt: thread.quoteExcerpt,
        question,
        isFollowUp,
        asideInstruction: this.settings.asideInstruction,
        onStreamHtml: (html) => {
          modelMsg.html = html;
          modelMsg.streaming = true;
          this.threadCard.updateThread(thread);
        },
        onComplete: (finalHtml) => {
          modelMsg.html = finalHtml || modelMsg.html || '(No response text)';
          modelMsg.streaming = false;
          if (this.activeModelMsg === modelMsg) {
            this.activeModelMsg = null;
          }
          this.threadCard.updateThread(thread);
          // sendQuestion() resolves before streaming finishes, so persist
          // here — this is the only point where messages are complete.
          void this.persistThreadMessages(thread);
        },
        onError: (err) => {
          modelMsg.streaming = false;
          modelMsg.error = err.message || 'Failed to get inline reply.';
          if (this.activeModelMsg === modelMsg) {
            this.activeModelMsg = null;
          }
          this.threadCard.updateThread(thread);
          void this.persistThreadMessages(thread);
        },
      });
    } catch {
      if (this.activeModelMsg === modelMsg) {
        this.activeModelMsg = null;
      }
    }
  }

  /**
   * Scroll the chat scroller in steps (bottom first, then top), hydrating as
   * turns render, until the target thread's messages appear. Restores the
   * original scroll position afterwards. Used for legacy threads whose
   * messages were never persisted and whose turns are virtualized away.
   */
  private async handleLoadHistoryFromChat(threadId: string): Promise<void> {
    const thread = this.threads.get(threadId);
    if (!thread || thread.messages.length > 0) return;

    const scroller = selectors.query<HTMLElement>('scrollContainer');
    const getScroll = (): number =>
      scroller ? scroller.scrollTop : window.scrollY;
    const setScroll = (value: number): void => {
      if (scroller) {
        scroller.scrollTop = value;
      } else {
        window.scrollTo(0, value);
      }
    };
    const maxScroll = (): number =>
      scroller
        ? Math.max(0, scroller.scrollHeight - scroller.clientHeight)
        : Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const stepSize = (): number =>
      Math.max(200, (scroller?.clientHeight ?? window.innerHeight) * 0.9);

    const start = getScroll();
    try {
      for (const direction of [1, -1] as const) {
        let pos = direction === 1 ? 0 : maxScroll();
        for (let i = 0; i < 30; i++) {
          setScroll(pos);
          await new Promise((resolve) => window.setTimeout(resolve, 300));
          await this.hydrateFromDom();
          if ((this.threads.get(threadId)?.messages.length ?? 0) > 0) {
            return;
          }
          if (direction === 1 && pos >= maxScroll()) break;
          if (direction === -1 && pos <= 0) break;
          pos = Math.max(0, Math.min(maxScroll(), pos + direction * stepSize()));
        }
      }
    } finally {
      setScroll(start);
      this.threadCard.setHistoryLoading(false);
    }
  }

  private async handleDeleteThread(threadId: string): Promise<void> {
    const thread = this.threads.get(threadId);
    if (!thread) return;
    if (thread.messages.some((m) => m.streaming)) return;

    const quote = thread.quoteExcerpt
      ? `\u201C${normalizeQuoteExcerpt(thread.quoteExcerpt, 80)}\u201D`
      : `thread #${threadId}`;
    if (!window.confirm(`Delete this aside about ${quote}?`)) return;

    this.threads.delete(threadId);
    this.highlighter.remove(threadId);
    if (this.threadCard.openThreadId === threadId) {
      this.threadCard.close();
    }

    this.deletedSessionIds.add(threadId);
    const chatId = this.router.chatId;
    if (chatId) {
      await markThreadDeleted(chatId, threadId);
    } else {
      delete this.pendingUnsavedRecords[threadId];
    }

    const unanchored = Array.from(this.threads.values()).filter(
      (t) => t.unanchored,
    );
    this.threadCard.updateUnanchoredDrawer(unanchored);
  }

  private handlePromoteToMain(threadId: string): void {
    const thread = this.threads.get(threadId);
    if (!thread) return;

    const composer = selectors.query<HTMLElement>('composer');
    if (!composer) return;

    const lastUser = [...thread.messages].reverse().find((m) => m.role === 'user');
    const summaryPrompt = `Continuing from our inline clarification about "${normalizeQuoteExcerpt(thread.quoteExcerpt, 80)}"${
      lastUser?.text ? ` (${normalizeQuoteExcerpt(lastUser.text, 80)})` : ''
    }: `;

    composer.focus();
    if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
      composer.value = composer.value
        ? `${composer.value.trimEnd()}\n${summaryPrompt}`
        : summaryPrompt;
      composer.dispatchEvent(new InputEvent('input', { bubbles: true }));
    } else {
      try {
        document.execCommand('insertText', false, summaryPrompt);
      } catch {
        composer.textContent = `${composer.textContent ?? ''}${summaryPrompt}`;
        composer.dispatchEvent(new InputEvent('input', { bubbles: true }));
      }
    }
    this.threadCard.close();
  }

  private async handleRetry(threadId: string): Promise<void> {
    const thread = this.threads.get(threadId);
    if (!thread) return;

    const lastModel = thread.messages[thread.messages.length - 1];
    const lastUser = thread.messages[thread.messages.length - 2];
    if (!lastModel || lastModel.role !== 'model' || !lastUser || lastUser.role !== 'user') {
      return;
    }

    lastModel.error = undefined;
    lastModel.html = '';
    lastModel.streaming = true;
    this.threadCard.updateThread(thread);

    const isFollowUp = thread.messages.length > 2;
    await this.dispatchQuestion(thread, lastModel, lastUser.text ?? '', isFollowUp);
    await this.persistThreadMessages(thread);
  }

  private async handleRevealHiddenTurns(): Promise<void> {
    const next = await saveSettings({ revealHiddenTurns: true });
    this.applySettings(next);
  }
}

const controller = new GeminiInlineController();
void controller.init();
