# Audit log

Findings from the audit of each phase.
Severity: **B** = blocking (fixed before commit), **N** = non-blocking (tracked).

## Phase 1 — scaffold (2026-10-22)
Result: 0 B, 8 N. Hook regex verified to block fake `sk_live_`/`sk_test_`/`rk_live_` strings.
- N fixed: `frontend/.gitignore` re-included `.env.test` → removed.
- N fixed: `.gitleaks.toml` allowlisted all of `.env.example` → now only the `_<placeholder>` regex.
- N fixed: pre-commit fallback dropped whole lines containing the fixture marker → now strips only the token.
- N fixed: ADR-006 claimed CI has no Docker → scoped to the local environment.
- N fixed: ADR-002 wording on `refund_application_fee` default; added Stripe guide link.
- N open: CI actions pinned by tag, gitleaks download not checksum-verified.
- N accepted: the project docs reference directories/docs that later phases create.

## Phase 2 — split engine (2026-10-22)
Result: 3 B, 6 N, plus test-strength notes. All B fixed before commit.
- B fixed: refunds left units covered → VAT of later payments landed on the wrong rate. New model:
  refunds lower bill total and payment together (ADR-007); per-rate VAT ledger.
- B fixed: per-rate VAT across payments didn't reconcile when amount and item payments mixed →
  `attributeVat` consumes remaining per-rate amounts; property test now checks exact per-rate equality.
- B fixed: success after lock expiry threw → flagged `lateSuccess`, not counted, auto-refund at webhook layer.
- N fixed: unchecked sums / no price cap → `add()` everywhere, price ≤ 10M cents, qty ≤ 999.
- N fixed: VAT authority documented (POS/TSE receipt is the fiscal record).
- N fixed: discount fixed per rate at set time; edits validated per rate.
- N accepted: even split uses the available balance (UI asks "people still paying").
- N accepted: items stay non-voidable after refund (refund = comp).
- N accepted: state.ts/ADR mention SQL mirror → implemented in Phase 3.
- Tests strengthened: independent total oracle, per-rate VAT reconciliation, late/out-of-order
  webhooks, tip refunds, close/reopen, large prices, non-vacuity guard (>2000/2500 runs with payments).
  Mutation checks (remove balance cap, remove exclusive-claim rule, remove VAT rate cap) all fail the suite.

## Phase 3 — database (2026-10-22)
Result: 1 B, 9 N. Probed as anon/guest/staff/owner in rolled-back transactions.
- B fixed: lazy lock expiry canceled payments that still had a live PaymentIntent and the sweep
  never saw them → PI-backed payments get a 5-minute grace period; sweep (create-payment and
  webhook) cancels the PI at Stripe before releasing; late successes are auto-refunded. Regression test added.
- N fixed: guests could block staff with a pending "pay the rest" → `cancel_pending_payment` staff RPC.
- N fixed: lookup rate limit rolled back with the exception → soft miss (`{"error":"table_not_found"}`);
  IP taken from `cf-connecting-ip` / last `x-forwarded-for` hop.
- N fixed: lock-order inversion (expire_locks) → bill lock first.
- N fixed: failed webhook processing lost the event → `error:` results are re-processable.
- N fixed: request_refund read a stale payment → re-select under lock; refunds are owner-only.
- N fixed: attach_payment_intent accepted canceled payments / any account → status + account checks;
  payment mode limited to connect / platform_only_test_mode.
- N fixed: quote line order differed from the client engine → ordered by item position.
- N accepted (documented): per-bill join cap can be exhausted by a QR holder (raised to 120/h, cap 50);
  add_member reveals whether an email is registered (rate-limited 20/day, owner-only).

## Phase 4 — Edge Functions + Stripe (2026-10-22)
Result: 1 B, 7 N. 15 Deno tests + real-Stripe integration harness pass.
- B fixed: a timeout/5xx on refund creation marked the refund failed → owner retry could refund twice.
  Now only a 4xx StripeError fails it; otherwise it stays pending (still blocks a second refund).
  `apply_refund`/`svc_complete_refund` never apply a refund that is already failed. Tests added (Deno + SQL).
