import type { TextQuoteSelector } from '../shared/types';

export const CONTEXT_WINDOW_CHARS = 32;

export interface TextNodeEntry {
  node: Text;
  start: number;
  end: number;
}

export interface TextMap {
  fullText: string;
  entries: TextNodeEntry[];
}

/**
 * Collect all text nodes under `root` in document order and map them to
 * character offsets in a single concatenated string.
 */
export function collectTextMap(root: Node): TextMap {
  const doc = root.ownerDocument ?? document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const entries: TextNodeEntry[] = [];
  const chunks: string[] = [];
  let offset = 0;

  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    const value = textNode.nodeValue ?? '';
    if (value.length > 0) {
      const start = offset;
      offset += value.length;
      entries.push({ node: textNode, start, end: offset });
      chunks.push(value);
    }
    current = walker.nextNode();
  }

  return {
    fullText: chunks.join(''),
    entries,
  };
}

/**
 * Resolve a DOM boundary point (container + offset) to a flat character offset
 * within `root` using the precomputed `TextMap`.
 */
function resolveBoundaryOffset(
  root: Node,
  container: Node,
  offset: number,
  textMap: TextMap,
): number | null {
  if (container.nodeType === Node.TEXT_NODE) {
    const entry = textMap.entries.find((e) => e.node === container);
    if (!entry) return null;
    const clamped = Math.max(0, Math.min(offset, entry.end - entry.start));
    return entry.start + clamped;
  }

  // Element or DocumentFragment boundary: measure text before childNodes[offset].
  const doc = root.ownerDocument ?? document;
  const probe = doc.createRange();
  try {
    probe.selectNodeContents(root);
    probe.setEnd(container, offset);
  } catch {
    return null;
  }
  return probe.toString().length;
}

/**
 * Find the text node and intra-node offset corresponding to a flat character index.
 * If `isEnd` is true, prefers the end of the preceding node on exact boundaries.
 */
function findTextPoint(
  entries: TextNodeEntry[],
  charIndex: number,
  isEnd: boolean,
): { node: Text; offset: number } | null {
  if (entries.length === 0) return null;

  let lo = 0;
  let hi = entries.length - 1;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const entry = entries[mid]!;

    if (isEnd) {
      if (charIndex < entry.start) {
        hi = mid - 1;
      } else if (charIndex > entry.end) {
        lo = mid + 1;
      } else if (charIndex === entry.start && mid > 0) {
        hi = mid - 1;
      } else {
        return { node: entry.node, offset: charIndex - entry.start };
      }
    } else {
      if (charIndex < entry.start) {
        hi = mid - 1;
      } else if (charIndex >= entry.end) {
        lo = mid + 1;
      } else {
        return { node: entry.node, offset: charIndex - entry.start };
      }
    }
  }

  // Fallback for exact end-of-document boundary
  const last = entries[entries.length - 1]!;
  if (charIndex >= last.end) {
    return { node: last.node, offset: last.end - last.start };
  }
  const first = entries[0]!;
  if (charIndex <= first.start) {
    return { node: first.node, offset: 0 };
  }
  return null;
}

/** Build a live DOM Range from raw flat offsets in `textMap`. */
export function buildRangeFromOffsets(
  textMap: TextMap,
  startOffset: number,
  endOffset: number,
  doc: Document = document,
): Range | null {
  if (startOffset < 0 || endOffset <= startOffset) return null;
  const startPoint = findTextPoint(textMap.entries, startOffset, false);
  const endPoint = findTextPoint(textMap.entries, endOffset, true);
  if (!startPoint || !endPoint) return null;

  const range = doc.createRange();
  try {
    range.setStart(startPoint.node, startPoint.offset);
    range.setEnd(endPoint.node, endPoint.offset);
    return range;
  } catch {
    return null;
  }
}

/**
 * Capture a TextQuoteSelector for a user selection inside a model-response root.
 */
export function createTextQuoteSelector(
  range: Range,
  root: Element,
  sourceTurnIndex: number,
): TextQuoteSelector | null {
  if (range.collapsed) return null;
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }

  const textMap = collectTextMap(root);
  if (!textMap.fullText) return null;

  const startOffset = resolveBoundaryOffset(
    root,
    range.startContainer,
    range.startOffset,
    textMap,
  );
  const endOffset = resolveBoundaryOffset(
    root,
    range.endContainer,
    range.endOffset,
    textMap,
  );

  if (
    startOffset === null ||
    endOffset === null ||
    endOffset <= startOffset
  ) {
    return null;
  }

  const exact = textMap.fullText.slice(startOffset, endOffset);
  if (!exact.trim()) return null;

  const prefix = textMap.fullText.slice(
    Math.max(0, startOffset - CONTEXT_WINDOW_CHARS),
    startOffset,
  );
  const suffix = textMap.fullText.slice(
    endOffset,
    Math.min(textMap.fullText.length, endOffset + CONTEXT_WINDOW_CHARS),
  );

  return {
    sourceTurnIndex,
    exact,
    prefix,
    suffix,
  };
}

