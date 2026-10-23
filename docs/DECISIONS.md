# Architecture Decision Records

Format: context → decision → consequences. Newest decisions are appended at the bottom.

---

## ADR-001 — Stack and single-repo layout

**Context.** We need a deployable MVP with a guest web app (no install), a restaurant dashboard,
realtime updates, a Postgres database with row-level security, and payments, on free tiers only.

**Decision.** One monorepo with:
- `frontend/`: SvelteKit 3 (Svelte 5 runes) + TypeScript + Tailwind 4, `@sveltejs/adapter-vercel`,
  deployed to the existing Vercel project (root directory `frontend`, region `fra1`).
- `supabase/`: Postgres migrations, Edge Functions (Deno), SQL tests.
- Stripe (test mode) via Edge Functions only.
- pnpm, Vitest + fast-check, Playwright, Deno test, GitHub Actions.

SvelteKit 3 removed the `$lib` alias in favour of Node subpath imports (`#lib/*`). We follow the
new convention and import with explicit `.js` extensions so both Vite and `svelte-check` resolve.

**Consequences.** A single `pnpm` project in `frontend/` (no workspace root). Some ecosystem
packages still declare peer ranges for Kit 2 (see ADR-004).

---

## ADR-002 — Stripe Connect with Standard accounts and direct charges

**Context.** The restaurant must be the merchant of record and the platform must never hold guest
funds. Stripe's SaaS-platform guide (https://docs.stripe.com/connect/saas) describes connected accounts that own their Stripe dashboard,
direct charges, and an application fee for the platform.

**Decision.** Each restaurant gets a **Standard** connected account (Stripe-hosted onboarding via
Account Links). Every PaymentIntent is created **on the connected account** (`Stripe-Account`
header) with `application_fee_amount`. The connected account pays Stripe fees and handles disputes.
The final API generation (Accounts v1 `type=standard` vs Accounts v2) is confirmed in ADR-008 after
probing the session's key.