- N fixed: late-success refunds on Connect now also refund the application fee.
- N fixed: refund events are matched against the payment's account (`svc_complete_refund_checked`);
  non-UUID refund ids are ignored.
- N fixed: events whose processing died mid-way become re-processable after 5 minutes.
- N fixed: create-payment never expires an existing payment that a parallel tap may be confirming.
- N fixed: CORS pinned to production + this team's previews + localhost dev ports.
- N fixed: `account.updated` must match the event's account.
- N accepted (ADR-014): a declined card cancels the PaymentIntent and releases the items; retry = new payment.

## Phase 5 — guest app (2026-10-23)
Result: 2 B, 7 N. Unit 27/27, Playwright 3/3 (local build against the hosted Supabase).
- B fixed: `?redirect_status=succeeded` (or a client-side "processing") showed a full "Paid" screen —
  usable as fake proof of payment. Now "Paid — thank you!" appears only when the guest's own payment is
  `succeeded` in the database (set by the webhook); otherwise "Payment submitted — waiting for confirmation".
- B fixed: copy claimed "the restaurant sees it right away" → neutral, verifiable wording (de/en/tr).
- N fixed: custom tip parsed with the integer euro parser (no float maths).
- N fixed: Stripe redirect parameters (incl. PaymentIntent client secret) stripped from the URL on load.
- N fixed: a failed tap no longer restores an older snapshot over a parallel tap's result.
- N fixed: restaurant accent colour validated as #rrggbb before going into a style attribute.
- N fixed: confirmPayment wrapped in try/finally; stepper buttons labelled; failure copy softened.
- Also fixed during testing: out-of-order RPC responses could show a stale bill → version guard +
  reconcile-after-settle.

## Phase 6 — dashboard (2026-10-23)
Result: 1 B, 7 N. Unit 33/33, Playwright 4/4 (local build against the hosted Supabase).
- B fixed: CSV export only quoted separators — a co-owner could name tables `=HYPERLINK(…)` and the
  formula would run when the export is opened in Excel. Cells starting with `= + - @ TAB CR` now get a
  leading `'`; `\r` is quoted too. Test added.
- N fixed: QR sheets and copied links always use the production origin on `*.vercel.app` deployments, so a
  sheet printed from a preview build stays valid.
- N fixed: QR PDF no longer fails on Turkish letters the standard PDF font can't encode (ğ/ş/ı are
  transliterated, anything else becomes `?`). Test added.
- N fixed: sign-out / user change clears the previous user's restaurant list and role; sign-out errors caught.
- N fixed: report default date range uses Europe/Berlin calendar days, matching the server grouping.
- N fixed: live updates no longer reset the VAT dropdown while staff enter an item.
- N fixed: separate "not found or no access" message instead of "only owners" for missing tables/restaurants.
- N fixed: login copy no longer says "6-digit" (the field accepts 6–10 digit codes).

