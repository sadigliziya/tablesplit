# Pilot kit

Everything needed to interview owners, onboard a pilot restaurant and collect feedback. Language with
owners: German (or Turkish/English if preferred). Never promise numbers we haven't measured.

## 1. Owner interview (20 questions, about 30 minutes)
Goal: learn how paying works today and whether it hurts, not pitch. Ask open questions, note exact
words, and show the demo only at the end.

**The venue**
1. How many tables and seats do you have, and how many covers on a busy evening?
2. What share of your tables are groups of 4 or more? On which days?
3. Which cash register / POS do you use, since when, and what do you pay for it per month?
4. How do guests pay today (cash, card terminal, at the table or at the counter)? Roughly what share each?

**The pain**
5. Walk me through the last busy evening: what happens from "the bill, please" until the table is free?
6. How long does that usually take for a table of six? Who does what?
7. What goes wrong when a group splits the bill? Can you tell me about the last time?
8. How often do guests wait for the bill or the terminal? Does it cost you table turns?
9. How are tips paid today (cash or card), and how are they shared among staff?
10. What do you pay today for card acceptance (percentage and fixed fees, terminal rent)?

**Attempts and alternatives**
11. Have you tried or been offered any pay-at-table or QR solution? What happened?
12. What would stop you from putting a QR code on your tables?
13. How do you book card payments in your register today? Who does it, and when?
14. How does your Steuerberater handle your daily closing (Kassenabschluss)? Any pain there?

**Value and buying**
15. If guests paid at the table on their phones, what would change for you and your staff?
16. What worries you about it (guests, staff, tips, technology, money arriving)?
17. Who decides on a tool like this, and who else would need to agree?
18. How would you prefer to pay for it: a percentage per payment, a flat monthly fee, or something else?
19. Would you try it on 2–3 tables for 4 weeks if we set everything up? What would make that a success?
20. Who else (owner friends, suppliers, associations) should we talk to?

*After the interview:* show the live demo on two phones (`/demo` and "Simulate friends"), and write
down the first reaction verbatim.

## 2. Onboarding checklist (per pilot venue)
**Before the visit**
- [ ] Compliance gates in COMPLIANCE.md cleared for live money (until then: test mode only).
- [ ] Owner has an email address for the dashboard login and the Stripe account.
- [ ] Table list collected (names exactly as the staff use them).
- [ ] Menu with prices and VAT rates confirmed by the owner (the restaurant sets its rates).

**At the visit (about 60 minutes)**
- [ ] Owner signs in at `/dashboard` with the email code and creates the restaurant (name, address,
      accent colour, tip presets, VAT rates).
- [ ] Tables created in one batch (e.g. "Tisch 1–20"); QR sheet PDF printed and checked by scanning
      every code.
- [ ] Stripe connected via Setup → Payments (the owner completes Stripe's onboarding themselves) and
      the status shows "enabled".
- [ ] Staff briefing (15 min): open a bill, add items, record cash or terminal payments, close or
      reopen, what guests see.
- [ ] **"Book it in the register" routine agreed:** who books app payments in the POS, and when (each
      payment, or a daily total from the Reports CSV).
- [ ] Test run on one table with a staff phone (test mode), then a refund from the dashboard.
- [ ] Stickers placed on 2–3 pilot tables; staff know which ones.

**After the visit**
- [ ] Day 1 check-in call; week 1 visit; weekly feedback form.
- [ ] Export the Reports CSV weekly and compare it with the POS daily closing together with the owner.

## 3. Table sticker brief
- **Size and material:** about 8×8 cm, wipe-clean matte vinyl or an acrylic stand; matte, not glossy
  (glare makes scanning harder in dim light).
- **Content (top to bottom):** restaurant name (small), table name (large, e.g. "Tisch 7"), QR code
  (at least 3×3 cm with a quiet zone), "Scannen & bezahlen · Scan to pay", short URL as text fallback.
- **Code:** permanent per table. It never encodes amounts or secrets, so a sticker never needs reprinting
  when bills change. Error correction level M or higher.
- **Brand:** the restaurant's accent colour may frame the sticker; Tablesplit appears only in the small URL.
- **Placement:** visible from every seat, not under glasses or menus, and away from candles and heat.
- **Accessibility:** high contrast (dark on light), no text over images, minimum 10 pt for the URL.
- **Source:** generate from the dashboard QR PDF (A4, 4 per page), or send the PDF to a print shop.

## 4. Feedback form (weekly, owner or shift lead, 5 minutes)
1. How many tables used Tablesplit this week? (number)
2. On a typical busy evening, did paying feel faster, the same, or slower? (faster / same / slower / don't know)
3. What went wrong this week, if anything? (free text)
4. Did any guest complain or ask for help? What about? (free text)
5. Did booking app payments in your register work? (yes, easily / yes, but annoying / no) and why
6. Did tips through the app change anything for staff? (free text, no numbers needed)
7. Was any payout, refund or amount unclear? (yes/no + details)
8. How likely are you to recommend Tablesplit to another owner? (0–10)
9. What one thing should we change first? (free text)
10. May we contact you about your answers? (yes/no)

Store the answers outside the product, for example in a spreadsheet the founder owns. Delete them when
the pilot ends unless the owner agrees to keep them.
