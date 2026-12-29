import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ASIDE_INSTRUCTION,
  INLINE_HEADER_RE,
  formatFollowUpPrompt,
  formatInitialPrompt,
  generateThreadId,
  normalizeQuoteExcerpt,
  parseInlinePrompt,
  stripAsideSuffix,
} from '../src/shared/protocol';

describe('wire protocol', () => {
  it('generates 6-character lowercase alphanumeric thread IDs', () => {
    for (let i = 0; i < 20; i++) {
      const id = generateThreadId();
      expect(id).toMatch(/^[a-z0-9]{6}$/);
    }
  });

  it('normalizes quote excerpts to single line, single quotes, <= 100 chars', () => {
    expect(normalizeQuoteExcerpt('  hello\n\tworld "quoted"  ')).toBe(
      "hello world 'quoted'",
    );

    const long = 'a'.repeat(130);
    const normalized = normalizeQuoteExcerpt(long, 100);
    expect(normalized.length).toBeLessThanOrEqual(100);
    expect(normalized.endsWith('…')).toBe(true);
  });

  it('formats and round-trip parses initial inline prompts', () => {
    const formatted = formatInitialPrompt(
      'k9f2a1',
      'eigenvalues of "Hermitian" matrices',
      'Why are they always real?',
    );

    expect(formatted).toContain(
      `[Inline #k9f2a1 | "eigenvalues of 'Hermitian' matrices"] Why are they always real?`,
    );
    expect(formatted).toContain(`(Aside: ${DEFAULT_ASIDE_INSTRUCTION})`);

    const parsed = parseInlinePrompt(formatted);
    expect(parsed).toEqual({
      threadId: 'k9f2a1',
      isFollowUp: false,
      quoteExcerpt: "eigenvalues of 'Hermitian' matrices",
      cleanQuestion: 'Why are they always real?',
    });
  });

  it('formats and round-trip parses follow-up prompts', () => {
    const formatted = formatFollowUpPrompt(
      'k9f2a1',
      'Can you show a 2x2 example?',
    );
    expect(formatted).toMatch(/^\[Inline #k9f2a1 \| Follow-up\]/);

    const parsed = parseInlinePrompt(formatted);
    expect(parsed).toEqual({
      threadId: 'k9f2a1',
      isFollowUp: true,
      quoteExcerpt: undefined,
      cleanQuestion: 'Can you show a 2x2 example?',
    });
  });

  it('parses headers prefixed by a "You said" history preview', () => {
    const parsed = parseInlinePrompt(
      'You said [Inline #ab12cd | "some term"] What is this?\n(Aside: Keep it short.)',
    );
    expect(parsed).toEqual({
      threadId: 'ab12cd',
      isFollowUp: false,
      quoteExcerpt: 'some term',
      cleanQuestion: 'What is this?',
    });
  });

  it('skips a truncated preview header and parses the complete one', () => {
    const parsed = parseInlinePrompt(
      'You said [Inline #ab12cd | "long quote…\n[Inline #ab12cd | "some term"] What is this?\n(Aside: Keep it short.)',
    );
    expect(parsed).toEqual({
      threadId: 'ab12cd',
      isFollowUp: false,
      quoteExcerpt: 'some term',
      cleanQuestion: 'What is this?',
    });
  });

  it('parses curly-quoted headers', () => {
    const parsed = parseInlinePrompt(
      '[Inline #ab12cd | “some term”] What is this?\n(Aside: Keep it short.)',
    );
    expect(parsed?.quoteExcerpt).toBe('some term');
    expect(parsed?.cleanQuestion).toBe('What is this?');
  });

  it('preserves multi-line user questions while stripping trailing aside', () => {
    const raw =
      '[Inline #ab12cd | "some term"] First line of question.\r\nSecond line of question.\r\n(Aside: Keep it short.)';
    const parsed = parseInlinePrompt(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.threadId).toBe('ab12cd');
    expect(parsed?.cleanQuestion).toBe(
      'First line of question.\nSecond line of question.',
    );
  });

  it('returns null for regular non-inline user prompts', () => {
    expect(parseInlinePrompt('Explain quantum entanglement')).toBeNull();
    expect(parseInlinePrompt('[Note] Not an inline header')).toBeNull();
    expect(INLINE_HEADER_RE.test('Hello [Inline #k9f2a1 | Follow-up]')).toBe(false);
  });

  it('strips aside suffix safely even when absent', () => {
    expect(stripAsideSuffix('Just a question?')).toBe('Just a question?');
    expect(stripAsideSuffix('Question?\n(Aside: Be brief.)')).toBe('Question?');
  });
});
