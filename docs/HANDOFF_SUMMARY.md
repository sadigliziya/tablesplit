# Tablesplit – Handoff Summary (Run 1, 2026-10-22) — in progress

**Current phase:** 10 (startup docs) done. Next: Phase 11 (final audit and handoff).

**Live:** https://tablesplit-app.vercel.app (production, from `main`).

## Status per phase
| Phase | Status | Notes |
|---|---|---|
| 1 Scaffold | done | SvelteKit 3 skeleton, CI, gitleaks hook, ADR-001..006 |
| 2 Core engine | done | money, VAT, tip, state machines, ledger; 22 tests incl. 2.5k random op-sequences |
| 3 Supabase | done | 9 migrations, RLS, RPC wrappers, realtime broadcast, demo; SQL/RLS/concurrency tests; advisors 0 security findings |
| 4 Edge Functions + Stripe | done (secrets pending) | 4 functions deployed, 2 webhook endpoints registered; 15 Deno tests; real-Stripe integration harness passes (a)(b)(c) locally |
| 5 Guest app | done | /t/[code] + /demo, de/en/tr, realtime + polling fallback, Payment Element, Playwright 3 tests |
| 6 Dashboard | done | email-code login, onboarding, QR PDF, live floor view, bill editor (items/void/discount/cash/close/reopen), payments + owner refunds, reports + CSV, roles; Playwright full flow |
| 7 Landing | done | German-first landing with tap-to-start demo phone, ROI calculator (labelled assumptions), pilot waitlist (consent, honeypot, rate limit), Impressum/Datenschutz/AGB placeholders |
| 8 Deploy | done (live card E2E blocked) | PR #1 develop→main merged; Vercel env = 3 public vars only; 4 Edge Functions redeployed (v3) and smoke-tested; Playwright 6/6 against production; bundle has no secret values; no Vercel runtime errors; Supabase advisors: only "leaked password protection" (password login unused) |
| 9 Design | done | Lighthouse on the live URL: perf 95–100, a11y 100, best practices 100 on 6 pages (SEO 63 only on intended `noindex` pages); Stripe.js now lazy; screenshots + GIF in docs/screenshots; docs/DESIGN.md; `/design` style guide |
| 10 Startup docs | done | STARTUP.md (wedge, competitor table verified by web search where possible, pricing hypotheses, Ruhr plan, metrics, risks), PILOT_KIT.md, COMPLIANCE.md, ARCHITECTURE.md (incl. POS adapters, CSV columns), SECURITY.md, THIRD_PARTY.md |

## Phase 8 results
- `tablesplit.vercel.app` belongs to an unrelated project (a stock Next.js page). The free domain
  `tablesplit-app.vercel.app` was added to our project and is now used everywhere: QR codes, CORS,
  the Stripe return URL. The older project domain `splitwise-ashen-omega.vercel.app` still exists but is
  not used anywhere. The owner may remove it (the brand rule forbids that name).
- Live E2E (a) two guests pay with 4242, (b) declined card 4000 0000 0000 0002 releases the items,
  (c) refund: **not run in production**. The payment endpoints answer `payments_not_configured` until
  the owner sets the Edge Function secrets (owner step 1). The same three flows pass against the real
  Stripe test API with `scripts/integration/stripe-local.ts` (local DB, recorded in Phase 4).
- Bundle grep (`sk_`, `whsec_`, `sb_secret_`, service-role JWTs): only library prefix strings, no values.
- Found and fixed during deploy: the Stripe onboarding return URL pointed to a non-existent
  `/settings` page (now `/setup`).

## Deployment facts (so far)
- Vercel project renamed `splitwise` → `tablesplit` (same id), framework SvelteKit, root `frontend`,
  Vercel Authentication now limited to previews (production public).
- Supabase project `tablesplit` created (eu-central-1, free plan). The pre-existing project was not touched.

## Blockers found so far (owner steps)
0. Supabase Auth → URL configuration: Site URL `https://tablesplit-app.vercel.app`, redirect
   `https://tablesplit-app.vercel.app/dashboard`; email template for magic link / OTP must contain
   `{{ .Token }}` so owners get the 6-digit code.
1. Edge Function secrets can only be entered by a human in the Supabase dashboard (the connector
   never handles secret values): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET_PLATFORM`,
   `STRIPE_WEBHOOK_SECRET_CONNECT` (reveal the two signing secrets in Stripe → Developers → Webhooks).
2. Stripe-hosted Connect onboarding (connect.stripe.com) is not reachable from the build environment —
   complete onboarding of the test restaurant with Stripe's test data via the dashboard button.
3. Test data to clean up in the hosted database: user `e2e-owner@tablesplit.invalid` and its "E2E Bistro …"
   restaurants, the unconfirmed sign-ups `e2e-owner@tablesplit.test` and `tablesplit-e2e-owner@example.com`,
   the waitlist row "E2E test row (delete)", and the probe functions `app.probe_noop` / `app.probe_delete`.
4. Optional: remove the unused domain `splitwise-ashen-omega.vercel.app` from the Vercel project.
