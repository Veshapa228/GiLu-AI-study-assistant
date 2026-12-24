# ADR 0008 — No runtime frontend dependencies (own Markdown renderer, SVG charts)

- **Status:** Accepted
- **Date:** 2026-12-09

## Context

AI answers and notes contain Markdown. The progress dashboard needs charts. Rendering untrusted
content as HTML is the main XSS risk in the frontend.

## Decision

- Write a small Markdown renderer that supports a limited subset (headings, paragraphs, lists,
  bold, italic, inline code, code blocks, citation markers) and builds DOM nodes with
  `createElement` / `textContent`. It never produces HTML strings, so it is safe by construction.
- Draw dashboard charts with hand-built SVG.

## Alternatives considered

- **marked + DOMPurify** — richer Markdown (tables etc.), but two dependencies and reliance on a
  sanitizer for security.
- **Chart.js** — faster to build, but an additional dependency.

## Consequences

- No third-party JavaScript at runtime; a strict Content-Security-Policy is easy to apply.
- Limited Markdown features; tables can be added to the renderer later if needed.
- More frontend code to write and test, with higher learning value.

## Implementation (2026-12-11)

`frontend/js/utils/markdown.js` implements the subset above. Chat assistant bubbles and note
bodies call `renderMarkdown()` and append the fragment; user chat text stays plain
`textContent`.

## Addendum (2026-12-09, step 2.6) — fonts and icons

The UI design loads fonts and the Material Symbols icon font from Google's servers. Instead, the
fonts (FiraGO, Kalam, Noto Sans, Noto Sans Georgian, Source Code Pro; SIL Open Font License) are self-hosted in
`frontend/assets/fonts/`, and the icons we use are combined into one SVG sprite,
`frontend/assets/icons.svg` (Material Symbols, Apache-2.0). Both are produced by scripts in
`scripts/` so they can be regenerated reproducibly. Reasons: no visitor IP addresses are shared
with a third party, the CSP stays `'self'`-only, and the sprite (~10 KB) is far smaller than the
multi-megabyte icon font. ESLint and Prettier are development-only tools (`package.json`) and are
never shipped to the browser.

## Addendum (2026-12-14) — concept diagrams

Diagrams under chat answers follow this ADR: own layout, SVG arrows and expression parser, with
only the already-vendored KaTeX for formulas. See ADR 0013.
