# Architecture

```mermaid
flowchart LR
  subgraph Guest phone
    G[Guest app<br>/t/code, /demo]
  end
  subgraph Restaurant
    D[Dashboard<br>/dashboard]
    POS[(Restaurant POS + TSE)]
  end
  subgraph Vercel [Vercel: SvelteKit 3]
    W[Static + SSR pages<br>landing, legal, app shell]
  end
  subgraph Supabase [Supabase eu-central-1]
    API[PostgREST<br>public = invoker wrappers]
    APP[(Postgres<br>app schema: SECURITY DEFINER logic<br>RLS on every table)]
    RT[Realtime Broadcast<br>unguessable topics]
    EF[Edge Functions<br>create-payment, stripe-webhook,<br>connect-onboarding, refund]
  end
  S[Stripe<br>Connect direct charges]

  G -- RPC: join, claim, quote --> API
  D -- RPC with user JWT --> API
  API --> APP
  APP -- triggers --> RT
  RT -- bill/floor changed --> G & D
  G -- create-payment (ids only) --> EF
  D -- refund, onboarding (JWT) --> EF
  EF -- svc_* RPCs --> APP
  EF -- PaymentIntent on the restaurant's account --> S
  G -- Payment Element --> S
  S -- webhooks (platform + connect) --> EF
  D -. book payments .-> POS
  W --- G & D
```

## Components
| Part | Where | Notes |
|---|---|---|
| Frontend | `frontend/` (SvelteKit 3, Svelte 5, Tailwind 4), Vercel `tablesplit-app.vercel.app` | Guest app and dashboard are client-rendered (`ssr = false`); landing and legal pages are server/prerendered |
| Core engine | `frontend/src/lib/core/` | Pure TypeScript, no I/O: money, VAT, tip, state machines, ledger model with property tests (ADR-007). The SQL ledger implements the same rules server-side |
| Database | `supabase/migrations/` | Tables: restaurants, restaurant_members, tables, bills, bill_items, guests, claims, payments, refunds, payment_events, money_audit, platform_admins, waitlist, rate_limits, demo_sessions |
| Edge Functions | `supabase/functions/` | The only place the Stripe secret key is used. Handlers are dependency-injected and tested with recorded Stripe fixtures |

## Trust boundaries and the RPC model
- **Clients never write tables.** Every write is an RPC. The `public` schema holds only
  `SECURITY INVOKER` one-line wrappers; the logic lives in `SECURITY DEFINER` functions in the
  unexposed `app` schema with `search_path = ''` (ADR-011).
- **Guests** are anonymous. `join_table` returns a random guest token (stored only as a SHA-256 hash),
  and every guest RPC needs the table code plus that token. Guests can't read tables directly.
- **Staff and owners** sign in with an email code (Supabase Auth). RLS lets members read their own
  restaurant's rows. Owner-only: refunds, reports, settings, money_audit.
- **Service RPCs** (`svc_*`) are granted only to the service role used inside Edge Functions.

## Money flow
1. A guest claims units of items (`claim_item`; one row per item unit, exclusive or shared). Claims are
   never deleted. They are released (`released_at`) so history stays intact (ADR-010).
2. `create-payment` receives **only** the table code, guest token, split mode, tip choice and an
   optional receipt email. `svc_begin_payment` computes the amount, VAT split, tip and platform fee in
   integer cents, locks the units (15-minute lock), and returns the amounts.
3. The function creates a PaymentIntent **on the restaurant's connected account** (direct charge) with
   `application_fee_amount`. The idempotency key is derived from the payment row.
4. Stripe webhooks (`?source=platform|connect`, signature-verified, de-duplicated by event id) settle
   the payment: succeeded → units paid; failed or canceled → units released (ADR-014). A success after
   the lock was released is refunded automatically, including the application fee.
5. Refunds are owner-only (`request_refund` checks amounts in the DB), with an idempotency key derived
   from the refund row. Only a definite 4xx marks a refund as failed; timeouts stay pending.
