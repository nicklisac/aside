import { selectors } from '../../shared/selectors';
import type { InlineThread } from '../../shared/types';

export interface AffectedAsidesSummary {
  hiddenTurnsBelow: number;
  anchoredAtOrBelow: number;
}

/**
 * Count how many hidden/capturing inline turns sit below `editedTurn` in the
 * conversation, and how many active threads are anchored to `editedTurn` or
 * any later visible response (all of which Gemini truncates on prompt edit).
 */
export function countAffectedAsidesForTurn(
  editedTurn: HTMLElement,
  threads: Iterable<InlineThread>,
): AffectedAsidesSummary {
  const turns = selectors.findTurnContainers();
  const editedIdx = turns.indexOf(editedTurn);

  let hiddenTurnsBelow = 0;
  if (editedIdx !== -1) {
    for (let i = editedIdx + 1; i < turns.length; i++) {
      const t = turns[i]!;
      if (
        t.getAttribute('data-inline-hidden') === 'true' ||
        t.getAttribute('data-inline-capturing') === 'true' ||
        t.hasAttribute('data-inline-thread-id')
      ) {
        hiddenTurnsBelow++;
      }
    }
  }

  let anchoredAtOrBelow = 0;
  const visibleResponses = selectors.getVisibleModelResponses();
  const editedResponse = selectors.query<HTMLElement>('modelResponse', editedTurn);
  const editedVisibleIdx = editedResponse
    ? visibleResponses.indexOf(editedResponse)
    : -1;

  if (editedVisibleIdx !== -1) {
    for (const thread of threads) {
      if (thread.anchor && thread.anchor.sourceTurnIndex >= editedVisibleIdx) {
        anchoredAtOrBelow++;
      }
    }
  }

  return { hiddenTurnsBelow, anchoredAtOrBelow };
}

export interface EditGuardCallbacks {
  getThreads: () => Iterable<InlineThread>;
  onRevealHiddenTurns: () => void;
}

/**
 * Watches for clicks on Gemini's native prompt "Edit" button and displays a
 * non-blocking Shadow DOM warning whenever hidden inline turns sit below the
 * edited prompt (since updating an earlier prompt causes Gemini to truncate
 * all subsequent turns on the active branch).
 */
export class EditGuard {
  private readonly bannerEl: HTMLDivElement;
  private readonly titleEl: HTMLDivElement;
  private readonly detailEl: HTMLDivElement;
  private readonly revealBtnEl: HTMLButtonElement;
  private readonly dismissBtnEl: HTMLButtonElement;
  private readonly callbacks: EditGuardCallbacks;
  private enabled = true;

  constructor(container: HTMLElement, callbacks: EditGuardCallbacks) {
    this.callbacks = callbacks;

    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'git-edit-warn git-hidden';
    this.bannerEl.setAttribute('role', 'alert');
    this.bannerEl.innerHTML = `
      <div class="git-edit-warn-icon" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
          <line x1="12" y1="9" x2="12" y2="13"></line>
          <line x1="12" y1="17" x2="12.01" y2="17"></line>
        </svg>
      </div>
      <div class="git-edit-warn-body">
        <div class="git-edit-warn-title"></div>
        <div class="git-edit-warn-detail"></div>
        <div class="git-edit-warn-actions">
          <button type="button" class="git-btn-sm" data-action="reveal">Reveal hidden turns</button>
          <button type="button" class="git-btn-sm" data-action="dismiss">Dismiss</button>
        </div>
      </div>
    `;

    this.titleEl = this.bannerEl.querySelector('.git-edit-warn-title')!;
    this.detailEl = this.bannerEl.querySelector('.git-edit-warn-detail')!;
    this.revealBtnEl = this.bannerEl.querySelector('[data-action="reveal"]')!;
    this.dismissBtnEl = this.bannerEl.querySelector('[data-action="dismiss"]')!;

    this.revealBtnEl.addEventListener('click', () => {
      this.callbacks.onRevealHiddenTurns();
      this.dismiss();
    });
    this.dismissBtnEl.addEventListener('click', () => this.dismiss());

    container.appendChild(this.bannerEl);

    document.addEventListener('click', this.handleDocumentClick, true);
    document.addEventListener('keydown', this.handleKeyDown, true);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.dismiss();
  }

  isVisible(): boolean {
    return !this.bannerEl.classList.contains('git-hidden');
  }

  dismiss(): void {
    this.bannerEl.classList.add('git-hidden');
  }

  destroy(): void {
    document.removeEventListener('click', this.handleDocumentClick, true);
    document.removeEventListener('keydown', this.handleKeyDown, true);
    this.bannerEl.remove();
  }

  private show(summary: AffectedAsidesSummary): void {
    const parts: string[] = [];
    if (summary.hiddenTurnsBelow > 0) {
      parts.push(
        `${summary.hiddenTurnsBelow} hidden aside turn${summary.hiddenTurnsBelow === 1 ? '' : 's'} below`,
      );
    }
    if (summary.anchoredAtOrBelow > 0) {
      parts.push(
        `${summary.anchoredAtOrBelow} anchored thread${summary.anchoredAtOrBelow === 1 ? '' : 's'} at or below this turn`,
      );
    }

    this.titleEl.textContent = `Heads up: editing this prompt affects ${parts.join(' and ')}`;
    this.detailEl.textContent =
      'Updating an earlier prompt causes Gemini to drop all subsequent turns from its chat history (including hidden aside turns). Cached cards in this browser stay readable if their highlighted turn remains, but Gemini will lose those asides.';

    this.revealBtnEl.classList.toggle('git-hidden', summary.hiddenTurnsBelow === 0);
    this.bannerEl.classList.remove('git-hidden');
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.isVisible()) {
      this.dismiss();
    }
  };

  private readonly handleDocumentClick = (e: MouseEvent): void => {
    if (!this.enabled) return;
    const target = e.target as Element | null;
    if (!target || target.closest?.('#aside-host')) return;

    // Auto-dismiss if user clicks Cancel or Update inside an active prompt editor
    if (this.isVisible()) {
      const btn = target.closest('button');
      const label = (
        btn?.getAttribute('aria-label') ||
        btn?.textContent ||
        ''
      )
        .trim()
        .toLowerCase();
      if (btn && (label === 'cancel' || label === 'update')) {
        this.dismiss();
        return;
      }
    }

    const editBtn = selectors.closest<HTMLElement>(target, 'editPromptButton');
    if (!editBtn) return;

    const editedTurn =
      selectors.closest<HTMLElement>(editBtn, 'turnContainer') ??
      selectors.closest<HTMLElement>(editBtn, 'userQuery')?.parentElement ??
      null;
    if (!editedTurn) return;

    const summary = countAffectedAsidesForTurn(
      editedTurn,
      this.callbacks.getThreads(),
    );
    if (summary.hiddenTurnsBelow > 0 || summary.anchoredAtOrBelow > 0) {
      this.show(summary);
    } else {
      this.dismiss();
    }
  };
}