**Consequences.** Payment events arrive as Connect events → a separate Connect webhook endpoint is
required. Refunds are created on the connected account. Our choice (Stripe's API default is `false`) is to
refund the application fee proportionally (`refund_application_fee=true`).

---

## ADR-003 — Branches

**Context.** The owner wants `main` = production and day-to-day work on `develop`.

**Decision.** Work happens on `develop`. Each phase is pushed to `develop` (fast-forward only). `main` only receives the one `develop → main`
PR for the first production deploy.

**Consequences.** Vercel builds previews from `develop` and production from `main`.

---

## ADR-004 — Native-element components instead of shadcn-svelte / bits-ui

**Context.** `bits-ui` (and its dependency `runed`) declare a peer dependency on `@sveltejs/kit@^2`;
the project uses Kit 3. shadcn-svelte copies components built on bits-ui into the repo.

**Decision.** Build a small component library in `frontend/src/lib/ui/` on native, accessible
elements (`<button>`, `<dialog>`, `<details>`, radio groups, `aria-live` regions), styled with our
own CSS-variable tokens. Keep `@lucide/svelte` (icons, ISC) and `svelte-sonner` (toasts, MIT).

**Consequences.** Fewer dependencies and no peer conflicts; we own focus management for the bottom
sheet (native `<dialog>` handles focus trapping and Escape).

---

## ADR-005 — Lightweight typed i18n instead of Paraglide JS

**Context.** Paraglide JS 2 compiles messages via inlang plugins that are fetched from a CDN at
build time; that is fragile in restricted networks and adds a build step. We need de/en/tr from
day one with easy extension.

**Decision.** `frontend/src/lib/i18n/` holds one flat TypeScript dictionary per locale (`en.ts` is
the source of truth and defines the key type; `de.ts` and `tr.ts` must satisfy it, so a missing
key is a type error). A `t(key, params)` helper does `{param}` interpolation; number/currency
formatting uses `Intl`. Locale = `?lang=` → cookie → `Accept-Language` → `de`.

**Consequences.** No pluralisation engine (we only need a few plural forms, handled by separate
keys). Adding a language = one file + one entry in the locale list.

---

## ADR-006 — Local SQL tests on plain Postgres with a Supabase shim

**Context.** The local environment has no running Docker daemon and the Supabase CLI binary cannot be
downloaded here (GitHub release downloads are blocked by a proxy). GitHub-hosted CI runners
do have Docker, but a plain Postgres service container is faster and needs no CLI. RLS, tenant isolation and concurrency must still be tested against a real Postgres.

**Decision.** `supabase/tests/shim.sql` creates the Supabase roles (`anon`, `authenticated`,
`service_role`), the `auth` schema with `auth.users`, `auth.uid()`/`auth.jwt()` reading
`request.jwt.claims`, and a no-op `realtime.send`. `scripts/db-test.sh` creates a scratch database,
applies the shim and then every migration in order, then runs `supabase/tests/*.sql` (plain SQL
with `DO` assertions) and the parallel-claim concurrency test.

**Consequences.** Tests exercise the real migrations and policies, but not Supabase's own
extensions (Realtime delivery, `pg_cron`). Those are verified on the hosted project.

---

## ADR-007 — Split-engine money model

**Context.** Guests mix "my items", even split, custom amounts and "pay the rest" on one bill, while
staff may edit the bill during payment. Every combination must sum exactly and never over-collect.

**Decision.**
- Integer cents; percentages in integer basis points; one rounding rule (half-up via BigInt
  `mulDivRound`) used for tips, VAT, discount scaling and fees, mirrored in SQL.
- Allocation = largest remainder; ties go to the earlier guest (join order).
- The claimable unit is `(item, unit index)`: a line with qty 3 has 3 units.
- A unit's *open* amount (price − locked shares) is split equally among its unpaid claimants. A
  pending/paid claim locks its share, so a later joiner can never cause an over-payment.
- Exclusive vs shared is per claim: an exclusive claim blocks everyone else; shared claims can be joined.
- A bill-level discount is split over VAT rates when it is set (fixed afterwards) and scales item
  payments cumulatively (`scale(covered+mine) − scale(covered)`), which telescopes to exactly the
  bill total once all units are covered.
- Every payment is capped by the *available* balance (total − paid − pending).
- Prices are gross (VAT included). **Per-rate VAT ledger:** each payment consumes VAT from the bill's
  remaining per-rate amounts — item payments take their own items' rates first, overflow and amount
  payments are allocated over what remains. A rate never receives more than it holds, so once the
  bill is fully paid the payments' per-rate gross equals the bill's per-rate gross exactly.
  Payment-level VAT lines are informational (guest receipt); the fiscal record is the POS/TSE
  receipt for the whole bill (see COMPLIANCE.md).
- Tip = separate line computed on the guest's own subtotal; "round up" lifts subtotal + tip to the
  next euro; custom tips are capped at max(subtotal, 50 €).
- Staff edits are rejected if the total would drop below paid + pending or any rate's remaining
  amount would go negative. Items with pending/paid claims can't be voided or repriced.
- **A refund comps money:** it lowers the payment *and* the bill total by the same amount, so the
  open balance is unchanged and nobody else is asked to pay for it.
- Payment failure, cancellation or lock expiry releases the locked units (claims removed). A success
  that arrives after the lock was released is flagged `lateSuccess`, is not counted, and must be
  refunded in full by the webhook layer. Other stale/out-of-order events are ignored.
- Even split divides the *currently available* balance by the number of people still paying.
- Limits: unit price ≤ 100 000 €, qty ≤ 999 (keeps all sums far below 2^53).

**Consequences.** With a discount, item payers get the discount proportionally; rounding residue lands
on whoever covers the last units. A refund after closing keeps the bill closed (post-hoc correction).

---

## ADR-009 — Realtime via Broadcast from a database trigger

**Context.** Guests must see other guests' claims within about a second; the dashboard needs live
table status. Postgres Changes would require exposing table rows to anon via RLS.

**Decision.** An `AFTER INSERT/UPDATE` trigger on `bills` calls `realtime.send` whenever the bill's
`version` or `status` changes (every ledger operation bumps the version). Topics are unguessable
random tokens: one per bill (`bills.topic`, payload `{v, status}`) and one per restaurant
(`restaurants.realtime_topic`, payload `{billId, tableId, status, v}`). Payloads carry no personal
data; clients re-fetch through the RPC. Broadcast failures are swallowed so they can never roll back
a money operation. The client falls back to polling `get_table_bill` every 2 s when the channel
is not `SUBSCRIBED`.

**Consequences.** Public channels rely on topic secrecy (same trust level as the table QR code);
private channels with Realtime Authorization are a later hardening step.

---

## ADR-010 — No destructive statements: claims are released, not deleted

**Context.** The Supabase connector asks for interactive confirmation of statements containing a
`DELETE … WHERE` (even inside function bodies) and blocks `DROP`. Nobody can confirm during an
autonomous run. Deleting claims also loses history.

**Decision.** Claims get `released_at`; releasing (guest un-claim, payment failure/cancel/expiry,
item void) sets it, nulls the payment link and marks the row shared so the one-exclusive-claim index
ignores it. A re-claim by the same guest reactivates the row (`ON CONFLICT … DO UPDATE`). Expired
demo tables are deactivated (`active = false`) instead of deleted. Two harmless probe functions
(`app.probe_noop`, `app.probe_delete`, EXECUTE revoked) were created on the hosted DB while
diagnosing this and remain until the owner removes them.

**Consequences.** Claim history is preserved. Old demo rows and `rate_limits` windows accumulate;
a periodic purge is an owner-run maintenance step (see HANDOFF_SUMMARY).

---

## ADR-011 — API = SECURITY INVOKER wrappers over SECURITY DEFINER bodies in a private schema

**Context.** Guests and staff call RPCs that need elevated rights (guests never touch tables).
Supabase's advisor flags SECURITY DEFINER functions in the exposed `public` schema.

**Decision.** All privileged bodies live in the unexposed `app` schema with `SET search_path = ''`.
`public` contains only one-line `SECURITY INVOKER` wrappers. EXECUTE is granted per audience: guest
RPCs to `anon`/`authenticated`, staff RPCs to `authenticated` (membership is checked inside),
`svc_*` RPCs to `service_role` only (Edge Functions). Everything else in `app` is revoked.

**Consequences.** Security advisor: 0 findings. Adding an RPC means adding the body in `app`, a
wrapper in `public`, and its name to the grant sweep.

---

## ADR-012 — Lock expiry and cleanup without pg_cron

**Context.** `pg_cron` is not enabled on the project; payments lock units for 15 minutes.

**Decision.** Lazy expiry: every read (`get_table_bill`), payment start and close runs
`app.expire_locks` for that bill. The `stripe-webhook` function also sweeps `svc_expired_intents`
and cancels their PaymentIntents at Stripe, so an abandoned PI cannot succeed later; if it still
does, the late success is flagged and refunded automatically (ADR-007).

**Consequences.** No background job is required for correctness.

---

## ADR-008 — Stripe API generation: Accounts v2 (Standard-equivalent) + v1 PaymentIntents

**Context.** Probing the session's test key: `POST /v1/accounts` (`type=standard`) is refused for new
Connect integrations ("create connected accounts with POST /v2/core/accounts"). The account's
default API version is `2026-09-30.endive`.

**Decision.** Connected accounts are created with **Accounts v2**: `dashboard: "full"`,
`defaults.responsibilities = {fees_collector: "stripe", losses_collector: "stripe"}`, merchant
configuration with `card_payments` requested, `identity.country = "de"` — the v2 equivalent of a
Standard account (restaurant owns its Stripe dashboard, pays Stripe fees, bears disputes).
Onboarding uses v2 Account Links (`use_case.type = account_onboarding`). Payments stay on v1:
PaymentIntents created **on the connected account** (`Stripe-Account` header, direct charge) with
`application_fee_amount`. Readiness = `configuration.merchant.capabilities.card_payments.status
== "active"`, read by `connect-onboarding` (action `status`) and on `account.updated`.

**Consequences.** All v2 calls pin `Stripe-Version: 2026-09-30.endive`. Hosted onboarding
(`connect.stripe.com`) is not reachable from the build session, so completing a test account's
onboarding with Stripe test data is an owner step. Until a restaurant's account is active the owner
may switch it to `platform_only_test_mode` (charges on the platform test account, no fee; flagged
in the dashboard) — test mode only.

---

## ADR-013 — System font stack instead of Inter/Geist

**Context.** The license rule allows only MIT/Apache-2.0/BSD/ISC dependencies; Inter and Geist are
licensed under the SIL OFL. Guests are on mobile data in a restaurant.

**Decision.** Use the platform UI font stack (`ui-sans-serif, system-ui, …`) with tabular figures
for all amounts, and the platform serif stack for the landing headline. No web fonts are shipped.

**Consequences.** Zero font bytes, native rendering on each device; the brand look varies slightly
between iOS/Android/desktop.

---

## ADR-014 — A declined card ends that payment attempt

**Context.** Stripe keeps a PaymentIntent retryable after `payment_intent.payment_failed`. Our items
are locked to one payment row.

**Decision.** On `payment_failed` the payment row becomes `failed`, its items are released
immediately (other guests may claim them) and the PaymentIntent is canceled at Stripe so it can never
succeed later. A retry creates a new payment and PaymentIntent.

**Consequences.** Simple, auditable states; a guest retrying with another card taps "Pay" again.

---

## ADR-015 — Production domain `tablesplit-app.vercel.app`

**Context.** The spec asks for the free `*.vercel.app` URL. `tablesplit.vercel.app` belongs to an
unrelated project (a stock Next.js page). The Vercel project's original domain contains the name of a
consumer expense-splitting app, which the brand rule forbids.

**Decision.** Add the free domain `tablesplit-app.vercel.app` to the project and use it everywhere: printed
QR codes (`SITE_URL`), the Edge Function CORS allow-list and fallback, and the Stripe onboarding
return URL. The foreign domain is no longer allowed by CORS. Previews print production URLs on QR sheets.

**Consequences.** Printed QR codes are stable. The old project domain still exists, and its removal is an
owner step. A custom domain later only needs `SITE_URL`, the CORS pattern and the Supabase Auth URLs
changed.

---

## ADR-016 — Load Stripe.js only when the payment form opens

**Context.** Importing `@stripe/stripe-js` injects Stripe.js (about 274 KB) on every guest page view. On a
throttled phone this delayed the bill (LCP 4.8 s) and blocked the main thread.

**Decision.** Use the `@stripe/stripe-js/pure` entry. Stripe.js loads when a guest opens the payment
sheet.

**Consequences.** LCP dropped to about 2.6 s and TBT to 20 ms (local build). Stripe's fraud signals start
when the payment form opens rather than on page load. Revisit this if Radar results suffer.

---

## ADR-017 — Code-first design system, no Figma in this run

**Context.** The spec makes Figma optional and says it must never block a phase. The usage budget is
limited.

**Decision.** Tokens live in `app.css` (semantic roles, light and dark), the components in `lib/ui`, and
the living style guide is the `/design` route (noindex). The six key screens are documented as
screenshots in `docs/DESIGN.md` instead of Figma frames.

**Consequences.** One source of truth, the code. A Figma library can be generated from `/design` later
if a designer joins.