6. Every money change writes an append-only `money_audit` row. Deferred constraint triggers check the
   bill invariants at commit (paid + reserved ≤ total, per-rate VAT reconciliation).

## Realtime
Triggers call `realtime.send` on per-bill and per-restaurant topics. Topic names are random tokens that
only participants receive (ADR-009). Clients re-fetch through RPCs on a broadcast; they never trust the
payload. A version guard drops stale responses, and a 2–5 s polling fallback covers dropped sockets.
Lock expiry is lazy, without pg_cron (ADR-012).

## POS adapters
`frontend/src/lib/pos/adapter.ts` defines the boundary:

```ts
interface PosAdapter {
  getOpenBill(tableRef: string): Promise<PosBill | null>;
  onBillChanged(tableRef: string, cb: (bill: PosBill | null) => void): () => void;
  markPaid(billRef: string, payments: PosPayment[]): Promise<void>;
}
```

- `StandaloneAdapter`: the bill lives in Tablesplit (the dashboard bill editor). Card payments are
  recorded by the webhook; `markPaid` books cash/terminal amounts.
- `MockPosAdapter`: a simulated POS (orders arrive over time, payments are booked idempotently, the
  bill closes when fully paid). Used in tests and suitable for demos.

**How a real adapter plugs in** (for a POS with a partner API):
1. A server-side adapter (an Edge Function, never the browser) holds the POS credentials as function
   secrets per restaurant.
2. `getOpenBill` / `onBillChanged` map POS orders to `bills` / `bill_items` through a sync RPC that
   upserts by the POS line id (`ref`). The POS stays the source of truth for items; Tablesplit keeps
   claims, payments and the audit trail.
3. Lines that are already claimed or paid must not silently change. The sync flags a conflict, and the
   guest sees "the bill changed" (the same path as staff edits today).
4. `markPaid` is called from the webhook after a payment succeeds, with the Tablesplit payment id as
   the idempotency key.
5. **Fiscal constraint (Germany):** the POS books the payment against its **TSE** and prints or issues
   the receipt. This is what removes the manual "book it in the register" step of standalone mode
   (COMPLIANCE.md). Without it, every app payment must be booked by staff.

## Reports CSV
`Reports → Export CSV` (owner only). One row per payment; CRLF line endings; UTF-8 with BOM.
German format option: `;` separator and `1.234,56` amounts.

| Column | Meaning |
|---|---|
| `date` | Europe/Berlin calendar day |
| `time_utc` | payment time, ISO 8601 UTC |
| `table` | table label. Cells starting with `= + - @`, tab or CR get a leading `'` to prevent formula injection |
| `method` | `card`, `cash`, `terminal` |
| `kind` | `items` or `amount` |
| `status` | payment status |
| `bill_amount` | amount for the bill (excluding tip) |
| `tip` | tip |
| `platform_fee` | Tablesplit application fee (Stripe fees are on the restaurant's Stripe account and not included) |
| `refunded_bill`, `refunded_tip` | refunded parts |
| `vat_<rate>_gross`, `vat_<rate>_net`, `vat_<rate>_vat` | per VAT rate in the export, e.g. `vat_19_gross`, `vat_7_net` |

## Environments and secrets
- Vercel env (production and preview): `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_ANON_KEY` (publishable
  key), `PUBLIC_STRIPE_PUBLISHABLE_KEY` (`pk_test_`). Nothing else.
- Edge Function secrets (set by the owner in the Supabase dashboard): `STRIPE_SECRET_KEY` (`sk_test_`
  only), `STRIPE_WEBHOOK_SECRET_PLATFORM`, `STRIPE_WEBHOOK_SECRET_CONNECT`, optional `APP_URL`. The
  service role is injected by the runtime and never stored anywhere else.
- Stripe webhooks: platform and connect endpoints at
  `https://gdtedzqasbozphazzpbj.supabase.co/functions/v1/stripe-webhook?source=platform|connect`.
