# Aside

Google Docs–style inline comment threads for [gemini.google.com](https://gemini.google.com).

Select any passage in a Gemini response, ask a question about it, and Aside
answers in place — anchored to the highlighted text — instead of derailing the
main conversation or making you scroll back to find your place.

## How it works

Aside has no backend and no API key. It drives Gemini's own UI:

1. **Select text** in a model response and click **Ask inline**.
2. Aside sends a hidden prompt through Gemini's real composer, formatted as
   `[Inline #xxxxxx | "quoted text"] your question` with a short "aside"
   instruction asking for a concise answer.
3. The resulting Q&A turn is **hidden from the main feed** and mirrored into a
   card anchored to your selection, streaming as Gemini replies. Your reading
   position is preserved — a MAIN-world scroll lock suppresses Gemini's
   programmatic scrolling while the question is in flight.
4. Threads **persist per chat** in `chrome.storage` and re-anchor on reload
   using W3C-style text-quote selectors (exact text plus surrounding context),
   so they survive Gemini re-rendering the conversation.

Follow-ups, retry, "promote to main chat", and delete (behind the ⋯ menu)
are supported from the thread card. If a thread's anchor can't be found after a re-render,
it shows up in an unanchored drawer instead of disappearing.

## Install

Aside is not yet published to the Chrome Web Store. To try it locally:

```sh
git clone https://github.com/nicklisac/aside.git
cd aside
npm install
npm run build
```

Then in Chrome:

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the project root (the folder containing
   `manifest.json`).
3. Open [gemini.google.com](https://gemini.google.com) and select some text in
   a response.

After changing code, re-run `npm run build` and hit the reload button on the
extension card. `npm run watch` rebuilds on save.

## Develop

```sh
npm run typecheck   # tsc --noEmit (strict)
npm test            # Vitest + jsdom
npm run build       # esbuild → dist/ + popup/
npm run watch       # rebuild on change
```

## Architecture

Manifest V3, TypeScript (strict), esbuild, no runtime dependencies.

| Path | Role |
|---|---|
| `src/main-world/scroll-lock.ts` | MAIN-world script (`document_start`); intercepts `scrollIntoView` while an inline prompt is active |
| `src/content/index.ts` | Controller: hydration from the DOM, routing, persistence, popup messaging |
| `src/content/inplace-transport.ts` | Writes to the composer, sends, polls for the new turn, streams and sanitizes the mirrored reply HTML |
| `src/content/anchor.ts` | Text-quote anchor creation and re-anchoring |
| `src/content/highlighter.ts` | Highlight rendering (CSS Custom Highlight API), hidden-turn management |
| `src/content/ui/` | Selection pill, thread card, Shadow DOM host |
| `src/shared/protocol.ts` | Prompt formatting/parsing (`[Inline #…]` headers, `(Aside: …)` suffix) |
| `src/shared/selectors.ts` | Gemini DOM selectors with fallback chains, health check, user overrides |
| `src/shared/storage.ts` | `chrome.storage.local` persistence (settings, per-chat threads) |
| `src/popup/` | Settings + health/status popup |

## Settings

The extension popup (click the Aside icon) provides:

- **Enable inline threads** — master toggle.
- **Reveal hidden turns** — show the hidden Q&A turns in the feed with an amber bar.
- **Display** — text size (Small/Medium/Large/XL), theme (Auto/Light/Dark), and
  card width. The same controls live in the **Aa** formatting panel at the
  bottom-left of the Gemini page.
- **Aside instruction** — the suffix appended to each inline question, telling
  Gemini to answer concisely and stay off the main thread.
- **Selector overrides** — hot-fix Gemini DOM selectors as JSON, without
  rebuilding. Useful when Gemini changes its markup; the popup's health check
  reports which selectors are currently missing.

## Privacy

Everything stays in your browser. Threads and settings are stored locally in
`chrome.storage`; Aside sends nothing anywhere except through Gemini itself,
using your existing logged-in session. No analytics, no tracking.

## Limitations

- Aside depends on Gemini's web UI markup. When Gemini ships UI changes,
  selectors may need updating (see the health check and overrides above).
- The transport polls the DOM rather than hooking Gemini's network requests,
  so behavior can vary with Gemini's streaming implementation.
- Only `gemini.google.com` is supported.
