# Tablesplit

**Live demo: https://tablesplit-app.vercel.app/demo** · Landing: https://tablesplit-app.vercel.app ·
Design system: https://tablesplit-app.vercel.app/design

QR pay-at-table and bill splitting for restaurants. Guests scan the permanent QR code on their table, see
the live bill, tap what they had (or split evenly, by amount, or pay the rest), add a tip and pay on their
own phone. Tax and tip are split fairly to the cent. The restaurant watches each table close live on a
dashboard.

> **Honest limits:** this is an MVP in **Stripe test mode only**. No real money moves. Live card
> payments additionally need the owner to set the Edge Function secrets and connect Stripe (see
> `docs/HANDOFF_SUMMARY.md`). Legal pages are **placeholders**, and nothing here is legal or tax
> clearance (`docs/COMPLIANCE.md`). App payments do not replace a TSE-secured register receipt.

![Guest demo](docs/screenshots/guest-demo.gif)

## Architecture

```mermaid
flowchart LR
  G[Guest phone<br>SvelteKit app] -- RPC: join, claim, quote --> DB[(Supabase Postgres<br>RLS + RPC-only writes)]
  D[Restaurant dashboard] -- RPC with user JWT --> DB
  DB -- Realtime Broadcast --> G & D
  G -- create-payment: ids only --> EF[Edge Functions]
  D -- refund / onboarding --> EF
  EF -- service RPCs --> DB
  EF -- direct charge + application fee --> S[Stripe Connect<br>restaurant's own account]
  G -- Payment Element --> S
  S -- signed webhooks --> EF
```

More in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): the trust boundaries, money flow, realtime,
POS adapters and the Reports CSV format.

## How money stays correct
- **Integer cents everywhere.** Percentages are basis points, rounding is half-up via BigInt
  `mulDivRound`, and remainders are distributed with the largest-remainder method, so parts always add
  up to the whole.
- **The server computes every amount.** The client sends only the table code, its guest token, the
  split mode and the tip choice. The database computes amount, VAT per rate, tip and platform fee.
- **The claimable unit is (item, unit index).** Exclusive and shared claims are row-locked in a fixed
  order. 27 parallel claims on one unit produce exactly one winner (`supabase/tests/concurrency.sh`).
- **VAT is a per-rate ledger.** Each payment consumes VAT per rate, and refunds lower the payment and
  the bill total together. Deferred constraint triggers re-check the invariants at commit.
- **The restaurant is the merchant.** Stripe Connect direct charges; Tablesplit never holds funds and
  takes only an `application_fee_amount` (on the bill share, never on the tip).
- **Idempotency.** One PaymentIntent per payment row, refund keys derived from the refund row, and
  webhook events de-duplicated. A success that arrives after a lock was released is refunded
  automatically.
- **Tests.** Property tests over 2,500 random operation sequences (`frontend/src/lib/core`), SQL
  ledger, RLS and concurrency tests, Deno handler tests with recorded Stripe fixtures, a real-Stripe
  test-mode integration harness, and Playwright E2E.

## Repo
```
frontend/            SvelteKit 3 app (guest app, dashboard, landing), core engine in src/lib/core
supabase/migrations  schema, RLS, RPCs, realtime, demo
supabase/functions   Edge Functions (the only place the Stripe secret key is used)
supabase/tests       SQL / RLS / concurrency tests (plain Postgres + shim)
scripts/             db tests, real-Stripe integration harness, git hooks
docs/                decisions, architecture, security, compliance, design, startup, pilot kit
```

## Run it
```bash
cd frontend && pnpm install
cp ../.env.example .env        # fill in the PUBLIC_* values (publishable keys only)
pnpm dev
pnpm lint && pnpm check && pnpm test && pnpm build
bash ../scripts/db-test.sh     # SQL/RLS/concurrency tests against a local Postgres
cd ../supabase/functions && deno test -A .
```

## Docs
[Decisions](docs/DECISIONS.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](docs/SECURITY.md) ·
[Compliance](docs/COMPLIANCE.md) · [Design](docs/DESIGN.md) · [Startup brief](docs/STARTUP.md) ·
[Pilot kit](docs/PILOT_KIT.md) · [Third party](docs/THIRD_PARTY.md) · [Audit log](docs/AUDIT_LOG.md) ·
[Handoff](docs/HANDOFF_SUMMARY.md)
