# Tablesplit – Handoff Summary (Run 1, 2026-10-22) — in progress

**Current phase:** 1 (Scaffold) complete. Next: Phase 2 (core split engine + property tests).

## Status per phase
| Phase | Status | Notes |
|---|---|---|
| 1 Scaffold | done | SvelteKit 3 skeleton, CI, gitleaks hook, ADR-001..006 |

## Deployment facts (so far)
- Vercel project renamed `splitwise` → `tablesplit` (same id), framework SvelteKit, root `frontend`,
  Vercel Authentication now limited to previews (production public).
- Supabase project `tablesplit` created (eu-central-1, free plan). The pre-existing project was not touched.
