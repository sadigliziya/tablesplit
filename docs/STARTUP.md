# Tablesplit — company brief (draft, 2026-10-23)

## Problem
At the end of a meal, a table waits for the bill, waits for the card terminal, then splits the bill line
by line while one server stands next to them. On busy evenings this ties up staff and keeps tables
occupied. Groups often end with one person paying and chasing the others afterwards.

*Hypothesis to test:* owners of small independent restaurants feel this as a real cost (staff time,
table turnover, tips), not just as a guest annoyance.

## Solution
A permanent QR code on every table. Guests see the live bill on their own phone, tap what they had (or
split evenly, by amount, or pay the rest), add a tip and pay with card or wallet. The tax and tip are
split fairly to the cent. The restaurant sees each table close live on a dashboard. There is no app
and no guest account. The restaurant is the merchant on its own Stripe account; Tablesplit never holds
the money and takes an application fee.

## The wedge
**Independent restaurants, cafés and bars in the Ruhr area (NRW) with 8–40 tables, a small or simple
POS, and no pay-at-table today. First focus: venues where groups of 4+ are common** (Italian,
Turkish/Levantine, burger and brunch places, beer halls).

Why this wedge:
- Groups are where splitting hurts. One table of six produces six payments, so the time saved per
  table is largest, and so is the "wow" in a demo.
- Large chains and venues on big POS suites are already covered by POS-integrated offers (see the
  competitors below). Small independents are not the first target of those offers, which is a
  hypothesis to verify in interviews.
- The founder can reach the Ruhr area in person: pilots need hands-on onboarding, QR stickers and
  feedback visits.
- **Standalone mode** works without any POS integration. The trade-off is double entry, and every
  payment must still be booked in the restaurant's TSE register (see COMPLIANCE.md). This is the main
  risk of the wedge.

## Competitors
Based on the owner's research notes, checked by web search on 2026-10-23. "Verified" means a secondary
source agreed; nothing here comes from the companies' filings.

| Company | What it is (as published) | Notes | Status of the facts |
|---|---|---|---|
| **Sunday** (France) | QR pay-at-table, bill splitting, tips | $21M Series B in Nov 2025 led by DST Global; earlier $100M Series A (2021). Says 3,000+ restaurants. | Verified: Pulse2, Sifted; CB Insights per owner note |
| **Qlub** (Middle East, global) | QR pay-at-table, no app | $17M seed (2022, Cherry Ventures and Point Nine); later $25M (2023) and $30M rounds | Seed amount verified via The Paypers, but **not** found on TechCrunch as the owner note says |
| **DIDIT** (Berlin) | QR pay and split, white label (brand of DiscoEat) | Founded April 2018 in Berlin. One source reports insolvency and a planned acquisition by luca in 2023. | Founding verified (Dealroom); insolvency/acquisition **unverified** (single source) |
| **So'Use** (Leipzig, Saxony) | QR order & pay, linked to the restaurant's register | Founded 2018; about $0.8M raised (data portal) | Verified only via CB Insights |
| **SumUp Table Pay** (formerly Magic Pay) | QR pay at table inside SumUp's POS ecosystem | SumUp's page advertises a 1.25% transaction fee with no monthly cost, after 3 free months | From SumUp's own page; terms may change |
| **Tabzy** (Germany) | Small project: QR bill splitting for German restaurants | A Product Hunt listing claims a full POS with TSE; a founder profile says it is still in development | **Unverified**; status unclear |

**Differentiation hypotheses** (to test, not claims):
1. Item-level splitting with fair tax and tip allocation to the cent, including shared dishes, is
   noticeably smoother for groups than "split evenly or enter an amount".
2. A no-POS standalone start (a printed QR sheet and the dashboard) lowers the barrier for small
   independents who don't want to change their register. It only works if the "book it in your POS"
   step stays simple.
3. A German/English/Turkish guest UI fits the Ruhr area's guest and owner mix.
4. Local, in-person onboarding beats remote sales for the first pilots.

We do not claim to be better than any of these products.

