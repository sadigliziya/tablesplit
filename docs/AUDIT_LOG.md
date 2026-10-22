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
