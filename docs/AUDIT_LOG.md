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
