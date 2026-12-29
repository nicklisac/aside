import { describe, expect, it } from 'vitest';
import { createTextQuoteSelector } from '../src/content/anchor';
import { Highlighter } from '../src/content/highlighter';
import { selectors } from '../src/shared/selectors';
import type { InlineThread } from '../src/shared/types';

function buildChatDom(): { sourceResp: HTMLElement } {
  document.body.innerHTML = `
    <infinite-scroller class="chat-history">
      <div class="conversation-container">
        <user-query><div class="query-text"><div class="query-text-line">Explain the quick brown fox.</div></div></user-query>
        <model-response><div class="markdown-main-panel"><p>The <strong>quick brown</strong> <code>fox</code> jumps over the lazy dog.</p></div></model-response>
      </div>
      <div class="conversation-container">
        <user-query><div class="query-text"><div class="query-text-line">[Inline #abc123 | "brown fox"] What does this mean? (Aside: Answer concisely.)</div></div></user-query>
        <model-response><div class="markdown-main-panel"><p>It is a pangram.</p></div></model-response>
      </div>
    </infinite-scroller>`;
  const sourceResp = document.querySelectorAll('model-response')[0] as HTMLElement;
  return { sourceResp };
}

describe('refresh rehydration', () => {
  it('re-anchors a stored thread after the DOM is rebuilt from scratch', () => {
    // Live session: user selects "brown fox" and an anchor is stored.
    const { sourceResp } = buildChatDom();
    const strongText = sourceResp.querySelector('strong')!.firstChild as Text;
    const codeText = sourceResp.querySelector('code')!.firstChild as Text;
    const range = document.createRange();
    range.setStart(strongText, 6);
    range.setEnd(codeText, 3);
    const anchor = createTextQuoteSelector(range, sourceResp, 0)!;
    expect(anchor.exact).toBe('brown fox');

    // Refresh: DOM is rebuilt with fresh nodes, identical content.
    buildChatDom();

    // Hydration hides the inline turn, then re-anchors.
    for (const turn of selectors.findTurnContainers()) {
      const uq = selectors.query('userQuery', turn);
      if (uq && selectors.extractUserQueryText(uq).includes('[Inline #')) {
        turn.setAttribute('data-inline-hidden', 'true');
      }
    }

    const thread: InlineThread = {
      id: 'abc123',
      anchor,
      quoteExcerpt: 'brown fox',
      createdAt: Date.now(),
      messages: [],
      unanchored: false,
    };

    const highlighter = new Highlighter();
    highlighter.reanchorAll([thread], selectors.getVisibleModelResponses());
    expect(thread.unanchored).toBe(false);
    expect(highlighter.getRange('abc123')?.toString()).toBe('brown fox');
  });

  it('falls back to the quote excerpt when a stored anchor no longer matches', () => {
    // Live session anchor was captured against the original rendering.
    const { sourceResp } = buildChatDom();
    const strongText = sourceResp.querySelector('strong')!.firstChild as Text;
    const codeText = sourceResp.querySelector('code')!.firstChild as Text;
    const range = document.createRange();
    range.setStart(strongText, 6);
    range.setEnd(codeText, 3);
    const anchor = createTextQuoteSelector(range, sourceResp, 0)!;

    // Refresh: Gemini re-renders the response with different markup/text
    // around the quote (e.g. math or formatting changes), so the stored
    // prefix/suffix context no longer matches anywhere.
    document.body.innerHTML = `
      <infinite-scroller class="chat-history">
        <div class="conversation-container">
          <user-query><div class="query-text"><div class="query-text-line">Explain the quick brown fox.</div></div></user-query>
          <model-response><div class="markdown-main-panel"><p>Re-rendered: the brown fox appears in this sentence.</p></div></model-response>
        </div>
        <div class="conversation-container">
          <user-query><div class="query-text"><div class="query-text-line">[Inline #abc123 | "brown fox"] What does this mean? (Aside: Answer concisely.)</div></div></user-query>
          <model-response><div class="markdown-main-panel"><p>It is a pangram.</p></div></model-response>
        </div>
      </infinite-scroller>`;
    for (const turn of selectors.findTurnContainers()) {
      const uq = selectors.query('userQuery', turn);
      if (uq && selectors.extractUserQueryText(uq).includes('[Inline #')) {
        turn.setAttribute('data-inline-hidden', 'true');
      }
    }

    const thread: InlineThread = {
      id: 'abc123',
      anchor,
      quoteExcerpt: 'brown fox',
      createdAt: Date.now(),
      messages: [],
      unanchored: false,
    };

    const highlighter = new Highlighter();
    highlighter.reanchorAll([thread], selectors.getVisibleModelResponses());
    expect(thread.unanchored).toBe(false);
    expect(highlighter.getRange('abc123')?.toString()).toBe('brown fox');
  });

  it('recovers an anchor from the quote excerpt when storage has no record', () => {
    buildChatDom();
    for (const turn of selectors.findTurnContainers()) {
      const uq = selectors.query('userQuery', turn);
      if (uq && selectors.extractUserQueryText(uq).includes('[Inline #')) {
        turn.setAttribute('data-inline-hidden', 'true');
      }
    }

    const thread: InlineThread = {
      id: 'abc123',
      anchor: null,
      quoteExcerpt: 'brown fox',
      createdAt: Date.now(),
      messages: [],
      unanchored: false,
    };

    const highlighter = new Highlighter();
    highlighter.reanchorAll([thread], selectors.getVisibleModelResponses());
    expect(thread.unanchored).toBe(false);
    expect(thread.anchor?.exact).toBe('brown fox');
  });

  it('excludes data-inline-capturing turns from visible model responses and injects capture/sweep CSS', () => {
    buildChatDom();
    const turns = selectors.findTurnContainers();
    turns[1]!.setAttribute('data-inline-capturing', 'true');

    const visible = selectors.getVisibleModelResponses();
    expect(visible).toHaveLength(1);

    const highlighter = new Highlighter();
    highlighter.injectLightDomStyles();
    const styleEl = document.getElementById('aside-light-styles');
    expect(styleEl?.textContent).toContain('[data-inline-capturing="true"]');
    expect(styleEl?.textContent).toContain('html[data-aside-sweeping="1"] [data-inline-hidden="true"]');
  });
});
