import { describe, expect, it } from 'vitest';
import { sanitizeMirroredHtml } from '../src/content/inplace-transport';
import { extractCleanSelectionText } from '../src/content/math-extract';
import { extractChatIdFromUrl } from '../src/content/router';
import { SelectorRegistry } from '../src/shared/selectors';
import { getSettings, pruneChatsMap } from '../src/shared/storage';
import type { ChatStorageEntry } from '../src/shared/types';

describe('settings defaults', () => {
  it('defaults display preferences to medium/auto/compact', async () => {
    const settings = await getSettings();
    expect(settings.fontSize).toBe('medium');
    expect(settings.theme).toBe('auto');
    expect(settings.cardWidth).toBe('compact');
    expect(settings.customSize).toBeNull();
  });
});

describe('math extraction', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('extracts LaTeX from data-math and KaTeX annotations', () => {
    const div = document.createElement('div');
    div.innerHTML = `Given <span class="math-inline" data-math="E = mc^2">E=mc2</span> and <span class="katex"><annotation encoding="application/x-tex">\\int_0^1 x\\,dx</annotation><span class="katex-html">rendered</span></span> end.`;
    document.body.appendChild(div);

    const range = document.createRange();
    range.selectNodeContents(div);

    const extracted = extractCleanSelectionText(range);
    expect(extracted).toBe('Given $E = mc^2$ and $\\int_0^1 x\\,dx$ end.');
  });
});

describe('HTML mirroring sanitization', () => {
  it('strips Gemini widgets, thinking blocks, scripts, and event handlers', () => {
    const resp = document.createElement('model-response');
    resp.innerHTML = `
      <div class="markdown-main-panel">
        <model-thoughts>Secret chain of thought</model-thoughts>
        <p onclick="alert(1)">Clean <strong>answer</strong> <a href="javascript:evil()">bad</a> <a href="https://example.com">ok</a></p>
        <immersive-entry-chip>Canvas widget</immersive-entry-chip>
        <script>window.hacked = true</script>
      </div>
    `;

    const html = sanitizeMirroredHtml(resp);
    expect(html).toContain('<strong>answer</strong>');
    expect(html).toContain('https://example.com');
    expect(html).not.toContain('Secret chain of thought');
    expect(html).not.toContain('Canvas widget');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('javascript:');
  });
});

describe('SelectorRegistry & user query extraction', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('excludes .cdk-visually-hidden duplicates and honors overrides', () => {
    const reg = new SelectorRegistry({
      userQueryText: ['.custom-line'],
    });

    const uq = document.createElement('user-query');
    uq.innerHTML = `
      <div class="custom-line">
        <span class="cdk-visually-hidden">You said</span>
        [Inline #a1b2c3 | "foo"] What is foo?
      </div>
    `;
    document.body.appendChild(uq);

    expect(reg.extractUserQueryText(uq)).toBe(
      '[Inline #a1b2c3 | "foo"] What is foo?',
    );
  });
});

describe('router URL parsing & storage LRU pruning', () => {
  it('extracts chatId from Gemini /app/<id> URLs', () => {
    expect(extractChatIdFromUrl('https://gemini.google.com/app/9c8f12ab_34')).toBe(
      '9c8f12ab_34',
    );
    expect(extractChatIdFromUrl('https://gemini.google.com/app')).toBeNull();
    expect(extractChatIdFromUrl('https://gemini.google.com/app/')).toBeNull();
  });

  it('prunes expired chats and enforces max chat cap by recency', () => {
    const now = 1_000_000_000;
    const makeEntry = (updatedAt: number): ChatStorageEntry => ({
      updatedAt,
      threads: {
        t1: {
          id: 't1',
          anchor: { sourceTurnIndex: 0, exact: 'x', prefix: '', suffix: '' },
          createdAt: updatedAt,
        },
      },
    });

    const chats: Record<string, ChatStorageEntry> = {
      expired: makeEntry(now - 200),
      oldest: makeEntry(now - 50),
      middle: makeEntry(now - 20),
      newest: makeEntry(now - 5),
    };

    const pruned = pruneChatsMap(chats, now, 100, 2);
    expect(Object.keys(pruned)).toEqual(['newest', 'middle']);
  });
});

describe('MAIN-world scroll-lock', () => {
  it('suppresses programmatic scrolling on tagged scroller when locked and allows when unlocked or user-scrolling', async () => {
    const scroller = document.createElement('div');
    scroller.dataset.asideScroller = '1';
    const child = document.createElement('div');
    scroller.appendChild(child);
    document.body.appendChild(scroller);

    let scrollIntoViewCalls = 0;
    let scrollToCalls = 0;
    let scrollByCalls = 0;
    Element.prototype.scrollIntoView = () => {
      scrollIntoViewCalls++;
    };
    Element.prototype.scrollTo = () => {
      scrollToCalls++;
    };
    Element.prototype.scrollBy = () => {
      scrollByCalls++;
    };

    await import('../src/main-world/scroll-lock');

    // Unlocked: calls pass through
    scroller.scrollTop = 120;
    expect(scroller.scrollTop).toBe(120);
    child.scrollIntoView();
    scroller.scrollTo(0, 500);
    scroller.scrollBy(0, 50);
    expect(scrollIntoViewCalls).toBe(1);
    expect(scrollToCalls).toBe(1);
    expect(scrollByCalls).toBe(1);

    // Locked: programmatic scroll calls are suppressed
    document.documentElement.dataset.asideScrollLock = '1';
    scroller.scrollTop = 999;
    expect(scroller.scrollTop).toBe(120);
    child.scrollIntoView();
    scroller.scrollTo(0, 999);
    scroller.scrollBy(0, 100);
    expect(scrollIntoViewCalls).toBe(1);
    expect(scrollToCalls).toBe(1);
    expect(scrollByCalls).toBe(1);

    // User override: allows scroll during active user gesture
    document.documentElement.dataset.asideUserScrolling = '1';
    scroller.scrollTop = 240;
    expect(scroller.scrollTop).toBe(240);

    // Cleanup
    delete document.documentElement.dataset.asideScrollLock;
    delete document.documentElement.dataset.asideUserScrolling;
    document.body.innerHTML = '';
  });
});
