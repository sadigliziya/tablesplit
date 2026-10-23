# Tablesplit – Handoff Summary (Run 1, 2026-10-23)

## Live
- **Production:** https://tablesplit-app.vercel.app · **Demo:** https://tablesplit-app.vercel.app/demo ·
  Style guide: `/design` · Dashboard: `/dashboard`
- **What a visitor can do now:**
  - Open the demo table, join with a name, claim and share items, and watch "Simulate friends" claim
    live. Choose a split mode and tip and see the server-checked total.
  - Sign up for the pilot waitlist and read the legal placeholders.
  - Restaurant owners can sign in with an email code once the Supabase Auth email template is set
    (owner step 1). They can create a restaurant, tables and a QR PDF, run bills with cash or
    terminal payments, see reports and the CSV.
- **Stripe:** test mode only (`sk_test_` enforced).
- **Connect status:** not enabled. Card payments answer `payments_not_configured` until the owner sets
  the Edge Function secrets. Restaurants can switch to `platform_only_test_mode` for demos once the
  secrets exist.

## Repo
- **Branches:** `main` = production (merged via PRs #1–#3); `develop` = work branch (ADR-003).
- **Commits this run:** 17 on develop (15 authored, 2 PR merge commits), plus the PR #3 merge on main.
- **CI:** green on every develop commit since Phase 4 (frontend, database, edge-functions, gitleaks),
  checked via GitHub Actions.
- **Identity:** authored commits are all `Ziya Sadigli`. The merge commits are by GitHub.

## Status per phase
| Phase | Status | Notes |
|---|---|---|
| 1 Scaffold | done | SvelteKit 3, CI, gitleaks hook |
| 2 Core engine | done | integer cents, per-rate VAT ledger, state machines, 2,500-sequence property test |
| 3 Supabase | done | 9 migrations, RLS on all 15 tables, RPC-only writes, realtime, demo |
| 4 Edge Functions + Stripe | done (secrets pending) | 4 functions (v3), 2 webhook endpoints registered |
| 5 Guest app | done | de/en/tr, realtime + polling fallback, Payment Element |
| 6 Dashboard | done | onboarding, QR PDF, floor, bill editor, cash/terminal, refunds, reports/CSV, roles |
| 7 Landing | done | German-first, tap-to-start demo phone, ROI with labelled assumptions, waitlist, legal placeholders |
| 8 Deploy | partial | live and verified; **live card E2E (a/b/c) blocked on owner secrets** |
| 9 Design | done | Lighthouse on the live URL ≥ 95 perf, 100 a11y; screenshots + GIF |
| 10 Startup docs | done | STARTUP, PILOT_KIT, COMPLIANCE, ARCHITECTURE, SECURITY, THIRD_PARTY |
| 11 Final audit | partial | checks below run directly. The final cross-cutting audit was not completed; every phase had its own audit (AUDIT_LOG.md) |

## Deployment facts
- **Vercel:** project `tablesplit` (`prj_FpAIIXYJyDNGCgZ0GZkOtrKK2DJj`, team `sadigliziyas-projects`),
  SvelteKit, root `frontend`. It was renamed from the repo's old name, with the same id. Production
  domain `tablesplit-app.vercel.app` (ADR-015). Env: the 3 `PUBLIC_*` variables only. Vercel
  Authentication applies to previews only.
- **Supabase:** project `tablesplit` (ref `gdtedzqasbozphazzpbj`), eu-central-1, free plan.
- **Edge Functions (v3):**
  - `create-payment` and `stripe-webhook` with JWT verification off; they do their own checks
  - `connect-onboarding` and `refund` with JWT verification on
- **Webhooks:** registered for platform and Connect (`…/stripe-webhook?source=platform|connect`).
- **Secrets set:** none yet. Needed: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET_PLATFORM`,
  `STRIPE_WEBHOOK_SECRET_CONNECT`.

## Test results (final run, 2026-10-23)
- **Unit/property (Vitest):** 35/35 in 8 files.
- **SQL:** ledger and RLS pass. Concurrency: 27 parallel claims → 1 winner; 10 parallel full payments
  → 1 success, no over-collection.
- **Deno handlers:** 15/15 with recorded Stripe fixtures.
- **Playwright:** 7/7 against **live production** and 7/7 against the local build.
- **Live E2E payment scenarios:**
  - (a) two guests with 4242 and a shared item: **not run live (blocked)**
  - (b) declined card 4000 0000 0000 0002 releases the items: **not run live (blocked)**
  - (c) refund: **not run live (blocked)**
  - All three **pass** against the real Stripe test API with the local DB
    (`scripts/integration/stripe-local.ts`).
- **Lighthouse 13.5 (mobile, live):**

  | Page | Perf | A11y | Best practices | SEO |
  |---|---|---|---|---|
  | landing | 95 | 100 | 100 | 100 |
  | demo | 95 | 100 | 100 | 100 |
  | table | 96 | 100 | 100 | 63 |
  | dashboard | 99 | 100 | 100 | 63 |
  | impressum | 100 | 100 | 100 | 100 |
  | design | 100 | 100 | 100 | 63 |

  SEO 63 only on intended `noindex` pages. The axe checks run through Lighthouse; axe-core itself is
  MPL-2.0 and not used as a dependency.

## Security
- **RLS matrix** (`supabase/tests/02_rls.sql`, in CI) covers anon, guest via RPC, staff of A vs B,
  staff limits, owner, platform admin and service. See SECURITY.md.
- **Supabase advisor:** one warning, "leaked password protection" (not relevant: login uses email
  codes).
- **Secret scan:** full history (17 commits) is clean for Stripe keys, webhook secrets, `sb_secret_`,
  JWTs and private keys. gitleaks runs in CI on every push. The publishable keys aren't committed.
- **Bundle grep:** no secret values, only library prefix strings.
- **Open findings:** none blocking. Accepted: preview CORS trusts this team's `*.vercel.app` names.
  Owner decision pending: `pako` (MIT AND Zlib) via pdf-lib.

## Product gaps vs the MVP scope (honest list)
- No live card payment has run in production yet (secrets and Connect onboarding are owner steps).
- No in-app "booked in POS" confirmation and no automatic daily summary for the fiscal workflow.
- No retention job for guest names, the waitlist or rate-limit rows.
- No restaurant logo upload (name and accent colour only).
- Tips report per day only, not per shift.
- The POS adapter boundary exists (Standalone + tested Mock) but isn't wired into the UI. There is no
  real POS integration.
- No Figma files: the design system is code-first, with `/design` (ADR-017).
- OTP login depends on the Auth email template showing `{{ .Token }}` (owner step).

## Compliance gates before any live pilot (from COMPLIANCE.md)
1. Stripe confirms the Connect direct-charge model for German restaurants (merchant of record,
   refunds, disputes).
2. The fiscal workflow is agreed with the pilot's Steuerberater: how app payments are booked in the
   TSE register.
3. GDPR: privacy notice, DPA with restaurants, sub-processor DPAs, records of processing, retention
   implemented.
4. A lawyer finalises the Impressum, Datenschutz and AGB.
5. Live keys only after 1–4, with a deployment review.

## Key decisions (ADRs)
- **001:** SvelteKit 3 + Supabase + Vercel, one repo.
- **002:** Stripe Connect direct charges plus an application fee; the platform holds no funds.
- **003:** `develop`/`main`.
- **004:** native components (bits-ui needs Kit 2).
- **005:** own typed i18n.
- **006:** SQL tests on plain Postgres with a Supabase shim.
- **007:** money model of the engine (units, per-rate VAT, refunds).
- **008:** Stripe Accounts v2 + v1 PaymentIntents.
- **009:** realtime via Broadcast from triggers on unguessable topics.
- **010:** no destructive SQL; claims are released, not deleted.
- **011:** invoker wrappers over definer functions in a private schema.
- **012:** lazy lock expiry without pg_cron.
- **013:** system font stack.
- **014:** a declined card ends that payment attempt.
- **015:** production domain `tablesplit-app.vercel.app`.
- **016:** lazy Stripe.js.
- **017:** code-first design system, no Figma.

## Manual steps for the owner
1. **Supabase → Authentication → URL configuration:** Site URL `https://tablesplit-app.vercel.app`, and
   redirect URL `https://tablesplit-app.vercel.app/dashboard`. Also edit the email template so it shows
   `{{ .Token }}`. *Why:* the dashboard login asks for the emailed code, and the connector can't change
   Auth settings.
2. **Supabase → Edge Functions → Secrets:** `STRIPE_SECRET_KEY` (sk_test_…), plus
   `STRIPE_WEBHOOK_SECRET_PLATFORM` and `STRIPE_WEBHOOK_SECRET_CONNECT`. Reveal the last two in Stripe
   → Developers → Webhooks for the two registered endpoints. Then open the dashboard → Setup → Connect
   Stripe and complete onboarding with Stripe's test data. *Why:* secret values are entered only by a
   human, and connect.stripe.com was not reachable from the build environment. After this, run the live
   E2E scenarios (a)–(c).
3. **Optional clean-up:**
   - Delete the test users `e2e-owner@tablesplit.invalid`, `e2e-owner@tablesplit.test` and
     `tablesplit-e2e-owner@example.com`, and the "E2E Bistro …" restaurants.
   - Delete the waitlist row "E2E test row (delete)" and the probe functions `app.probe_noop` and
     `app.probe_delete`.
   - Remove the old Vercel domain that carries the forbidden name, and rename the GitHub repository.
   - Decide on `pako`.

## Recommended next steps
1. Run 3 pilot interviews (PILOT_KIT.md) before building more.
2. Complete owner steps 1–2 and run the live E2E (a)–(c) in test mode.
3. Add a "booked in POS" checkbox per payment and a daily summary for the Steuerberater.
4. Implement the retention job (guest names, waitlist, rate limits) once periods are agreed.
5. Have the compliance questions reviewed by a lawyer and a Steuerberater (COMPLIANCE.md).
6. Talk to Stripe about the Connect model and pricing for small German restaurants.
7. Pick the first POS integration target from interview data and implement a server-side adapter.
8. Add a shift-level tips report and logo upload.
9. Add error monitoring and alerting for the Edge Functions and webhooks before any live keys.
10. Build a printed sticker version from PILOT_KIT.md and test scanning in a dim room.

## Open questions for the owner
- Which wedge venue type do you have the warmest introductions to in the Ruhr area?
- Are you willing to accept `pako` (Zlib licence), or should PDF generation be replaced?
- Which pricing hypothesis (percentage, flat or pilot-free) do you want to test first?
- Which GitHub repository name should replace the current one?
- Who will be the legal entity for the Impressum and the Stripe platform account?
