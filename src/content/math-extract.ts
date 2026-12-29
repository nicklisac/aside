/**
 * Clean text extraction for highlighted passages, preserving LaTeX from
 * Gemini's `data-math` attributes and KaTeX `<annotation>` elements.
 */

function extractLatexFromElement(el: Element): string | null {
  const dataMath = el.getAttribute('data-math');
  if (dataMath && dataMath.trim()) {
    return dataMath.trim();
  }

  const annotation = el.querySelector(
    'annotation[encoding="application/x-tex"], annotation[encoding="application/tex"]',
  );
  if (annotation?.textContent?.trim()) {
    return annotation.textContent.trim();
  }

  return null;
}

function findEnclosingMathNode(node: Node | null): Element | null {
  let current: Node | null = node;
  while (current) {
    if (current.nodeType === Node.ELEMENT_NODE) {
      const el = current as Element;
      if (
        el.hasAttribute('data-math') ||
        el.classList.contains('katex') ||
        el.classList.contains('katex-display') ||
        el.classList.contains('math-inline') ||
        el.classList.contains('math-block')
      ) {
        return el;
      }
    }
    current = current.parentNode;
  }
  return null;
}

function wrapLatexIfNeeded(latex: string, isBlock: boolean): string {
  const trimmed = latex.trim();
  if (!trimmed) return '';
  if (
    (trimmed.startsWith('$') && trimmed.endsWith('$')) ||
    (trimmed.startsWith('\\(') && trimmed.endsWith('\\)')) ||
    (trimmed.startsWith('\\[') && trimmed.endsWith('\\]'))
  ) {
    return trimmed;
  }
  return isBlock ? `$$${trimmed}$$` : `$${trimmed}$`;
}

/**
 * Extract clean text from a DOM Range, substituting KaTeX / `data-math`
 * rendered HTML with its underlying LaTeX source for clearer inline prompts.
 */
export function extractCleanSelectionText(range: Range): string {
  // Case 1: The entire selection lies within a single math element.
  const enclosingMath = findEnclosingMathNode(range.commonAncestorContainer);
  if (enclosingMath) {
    const latex = extractLatexFromElement(enclosingMath);
    if (latex) {
      const isBlock =
        enclosingMath.classList.contains('katex-display') ||
        enclosingMath.classList.contains('math-block');
      return wrapLatexIfNeeded(latex, isBlock);
    }
  }

  // Case 2: Selection spans text and possibly one or more math nodes.
  const container = document.createElement('div');
  container.appendChild(range.cloneContents());

  // Replace outermost math nodes first to avoid double-processing nested nodes.
  const mathCandidates = Array.from(
    container.querySelectorAll(
      '[data-math], .katex-display, .katex, .math-block, .math-inline',
    ),
  );

  for (const el of mathCandidates) {
    if (!el.isConnected && !container.contains(el)) continue;
    const latex = extractLatexFromElement(el);
    if (latex) {
      const isBlock =
        el.classList.contains('katex-display') ||
        el.classList.contains('math-block');
      const replacement = document.createTextNode(
        ` ${wrapLatexIfNeeded(latex, isBlock)} `,
      );
      el.replaceWith(replacement);
    }
  }

  // Remove any leftover hidden KaTeX MathML or visually hidden helper nodes
  container
    .querySelectorAll('.cdk-visually-hidden, .sr-only')
    .forEach((node) => node.remove());

  return (container.textContent ?? '').replace(/\s+/g, ' ').trim();
}
