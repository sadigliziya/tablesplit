# Third-party software

Licence rule: only MIT, Apache-2.0, BSD or ISC dependencies. No code is copied from other bill-splitting or
payment apps. Generated from `frontend/package.json` and `pnpm licenses list` on 2026-10-23.

## Frontend: runtime (shipped to browsers or the Vercel function)
| Package | Version | Licence | Use |
|---|---|---|---|
| @supabase/supabase-js | 2.118.0 | MIT | database RPCs, auth, realtime |
| @stripe/stripe-js | 10.1.0 | MIT | loads Stripe.js and the Payment Element (the `pure` entry, lazy) |
| pdf-lib | 1.17.1 | MIT | QR sheet PDF |
| qrcode | 1.5.4 | MIT | QR code images |
| svelte-sonner | 1.2.1 | MIT | toasts |
| svelte | 5.57.2 | MIT | UI framework (compiled runtime) |

Transitive runtime packages are all MIT, ISC, Apache-2.0 (`aria-query`, `axobject-query`) or 0BSD
(`tslib`), with one exception:

- **`pako` (via pdf-lib): "MIT AND Zlib".** Zlib is a permissive OSI-approved licence, but it is not
  on the allowed list. **Owner decision needed:** accept it, or replace the PDF generation (for example
  with a server-side or hand-written minimal PDF writer).

## Frontend: development only (not shipped)
| Package | Version | Licence |
|---|---|---|
| @sveltejs/kit | 3.1.0 | MIT |
| @sveltejs/adapter-vercel | 7.0.1 | MIT |
| @sveltejs/vite-plugin-svelte | 7.3.1 | MIT |
| vite | 8.3.5 | MIT |
| tailwindcss, @tailwindcss/vite | 4.3.3 | MIT |
| typescript | 6.0.3 | Apache-2.0 |
| svelte-check | 4.7.7 | MIT |
| vitest | 5.0.5 | MIT |
| fast-check | 4.10.2 | MIT |
| @playwright/test | 1.64.1 | Apache-2.0 |
| eslint, @eslint/js | 10.x | MIT |
| typescript-eslint | 8.72.0 | MIT |
| eslint-plugin-svelte | 3.23.1 | MIT |
| eslint-config-prettier | 10.1.8 | MIT |
| globals | 17.13.0 | MIT |
| prettier | 3.9.10 | MIT |
| prettier-plugin-svelte | 4.1.1 | MIT |
| @types/qrcode | 1.5.6 | MIT |

## Edge Functions (Deno)
| Package | Licence | Use |
|---|---|---|
| Deno runtime / Supabase Edge Runtime | MIT | runtime (not bundled) |
| jsr:@std/assert@1 | MIT | tests only |

The Edge Functions use no Stripe SDK. They use a small fetch-based client written for this project
(`supabase/functions/_shared/stripe.ts`).

## Tools used during the build (not dependencies)
- Lighthouse 13.5 (Apache-2.0) for the design-pass audits, run from a scratch directory.
- gitleaks (MIT) in CI for secret scanning.
- PostgreSQL 16/17 (PostgreSQL licence) for the local SQL tests.

## Not used on purpose
- `@axe-core/playwright` / `axe-core` (MPL-2.0): not on the allowed list. Lighthouse's own accessibility
  audits are used instead.
- `bits-ui` (it needed SvelteKit 2; ADR-004). Inter/Geist web fonts (OFL; ADR-013): the system font stack
  is used instead.
