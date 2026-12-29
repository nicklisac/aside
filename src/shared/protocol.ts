export const DEFAULT_ASIDE_INSTRUCTION =
  'Answer concisely in 2-4 sentences so I can fill this gap and continue reading. Do not derail the main conversation.';

export const FOLLOWUP_ASIDE_INSTRUCTION =
  'Keep this inline clarification concise.';

/**
 * Matches the first line of any user-query belonging to an inline thread.
 * Supports both initial quote headers and Follow-up headers.
 */
export const INLINE_HEADER_RE =
  /^\[Inline #([a-z0-9]{4,12})\s*\|\s*(?:"([^"]*)"|“([^”]*)”|Follow-up)\]\s*([\s\S]*)$/i;

const TRAILING_ASIDE_RE = /\n?\(Aside:[^\n]*\)\s*$/i;

const ALPHANUM = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Generate a 6-character lowercase alphanumeric thread ID. */
export function generateThreadId(length = 6): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let id = '';
  for (let i = 0; i < length; i++) {
    id += ALPHANUM[(bytes[i] ?? 0) % ALPHANUM.length];
  }
  return id;
}

/**
 * Normalize a highlighted quote to a single line, replacing double quotes with
 * single quotes and truncating to maxLen characters (with trailing ellipsis).
 */
export function normalizeQuoteExcerpt(raw: string, maxLen = 100): string {
  const singleLine = raw
    .replace(/\s+/g, ' ')
    .replace(/"/g, "'")
    .trim();

  if (singleLine.length <= maxLen) {
    return singleLine;
  }
  return `${singleLine.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/** Format the initial inline question sent to Gemini. */
export function formatInitialPrompt(
  threadId: string,
  quoteExcerpt: string,
  question: string,
  asideInstruction: string = DEFAULT_ASIDE_INSTRUCTION,
): string {
  const normalizedQuote = normalizeQuoteExcerpt(quoteExcerpt, 100);
  const cleanQuestion = question.trim();
  const aside = asideInstruction.trim() || DEFAULT_ASIDE_INSTRUCTION;
  return `[Inline #${threadId.toLowerCase()} | "${normalizedQuote}"] ${cleanQuestion}\n(Aside: ${aside})`;
}

/** Format a follow-up question in an existing inline thread. */
export function formatFollowUpPrompt(
  threadId: string,
  question: string,
  asideInstruction: string = FOLLOWUP_ASIDE_INSTRUCTION,
): string {
  const cleanQuestion = question.trim();
  const aside = asideInstruction.trim() || FOLLOWUP_ASIDE_INSTRUCTION;
  return `[Inline #${threadId.toLowerCase()} | Follow-up] ${cleanQuestion}\n(Aside: ${aside})`;
}

export interface ParsedInlinePrompt {
  threadId: string;
  isFollowUp: boolean;
  quoteExcerpt?: string;
  cleanQuestion: string;
}

/**
 * Strip the trailing `(Aside: ...)` instruction line from an inline question body.
 */
export function stripAsideSuffix(text: string): string {
  return text.replace(TRAILING_ASIDE_RE, '').trim();
}

/**
 * Parse a raw user-query string from Gemini's DOM.
 * Returns null if the prompt is a normal (non-inline) conversation turn.
 */
export function parseInlinePrompt(rawText: string): ParsedInlinePrompt | null {
  const normalized = rawText.replace(/\r\n?/g, '\n').trim();
  let match = INLINE_HEADER_RE.exec(normalized);
  if (!match) {
    // Gemini's history rendering may prefix the query with a truncated
    // "You said …" preview and duplicate the text. Try every header
    // occurrence, last first, so a truncated preview can't trap us.
    const starts: number[] = [];
    const headerRe = /\[Inline #[a-z0-9]{4,12}\s*\|/gi;
    let hit: RegExpExecArray | null;
    while ((hit = headerRe.exec(normalized)) !== null) {
      starts.push(hit.index);
    }
    for (let i = starts.length - 1; i >= 0; i--) {
      match = INLINE_HEADER_RE.exec(normalized.slice(starts[i]!));
      if (match) break;
    }
  }
  if (!match) {
    return null;
  }

  const threadId = (match[1] ?? '').toLowerCase();
  const quoteExcerpt = match[2] ?? match[3];
  const rawBody = match[4] ?? '';
  const cleanQuestion = stripAsideSuffix(rawBody);

  return {
    threadId,
    isFollowUp: quoteExcerpt === undefined,
    quoteExcerpt,
    cleanQuestion,
  };
}
