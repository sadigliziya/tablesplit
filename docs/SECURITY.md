# Security

## What we protect
1. **Money correctness:** nobody can pay less than they owe, pay twice for the same unit, refund more
   than was paid, or change an amount from the client.
2. **Tenant isolation:** restaurant A's staff never see or change restaurant B's data.
3. **Secrets:** the Stripe secret key, webhook signing secrets and the service role never reach the
   browser, git or logs.
4. **Guest privacy:** minimal data, no accounts, nothing about other guests beyond display names.

## Controls
| Area | Control |
|---|---|
| Writes | RPCs only. `public` holds `SECURITY INVOKER` wrappers; logic is `SECURITY DEFINER` in the unexposed `app` schema with `search_path = ''`. Direct table writes are revoked for anon and authenticated |
| Reads | RLS on every table. Members read their own restaurant; owner-only for refunds, money_audit and reports; anon reads nothing directly |
| Guests | Table code plus a random guest token per session (stored as SHA-256). Tokens are bound to one table. Guest views exclude emails and token data |
| Amounts | Clients send ids and choices only. Amounts, VAT, tip and fee are computed in SQL in integer cents (`mul_div_round`, largest remainder). Deferred constraint triggers re-check bill invariants at commit |
| Concurrency | Row locks in a fixed order. The concurrency tests show that 27 parallel claims on one unit produce 1 winner, and 10 parallel full-amount cash payments produce 1 success |
| Payments | PaymentIntent idempotency key from the payment row; one PI per payment; 15-minute unit lock; a late success after release is auto-refunded |
| Webhooks | HMAC-SHA256 signature check with a 5-minute tolerance and a separate secret per endpoint; event id de-duplication; account ↔ endpoint match; failed events re-processable |
| Refunds | Owner-only; amount limits in the DB; idempotency key from the refund row; timeouts stay pending (no double refund) |
| Stripe mode | The Edge Functions refuse any key that isn't `sk_test_`; the frontend env requires `pk_test_` |
| Abuse | Rate limits per IP hash, guest and user (join, claim, lookups including soft misses, create_restaurant 10/day, waitlist 5/h); waitlist honeypot |
| Browser | CSP `frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`, `nosniff`, strict referrer policy. No `{@html}`. Accent colours validated as `#rrggbb`. CSV export neutralises formulas |
| CORS | Edge Functions allow only the production origin, this team's preview domains and localhost dev ports (auth is bearer-only, so CORS is defence in depth) |
| Secrets | Edge Function secrets only. The service role is injected by the runtime. gitleaks runs in CI and in a pre-commit hook |

## RLS / authorisation test matrix (`supabase/tests/02_rls.sql`, run in CI)
| Actor | Verified (selection) |
|---|---|
| **anon** | cannot read restaurants, bills, payments, guests, waitlist or the tips view; cannot call staff, internal or service RPCs; cannot write tables; waitlist insert needs consent, and a filled honeypot drops the row silently |
| **guest (via RPC)** | token bound to its table; cannot claim a unit of another bill; sees only its own session; no emails or token data in guest views; no access without a token |
| **staff of A vs B** | sees only A; cannot read B bills, payments or guests; cannot edit B bills, void B items, refund B, open B bills or see B's floor |
| **staff (own restaurant)** | cannot see reports, change settings, add tables or members, read refunds or the audit log, write tables directly, read Stripe events, call service RPCs, or refund |
| **owner** | reads refunds, audit and reports for their restaurant only; owner of A cannot read B's audit or report on B; an owner is not a platform admin |
| **platform admin** | reads the waitlist; nobody else sees waitlist rows |
| **service (Edge Functions)** | PI attach checks the account; failed events retry, processed ones don't; a failed refund stays failed; refund events are checked against the account |

Ledger and concurrency invariants: `supabase/tests/01_ledger.sql`, `supabase/tests/concurrency.sh`.
Engine invariants: `frontend/src/lib/core/bill.property.test.ts` (2,500 random operation sequences).

## Verification log
- Supabase security advisor: one warning, "leaked password protection disabled". It is not relevant,
  because login uses email codes and there are no passwords; it can be enabled anyway.
- Client bundle scan for `sk_`, `whsec_`, `sb_secret_` and service-role JWTs: no values (only library
  prefix strings).
- Audit history per phase: `docs/AUDIT_LOG.md`.

## Known limits / open items
- Test mode only. A live-key deployment needs its own review (secrets, webhook endpoints, monitoring,
  alerting).
- No retention job yet for guest names, the waitlist or rate-limit rows (COMPLIANCE.md).
- Dashboard sessions use Supabase's default storage (localStorage). XSS hardening relies on no
  `{@html}` and Svelte escaping. A full CSP (script-src) is a follow-up.
- Test users and probe functions on the hosted project must be cleaned up by the owner
  (HANDOFF_SUMMARY.md).
