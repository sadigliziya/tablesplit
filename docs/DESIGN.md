# Design

Tablesplit runs on a guest's phone at a dim restaurant table, often after a drink. It has to be readable
at a glance, survive a shaky thumb, and never leave doubt about money.

![Guest demo](screenshots/guest-demo.gif)

| Landing | Guest table | Pay sheet |
|---|---|---|
| ![Landing](screenshots/landing.png) | ![Guest](screenshots/guest-demo.png) | ![Pay sheet](screenshots/guest-pay-sheet.png) |

| Dashboard floor | Bill editor |
|---|---|
| ![Floor](screenshots/dashboard-floor.png) | ![Bill](screenshots/dashboard-bill.png) |

## Principles
1. **Money is always unambiguous.** Amounts use tabular numerals, the locale's currency format, and
   come from the server. "Paid" appears only once the payment has succeeded in the database
   (confirmed by the webhook), never from a redirect parameter.
2. **One thumb.** Tap targets are at least 44 px. The pay bar is fixed at the bottom. Claiming an item is a
   single tap on the row, and tapping again undoes it.
3. **Status is never colour alone.** Every bill or item state has an icon or label: ○ free, ● open,
   ◐ partially paid, ✓ paid, ■ closed, ↺ reopened, "You" / "Taken by" / "shared by" on items.
4. **Calm, warm surfaces.** The page is warm off-white rather than pure white, to avoid glare in dim rooms.
   The guest app is light by default; the dashboard follows the system dark mode (`data-theme="auto"`).
5. **Honest copy.** There are no unverifiable claims. The ROI calculator labels every input as an
   assumption. Demo, test mode and legal placeholders are marked wherever they appear.

## Tokens (`frontend/src/app.css`)
Components only use semantic roles, never raw colours:

| Role | Light | Use |
|---|---|---|
| `surface` / `raised` / `sunken` | #f7f5f0 / #fffdf9 / #eeebe4 | page, cards and sheets, wells |
| `ink` / `ink-muted` | #1c1b19 (15.8:1) / #5c5850 (6.5:1) | body text / secondary text |
| `ink-faint` | #8a857b | decorative only, never essential text |
| `brand` | #0f766e (restaurants may override it with a validated #rrggbb) | primary actions |
| `open` / `partial` / `paid` / `error` / `demo` | blue / amber / green / red / violet, each with a `-bg` | status |

Dark mode redefines the same roles. The radii are 8/14/22 px, and there are two shadows (card, sheet).
Motion is 120–220 ms with a single ease-out, and is switched off under `prefers-reduced-motion`.

Typography uses the system UI font stack for text and a system serif for display headings (ADR-013:
no web-font download, no licence question).

## Layout rules
- Mobile first. The Playwright specs run the landing and guest pages at 375 px and the dashboard at 390 px,
  and each checks for horizontal overflow (`scrollWidth ≤ clientWidth`).
- Grids use `minmax(0, 1fr)` so long item names truncate instead of widening the page.
- The `Segmented` control switches to a 2×2 grid when it has more than three options.

## Measured (Lighthouse 13.5, mobile emulation, live production, 2026-10-23, commit 7cbea91)
| Page | Perf | A11y | Best practices | SEO | LCP |
|---|---|---|---|---|---|
| `/` landing | 95 | 100 | 100 | 100 | 1.7 s |
| `/demo` | 95 | 100 | 100 | 100 | 2.4 s |
| `/t/<code>` guest table | 96 | 100 | 100 | 63* | 2.4 s |
| `/dashboard` (sign-in) | 99 | 100 | 100 | 63* | 1.6 s |
| `/impressum` | 100 | 100 | 100 | 100 | 1.0 s |
| `/design` | 100 | 100 | 100 | 63* | 1.3 s |

\* `noindex` on purpose: table links, the dashboard and the style guide must not be indexed.

Fixes from this pass:
- Stripe.js (274 KB) was loaded on every guest page view. It now loads only when the payment form opens
  (`@stripe/stripe-js/pure`). On `/demo`, LCP went from 4.8 s (live, before) to 2.6 s and TBT from
  200 ms to 20 ms (local production build, after; 2026-10-23). A side effect is that Stripe's fraud signals
  start when the form opens, not on page load.
- The VAT note had insufficient contrast and sat inside a `<dl>`. Static favicon (no 404 in the console),
  page descriptions, `lang="de"` by default, and a `<main>` landmark on the legal pages.

Accessibility checks come from Lighthouse's axe-based audits. `@axe-core/playwright` is MPL-2.0 and
therefore not added as a dependency (licence rule: MIT/Apache-2.0/BSD/ISC only).