## Pricing hypotheses (to test in pilots, not decided)
Stripe's processing fees go to the restaurant's own Stripe account and come on top of anything below.
Check current Stripe pricing with Stripe.
- **H1 – percentage:** a platform fee of 0.5–1.0% per app payment (the default in the code is 1.0%,
  stored per restaurant and set by the operator; there is no owner-facing setting). It sits close to the all-in fee of POS-bundled offers, so it may be
  too high once Stripe fees are added.
- **H2 – flat:** €29–49 per location per month with no platform percentage.
- **H3 – pilot:** free for the first 3 months for the first 5 pilots, in exchange for interviews, data
  and a testimonial if they're happy.

Questions for the pilots: Which model do owners prefer? What do they pay today for card acceptance?
Does a percentage feel fair when tips flow through the app too? (The fee is computed on the bill
amount only, never on tips.)

## Go-to-market: Ruhr area, the first 5 pilots
1. **Weeks 1–2: 20 interviews** (PILOT_KIT.md script) in Essen, Bochum, Dortmund and Duisburg: walk-ins
   in quiet hours, plus warm introductions through friends and local business groups. Goal: 5 owners
   who say yes to a 4-week pilot.
2. **Week 3: onboarding** (checklist in PILOT_KIT.md): restaurant, tables, QR stickers, Stripe Connect
   onboarding, staff briefing (15 min), and a "book it in the POS" routine agreed with the owner.
3. **Weeks 3–6: pilot**, with weekly visits and the feedback form. Start with 2–3 tables per venue, then
   all tables.
4. **Week 7: review.** Keep, change or drop the wedge. Decide on pricing (H1–H3), and decide whether a
   POS integration is the next build.

Gate: no live money until the compliance gates in COMPLIANCE.md are cleared. Until then, pilots run
interviews, the demo and test-mode walk-throughs.

## Metrics
| Metric | Definition | Source |
|---|---|---|
| Table-close time | from first app payment attempt (or "bill requested") to bill closed | `bills.opened_at` / `bills.closed_at`, payment timestamps |
| Adoption per table | share of tables where at least one guest scanned and joined | guest sessions per bill |
| App share of bills | bills settled ≥ 50% by app payments / all bills | payments by method |
| Failed-payment rate | failed or canceled card payments / card payment attempts | payments.status |
| Restaurant NPS | "How likely would you recommend Tablesplit to another owner?" (0–10), monthly | feedback form |
| Guest friction (qualitative) | where guests hesitate or ask staff | observation during visits |

No targets are set before the pilot baseline exists.

## Key risks
- **Fiscal compliance (KassenSichV/TSE):** standalone mode depends on staff booking every app payment in
  the POS. If that is too much friction, the wedge needs a POS integration first. This is the biggest risk.
- **Bundled competition:** POS vendors with their own pay-at-table (for example SumUp) can bundle it at
  low marginal cost.
- **Guest behaviour:** groups may still prefer one person paying. Adoption per table may be low.
- **Payments:** chargebacks, Stripe Connect onboarding friction for owners, and dependence on Stripe.
- **Legal:** payment regulation and GDPR roles not yet confirmed (COMPLIANCE.md). There is also prior
  art on POS-integrated bill splitting in the US (US10282713B2); a freedom-to-operate check is needed
  before any US expansion.
- **Founder bandwidth:** in-person onboarding doesn't scale. That is acceptable for 5 pilots but needs a
  plan beyond them.

Sources (checked 2026-10-23): [Pulse2 on Sunday](https://pulse2.com/sunday-raises-21-million-series-b/),
[Sifted on Sunday](https://sifted.eu/articles/restaurant-fintech-sunday-21m-fundraise),
[The Paypers on Qlub](https://thepaypers.com/mobile-payments/qlub-raises-usd-17-mln-seed-round--1254314),
[e27 on Qlub](https://e27.co/qr-payment-solution-for-restaurant-consumers-qlub-secures-us25m-funding-20230323/),
[Dealroom on DIDIT/DiscoEat](https://app.dealroom.co/companies/discovery_app),
[CB Insights on So'Use](https://www.cbinsights.com/company/souse),
[SumUp Table Pay](https://sumup.com/en-gb/orderandpay),
[Product Hunt: Tabzy](https://www.producthunt.com/p/tabzy).
