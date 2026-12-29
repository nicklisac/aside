import { describe, expect, it } from 'vitest';
import {
  createTextQuoteSelector,
  findQuoteInResponses,
  resolveTextQuoteSelector,
} from '../src/content/anchor';

function createResponse(html: string): HTMLElement {
  const el = document.createElement('model-response');
  el.innerHTML = html;
  document.body.appendChild(el);
  return el;
}

describe('TextQuoteSelector anchoring', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('creates and resolves a selector spanning multiple inline DOM elements', () => {
    const resp = createResponse(
      `<div class="markdown-main-panel">
        <p>The <strong>quick brown</strong> <code>fox</code> jumps over the lazy dog.</p>
      </div>`,
    );

    const strongText = resp.querySelector('strong')!.firstChild as Text;
    const codeText = resp.querySelector('code')!.firstChild as Text;

    const origRange = document.createRange();
    origRange.setStart(strongText, 6); // "brown"
    origRange.setEnd(codeText, 3); // "fox"
    expect(origRange.toString()).toBe('brown fox');

    const selector = createTextQuoteSelector(origRange, resp, 2);
    expect(selector).not.toBeNull();
    expect(selector?.sourceTurnIndex).toBe(2);
    expect(selector?.exact).toBe('brown fox');
    expect(selector?.prefix.endsWith('quick ')).toBe(true);
    expect(selector?.suffix.startsWith(' jumps')).toBe(true);

    const resolved = resolveTextQuoteSelector(selector!, resp);
    expect(resolved).not.toBeNull();
    expect(resolved?.toString()).toBe('brown fox');
  });

  it('disambiguates repeated identical words using prefix and suffix', () => {
    const resp = createResponse(
      `<p>Alpha token beta. Gamma token delta. Epsilon token zeta.</p>`,
    );
    const textNode = resp.querySelector('p')!.firstChild as Text;
    const secondIdx = textNode.data.indexOf('Gamma token') + 'Gamma '.length;

    const range = document.createRange();
    range.setStart(textNode, secondIdx);
    range.setEnd(textNode, secondIdx + 'token'.length);

    const selector = createTextQuoteSelector(range, resp, 0)!;
    expect(selector.exact).toBe('token');

    const resolved = resolveTextQuoteSelector(selector, resp)!;
    expect(resolved.toString()).toBe('token');
    expect(resolved.startOffset).toBe(secondIdx);
  });

  it('falls back to whitespace-normalized matching when DOM spacing shifts', () => {
    const resp = createResponse(
      `<p>First   sentence\n   with   irregular   spacing.</p>`,
    );

    const resolved = resolveTextQuoteSelector(
      {
        exact: 'sentence with irregular',
        prefix: '',
        suffix: '',
      },
      resp,
    );

    expect(resolved).not.toBeNull();
    expect(resolved?.toString().replace(/\s+/g, ' ')).toBe(
      'sentence with irregular',
    );
  });

  it('recovers anchors across preceding responses on storage miss (including truncated excerpts)', () => {
    const r1 = createResponse(
      `<p>Earlier explanation about gradient descent optimization.</p>`,
    );
    const r2 = createResponse(
      `<p>Later paragraph discussing backpropagation and vanishing gradients in deep networks.</p>`,
    );

    const recovered = findQuoteInResponses(
      'backpropagation and vanishing…',
      [r1, r2],
    );

    expect(recovered).not.toBeNull();
    expect(recovered?.selector.sourceTurnIndex).toBe(1);
    expect(recovered?.range.toString()).toBe('backpropagation and vanishing');
  });

  it('returns null gracefully when anchored text is no longer present', () => {
    const resp = createResponse(`<p>Completely regenerated response content.</p>`);
    const resolved = resolveTextQuoteSelector(
      {
        exact: 'deleted technical term',
        prefix: 'old ',
        suffix: ' context',
      },
      resp,
    );
    expect(resolved).toBeNull();
  });
});