## Phase 7 — landing page, waitlist, legal placeholders (2026-10-23)
Result: 0 B, 8 N. Unit 33/33, Playwright 6/6 (landing at 375px, waitlist honeypot, guest, dashboard).
- N fixed: the hero phone no longer starts a demo session on every page view; it starts on a tap
  (crawlers and drive-by visits can't use up the global demo rate limit).
- N fixed: `frame-ancestors 'self'` + `X-Frame-Options: SAMEORIGIN` (clickjacking), plus nosniff and
  referrer policy, via `hooks.server.ts` and `vercel.json` (static/prerendered files).
- N fixed: privacy link in the consent label opens in a new tab (form input is kept).
- N fixed: honeypot labelled "leave this field empty" with a neutral name, so browsers don't autofill it.
- N fixed: removed the unlinked "see our compliance notes" phrase; dropped the "in seconds" claim
  ("to the cent" is what the engine guarantees); wallets described as "where Stripe offers it".
- N fixed: nav landmarks get their own labels; landing spec runs at 375px and uses a neutral email.
- Verified live: an anon waitlist insert against the hosted database returns 201 (one row marked
  "E2E test row (delete)").

## Phase 8 — deploy (2026-10-23)
Result: 0 B, 3 N (diff of the deploy fixes: onboarding return URL, production origin switch).
- Found during deploy (not by the audit): `tablesplit.vercel.app` belongs to an unrelated project, and our
  QR codes, CORS fallback and Stripe return URL pointed there. Switched to our own `tablesplit-app.vercel.app`;
  the foreign origin is no longer allowed by CORS.
- Found during deploy: Stripe onboarding returned owners to a non-existent `/settings` page → `/setup`.
- N fixed: a Deno test now asserts the onboarding return/refresh URLs.
- N accepted: the preview CORS pattern trusts `tablesplit-*-sadigliziyas-projects.vercel.app`. Vercel issues
  that team-suffixed name only to this team's deployments, and auth is bearer-only.
- N checked: `APP_URL` is not set as a function secret, so the code default (production origin) applies.
- Live checks: Playwright 6/6 against production; the 4 functions are smoke-tested (expected 400/401/503 answers,
  correct CORS); the bundle has no secret values; no Vercel runtime errors.

## Phase 9 — design pass (2026-10-23)
Result: 0 B, 4 N. Unit 34/34, Playwright 7/7 (local build).
- Checked: lazy Stripe.js still passes the publishable key and the server's `stripeAccount`; no money path
  changed. Screenshots and the GIF show only demo/test data.
- N fixed: DESIGN.md claimed an overflow check on every page. The guest spec now runs at 375 px with an
  overflow assertion, and the text says exactly which specs check what.
- N fixed: before/after performance numbers are labelled live vs local build, with the date.
- N fixed: ink-muted contrast is 6.5:1 (it said 6.6).
- N noted in DESIGN.md: with lazy Stripe.js, Stripe's fraud signals start when the payment form opens.
- Added in this phase (spec gaps): `PosAdapter` interface with `StandaloneAdapter` and a tested
  `MockPosAdapter` (integer cents, idempotent `markPaid`, no overpay); `/design` showcase route (noindex).

## Phase 10 — startup and project docs (2026-10-23)
Result: 0 B, 5 N. 18 doc claims spot-checked against code/tests (16 exact). Unit 35/35.
- N fixed: SECURITY.md concurrency claim now matches the test (10 parallel full-amount cash payments).
- N fixed: STARTUP.md no longer says the platform fee is owner-configurable (operator-set per restaurant).
- N fixed: `StandaloneAdapter.markPaid` books each `paymentRef` once; cash tips are documented as not tracked.
- N fixed: `MockPosAdapter.markPaid` treats retries after close and duplicate refs in one batch as no-ops.
- N fixed: `billTotalCents` validates integer prices, positive quantities and the discount. Tests added.
- Also: removed the unused `@lucide/svelte` dependency. Flagged `pako` ("MIT AND Zlib", via pdf-lib)
  for an owner decision in THIRD_PARTY.md.

## Phase 11 — final checks (2026-10-23)
The cross-cutting audit was not completed. These checks were run directly instead:
- Full-history secret scan (17 commits): no Stripe secret/restricted keys, webhook secrets, `sb_secret_`,
  JWTs or private keys; the publishable keys are not committed either. gitleaks runs in CI.
- No attribution trailers in any commit message. The owner email appears only in commit metadata, never
  in file content.
- Every table has RLS enabled; there are no `SECURITY DEFINER` functions in `public`; the frontend reads
  only the 3 `PUBLIC_*` env vars.
- Brand grep: the forbidden name appears only in the repo name / old Vercel domain (owner steps).
- All suites green: SQL/RLS/concurrency, Deno 15/15, unit 35/35, Playwright 7/7 live and local.
