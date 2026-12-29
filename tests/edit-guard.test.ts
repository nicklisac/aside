import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EditGuard,
  countAffectedAsidesForTurn,
} from '../src/content/ui/edit-guard';
import type { InlineThread } from '../src/shared/types';

function buildConversation(): {
  turn1: HTMLElement;
  turn2: HTMLElement;
  inlineTurn: HTMLElement;
  turn3: HTMLElement;
} {
  document.body.innerHTML = `
    <infinite-scroller class="chat-history">
      <div class="conversation-container" id="t1">
        <user-query>
          <div class="query-text"><div class="query-text-line">First question</div></div>
          <button aria-label="Edit text" id="edit-1">Edit</button>
        </user-query>
        <model-response><div class="markdown-main-panel"><p>First answer</p></div></model-response>
      </div>
      <div class="conversation-container" id="t2">
        <user-query>
          <div class="query-text"><div class="query-text-line">Second question</div></div>
          <button aria-label="Edit text" id="edit-2">Edit</button>
        </user-query>
        <model-response><div class="markdown-main-panel"><p>Second answer</p></div></model-response>
      </div>
      <div class="conversation-container" id="t-inline" data-inline-hidden="true" data-inline-thread-id="abc123">
        <user-query>
          <div class="query-text"><div class="query-text-line">[Inline #abc123 | "First"] Clarify?</div></div>
        </user-query>
        <model-response><div class="markdown-main-panel"><p>Clarification</p></div></model-response>
      </div>
      <div class="conversation-container" id="t3">
        <user-query>
          <div class="query-text"><div class="query-text-line">Final question</div></div>
          <button aria-label="Edit text" id="edit-3">Edit</button>
          <button id="cancel-btn">Cancel</button>
        </user-query>
        <model-response><div class="markdown-main-panel"><p>Final answer</p></div></model-response>
      </div>
    </infinite-scroller>
  `;
  return {
    turn1: document.getElementById('t1')!,
    turn2: document.getElementById('t2')!,
    inlineTurn: document.getElementById('t-inline')!,
    turn3: document.getElementById('t3')!,
  };
}

describe('EditGuard', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('counts hidden inline turns below and threads anchored at or below an edited turn', () => {
    const { turn1, turn2, turn3 } = buildConversation();
    const threads: InlineThread[] = [
      {
        id: 'abc123',
        anchor: { sourceTurnIndex: 0, exact: 'First', prefix: '', suffix: '' },
        quoteExcerpt: 'First',
        createdAt: 1,
        messages: [],
        unanchored: false,
      },
      {
        id: 'def456',
        anchor: { sourceTurnIndex: 1, exact: 'Second', prefix: '', suffix: '' },
        quoteExcerpt: 'Second',
        createdAt: 2,
        messages: [],
        unanchored: false,
      },
    ];

    expect(countAffectedAsidesForTurn(turn1, threads)).toEqual({
      hiddenTurnsBelow: 1,
      anchoredAtOrBelow: 2,
    });
    expect(countAffectedAsidesForTurn(turn2, threads)).toEqual({
      hiddenTurnsBelow: 1,
      anchoredAtOrBelow: 1,
    });
    expect(countAffectedAsidesForTurn(turn3, threads)).toEqual({
      hiddenTurnsBelow: 0,
      anchoredAtOrBelow: 0,
    });
  });

  it('shows warning banner when clicking Edit above hidden inline turns and stays silent below them', () => {
    buildConversation();
    const host = document.createElement('div');
    host.id = 'aside-host';
    document.body.appendChild(host);

    const onReveal = vi.fn();
    const guard = new EditGuard(host, {
      getThreads: () => [],
      onRevealHiddenTurns: onReveal,
    });

    // Clicking Edit on turn 3 (below all hidden turns) -> stays hidden
    document.getElementById('edit-3')!.click();
    expect(guard.isVisible()).toBe(false);

    // Clicking Edit on turn 2 (above 1 hidden inline turn) -> shows banner
    document.getElementById('edit-2')!.click();
    expect(guard.isVisible()).toBe(true);
    expect(host.textContent).toContain('1 hidden aside turn below');

    // Clicking Cancel in Gemini auto-dismisses the warning
    document.getElementById('cancel-btn')!.click();
    expect(guard.isVisible()).toBe(false);

    // Clicking Reveal button invokes callback and dismisses
    document.getElementById('edit-1')!.click();
    expect(guard.isVisible()).toBe(true);
    (host.querySelector('[data-action="reveal"]') as HTMLButtonElement).click();
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(guard.isVisible()).toBe(false);

    guard.destroy();
  });
});
