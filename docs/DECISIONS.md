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
