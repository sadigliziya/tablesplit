# Tablesplit – Handoff Summary (Run 1, 2026-10-22) — in progress

**Current phase:** 2 (core engine) complete. Next: Phase 3 (Supabase schema, RLS, RPCs, tests).

## Status per phase
| Phase | Status | Notes |
|---|---|---|
| 1 Scaffold | done | SvelteKit 3 skeleton, CI, gitleaks hook, ADR-001..006 |
| 2 Core engine | done | money, VAT, tip, state machines, ledger; 22 tests incl. 2.5k random op-sequences |

## Deployment facts (so far)
- Vercel project renamed `splitwise` → `tablesplit` (same id), framework SvelteKit, root `frontend`,
  Vercel Authentication now limited to previews (production public).
- Supabase project `tablesplit` created (eu-central-1, free plan). The pre-existing project was not touched.