function commonSuffixLength(a: string, b: string): number {
  let i = 0;
  const max = Math.min(a.length, b.length);
  while (i < max && a[a.length - 1 - i] === b[b.length - 1 - i]) {
    i++;
  }
  return i;
}

function commonPrefixLength(a: string, b: string): number {
  let i = 0;
  const max = Math.min(a.length, b.length);
  while (i < max && a[i] === b[i]) {
    i++;
  }
  return i;
}

interface NormalizedText {
  normalized: string;
  /** Maps each char index in `normalized` to its original char index in `raw`. */
  indexMap: number[];
}

function normalizeWithIndexMap(raw: string): NormalizedText {
  let normalized = '';
  const indexMap: number[] = [];
  let inWhitespace = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (/\s/.test(ch)) {
      if (!inWhitespace && normalized.length > 0) {
        normalized += ' ';
        indexMap.push(i);
        inWhitespace = true;
      }
    } else {
      inWhitespace = false;
      normalized += ch === '"' ? "'" : ch;
      indexMap.push(i);
    }
  }

  if (normalized.endsWith(' ')) {
    normalized = normalized.slice(0, -1);
    indexMap.pop();
  }

  return { normalized, indexMap };
}

/**
 * Resolve a `TextQuoteSelector` back to a live DOM Range within `root`.
 * Uses exact context matching first, then best-context disambiguation, then
 * whitespace-normalized fuzzy matching.
 */
export function resolveTextQuoteSelector(
  selector: Pick<TextQuoteSelector, 'exact' | 'prefix' | 'suffix'>,
  root: Element,
): Range | null {
  const { exact, prefix, suffix } = selector;
  if (!exact) return null;

  const doc = root.ownerDocument ?? document;
  const textMap = collectTextMap(root);
  const { fullText } = textMap;
  if (!fullText) return null;

  // 1. Exact prefix + exact + suffix match
  if (prefix || suffix) {
    const fullNeedle = `${prefix}${exact}${suffix}`;
    const fullIdx = fullText.indexOf(fullNeedle);
    if (fullIdx !== -1) {
      const start = fullIdx + prefix.length;
      return buildRangeFromOffsets(textMap, start, start + exact.length, doc);
    }
  }

  // 2. All exact occurrences scored by surrounding prefix/suffix overlap
  const exactMatches: number[] = [];
  let searchFrom = 0;
  while (searchFrom <= fullText.length - exact.length) {
    const idx = fullText.indexOf(exact, searchFrom);
    if (idx === -1) break;
    exactMatches.push(idx);
    searchFrom = idx + 1;
  }

  if (exactMatches.length === 1) {
    const idx = exactMatches[0]!;
    return buildRangeFromOffsets(textMap, idx, idx + exact.length, doc);
  }

  if (exactMatches.length > 1) {
    let bestIdx = exactMatches[0]!;
    let bestScore = -1;
    for (const idx of exactMatches) {
      const actualPrefix = fullText.slice(
        Math.max(0, idx - prefix.length),
        idx,
      );
      const actualSuffix = fullText.slice(
        idx + exact.length,
        idx + exact.length + suffix.length,
      );
      const score =
        commonSuffixLength(actualPrefix, prefix) +
        commonPrefixLength(actualSuffix, suffix);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }
    return buildRangeFromOffsets(textMap, bestIdx, bestIdx + exact.length, doc);
  }

  // 3. Whitespace- and quote-normalized fallback (handles re-rendered text / ellipsis)
  const normDoc = normalizeWithIndexMap(fullText);
  const normNeedle = normalizeWithIndexMap(exact).normalized;
  if (!normNeedle) return null;

  const normIdx = normDoc.normalized.indexOf(normNeedle);
  if (normIdx === -1) return null;

  const rawStart = normDoc.indexMap[normIdx];
  const lastNormCharIdx = normIdx + normNeedle.length - 1;
  const rawLastChar = normDoc.indexMap[lastNormCharIdx];
  if (rawStart === undefined || rawLastChar === undefined) return null;

  return buildRangeFromOffsets(textMap, rawStart, rawLastChar + 1, doc);
}

/**
 * Storage-miss fallback: reconstruct an anchor Range and TextQuoteSelector by
 * searching preceding visible model responses for the quote excerpt from the
 * wire protocol header.
 */
export function findQuoteInResponses(
  quoteExcerpt: string,
  responses: Element[],
): { range: Range; selector: TextQuoteSelector } | null {
  const cleaned = quoteExcerpt.replace(/…$/, '').trim();
  if (!cleaned) return null;

  // Search from most recent preceding response backward
  for (let i = responses.length - 1; i >= 0; i--) {
    const responseEl = responses[i]!;
    const range = resolveTextQuoteSelector(
      { exact: cleaned, prefix: '', suffix: '' },
      responseEl,
    );
    if (range) {
      const selector = createTextQuoteSelector(range, responseEl, i);
      if (selector) {
        return { range, selector };
      }
    }
  }

  return null;
}
