# Tablesplit – Handoff Summary (Run 1, 2026-10-22) — in progress

**Current phase:** 6 (dashboard) complete. Next: Phase 7 (landing page, waitlist, legal placeholders).

**Pending:** redeploy the 4 Edge Functions in Phase 8 (deployed v1 predates the Phase 4 audit fixes; they
answer 503 until the Stripe secrets are set, so nothing can be charged with the old code).

## Status per phase
| Phase | Status | Notes |
|---|---|---|
| 1 Scaffold | done | SvelteKit 3 skeleton, CI, gitleaks hook, ADR-001..006 |
| 2 Core engine | done | money, VAT, tip, state machines, ledger; 22 tests incl. 2.5k random op-sequences |
| 3 Supabase | done | 9 migrations, RLS, RPC wrappers, realtime broadcast, demo; SQL/RLS/concurrency tests; advisors 0 security findings |
| 4 Edge Functions + Stripe | done (secrets pending) | 4 functions deployed, 2 webhook endpoints registered; 15 Deno tests; real-Stripe integration harness passes (a)(b)(c) locally |
| 5 Guest app | done | /t/[code] + /demo, de/en/tr, realtime + polling fallback, Payment Element, Playwright 3 tests |
| 6 Dashboard | done | email-code login, onboarding, QR PDF, live floor view, bill editor (items/void/discount/cash/close/reopen), payments + owner refunds, reports + CSV, roles; Playwright full flow |

## Deployment facts (so far)
- Vercel project renamed `splitwise` → `tablesplit` (same id), framework SvelteKit, root `frontend`,
  Vercel Authentication now limited to previews (production public).
- Supabase project `tablesplit` created (eu-central-1, free plan). The pre-existing project was not touched.

## Blockers found so far (owner steps)
1. Edge Function secrets can only be entered by a human in the Supabase dashboard (the connector
   never handles secret values): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET_PLATFORM`,
   `STRIPE_WEBHOOK_SECRET_CONNECT` (reveal the two signing secrets in Stripe → Developers → Webhooks).
2. Stripe-hosted Connect onboarding (connect.stripe.com) is not reachable from the build environment —
   complete onboarding of the test restaurant with Stripe's test data via the dashboard button.
