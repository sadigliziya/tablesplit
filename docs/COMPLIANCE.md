# Compliance and risk notes

**This is not legal or tax advice.** It lists what the product does today, and the open questions for a
lawyer (Rechtsanwalt), a tax advisor (Steuerberater) and Stripe. Live money is **not** enabled: the MVP
runs in Stripe test mode only, and the Edge Functions refuse any key that isn't `sk_test_`.

## Gates before any live pilot
1. **Payment model confirmed with Stripe** (Connect direct charges, the restaurant as merchant of record,
   `application_fee_amount`) for German restaurants, including who carries refunds, disputes and fees.
2. **Fiscal workflow agreed with the pilot's Steuerberater:** how app payments are booked in the
   TSE-secured register (each payment, or a daily total from the Reports CSV), and who does it.
3. **GDPR documents in place:** the final privacy notice, a DPA (Auftragsverarbeitungsvertrag) between
   Tablesplit and each restaurant, sub-processor DPAs (Supabase, Vercel, Stripe), records of processing,
   and the retention periods implemented.
4. **Legal pages finalised by a lawyer** (Impressum, Datenschutz, AGB are placeholders today).
5. **Live keys only after 1–4**, with a separate review of the deployment (secrets, webhooks, monitoring).

## Payment regulation
- **What the product does:** Stripe Connect **direct charges** on the restaurant's own Stripe account.
  The restaurant is the merchant, and Stripe pays out to the restaurant. Tablesplit receives only an
  `application_fee_amount`, which is computed on the bill share, never on the tip. The platform never
  holds guest funds. Connected accounts use Stripe-collected fees and Stripe-owned losses (Accounts v2,
  ADR-008).
- **Open questions (lawyer, Stripe):** Does this setup avoid a licence requirement under the ZAG for
  Tablesplit? Who is responsible to the guest for refunds and complaints? What information must the
  guest see before paying (merchant name, total, refund policy)?
- **Platform-only test mode:** the platform's own account processes demo payments, test mode only.
  It must never run with live keys. The code refuses non-test keys.

## German fiscal rules (KassenSichV, TSE, GoBD)
- A payment made in the app **does not replace a TSE-secured receipt.** The restaurant's POS must still
  record every payment.
- **What the product does:** the dashboard shows each payment with method, amounts and VAT split; Reports
  export a CSV per day (German number format option); the landing page and onboarding tell owners to
  book app payments in their register. A POS adapter (ARCHITECTURE.md) would report payments to the
  POS automatically.
- **Gaps:** there is no in-app "booked in POS" confirmation per payment, and no automatic daily summary.
  Both are recommended before a live pilot.
- **Open questions (Steuerberater):** Is a daily total booking enough, or must each app payment appear
  as a separate transaction? How are the receipts sent by Stripe (`receipt_email`) treated against the
  Belegausgabepflicht? How should the platform fee be booked?

## Tips
- Tips are a separate line, computed on the guest's own share, and reported separately (per day, in
  the CSV). Tip money flows to the restaurant with the payment.
- **Open questions (Steuerberater):** taxation and distribution of card tips to staff are the
  restaurant's responsibility. Which reports do owners need for that?

## GDPR
- **Data minimisation:** guests have no accounts. A guest gives only a free-form display name; a receipt
  email is optional and is passed only to Stripe for that receipt. Card data never reaches Tablesplit
  (it goes to Stripe Elements). Rate limiting stores a SHA-256 hash of the IP, not the IP. Guest
  tokens are stored only as hashes.
- **Processors:** Supabase (database, auth, functions; region eu-central-1 Frankfurt), Vercel (web
  hosting; US company), Stripe (payments; each restaurant has its own Stripe relationship).
- **Retention:** demo data is cleaned up automatically (expired demo sessions are deactivated).
  **Gap:** there is no retention job yet for guest names on old bills, waitlist entries or rate-limit
  rows. A retention period must be decided (with the Steuerberater, because of record-keeping duties)
  and implemented as a scheduled job.
- **Browser storage:** language preference, dashboard session, and a guest token per table; no analytics
  or ad cookies. Open question: is a notice enough under § 25 TDDDG for these strictly necessary items?
- **DPA checklist:** DPA with Supabase ☐, Vercel ☐, Stripe (as needed) ☐; DPA template for restaurants
  ☐; records of processing ☐; data-subject request process ☐; breach process ☐.
- **Open questions (lawyer):** Is Tablesplit a processor for the restaurants' guest data, or a joint
  controller? What transfer mechanism covers Vercel (US)?

## VAT
- VAT rates are configured per restaurant and per item, never hardcoded (hospitality rates in Germany
  have changed before). The engine splits VAT per rate to the cent (ADR-007).
- **Open question (Steuerberater):** which receipt fields must show the VAT split per guest payment?

## Prior art / IP
- A US patent on POS-integrated bill splitting by table ID exists (**US10282713B2**). This is not
  legal advice. Do a freedom-to-operate check before any US expansion, and review EU equivalents
  before scaling.
- No code was copied from other bill-splitting or payment apps (THIRD_PARTY.md).

## Accessibility
- The target is WCAG 2.1 AA. Lighthouse accessibility scores 100 on the main pages (DESIGN.md).
  Open question: do any accessibility duties (BFSG, from June 2025) apply to the restaurant's or
  Tablesplit's consumer-facing service? Ask the lawyer.
