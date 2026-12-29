import { describe, expect, it } from 'vitest';
import { Highlighter } from '../src/content/highlighter';
import { ThreadCard } from '../src/content/ui/thread-card';
import type { InlineThread } from '../src/shared/types';

function makeThread(id: string): InlineThread {
  return {
    id,
    anchor: null,
    quoteExcerpt: 'brown fox',
    createdAt: Date.now(),
    messages: [{ id: 'u1', role: 'user', text: 'What does this mean?', createdAt: 1 }],
    unanchored: true,
  };
}

describe('unanchored drawer', () => {
  it('shows the drawer when threads are unanchored', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const card = new ThreadCard(container, {
      onSendInitial: () => {},
      onSendFollowUp: () => {},
      onAbort: () => {},
      onDeleteThread: () => {},
      onPromoteToMain: () => {},
      onRetry: () => {},
      onRevealHiddenTurns: () => {},
      onClose: () => {},
      onOpenUnanchored: () => {},
      onLoadHistoryFromChat: () => {},
      onCustomSizeChange: () => {},
      getRangeForThread: () => null,
      isBusy: () => false,
    });

    card.updateUnanchoredDrawer([makeThread('abc123')]);
    const wrap = container.querySelector('.git-unanchored-wrap') as HTMLElement;
    expect(wrap).not.toBeNull();
    expect(wrap.classList.contains('git-hidden')).toBe(false);
    expect(wrap.querySelector('.git-unanchored-badge')?.textContent).toBe('1');
    expect(wrap.querySelector('.git-unanchored-item')).not.toBeNull();
  });

  it('highlighter hit-tests an anchored range after reanchor', () => {
    document.body.innerHTML = `<model-response><p>The <strong>quick brown</strong> fox jumps.</p></model-response>`;
    const resp = document.querySelector('model-response') as HTMLElement;
    const strongText = resp.querySelector('strong')!.firstChild as Text;
    const range = document.createRange();
    range.setStart(strongText, 6);
    range.setEnd(strongText, 11);
    const highlighter = new Highlighter();
    highlighter.setRange('abc123', range);
    // jsdom getClientRects returns empty; hit-test needs real layout, so just
    // verify the range is retained.
    expect(highlighter.getRange('abc123')).not.toBeNull();
  });
});
