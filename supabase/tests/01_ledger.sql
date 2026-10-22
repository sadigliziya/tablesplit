-- End-to-end ledger behaviour through the real RPCs: onboarding, guest join/claim, shared items,
-- item and amount payments, webhook settlement (incl. replay, failure, late success), refunds,
-- edits during payment, close/reopen, and per-rate VAT reconciliation.

-- Owner A onboards a restaurant with three tables.
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a1');
select create_restaurant('Resto A', 'Street 1') as rid \gset
select count(*) as n from create_tables(:'rid', 'Table', 1, 3) \gset
select test.eq(:n::int, 3, 'three tables');
select add_member(:'rid', 'staff-a@example.test', 'staff');
reset role;
select id as tid, code from public.tables where restaurant_id = :'rid' and label = 'Table 1' \gset
select test.ok(char_length(:'code') = 16, 'table code is 16 url-safe chars (96 bits)');

-- Staff opens a bill and adds items: pizza 15.00, 3x beer 4.50 (19 %), water 3.00 (7 %).
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a2');
select open_bill(:'tid') as bid \gset
select add_bill_item(:'bid', 'Pizza', 1500, 1, 1900) as pizza \gset
select add_bill_item(:'bid', 'Beer', 450, 3, 1900) as beer \gset
select add_bill_item(:'bid', 'Water', 300, 1, 700) as water \gset
reset role;

-- Stripe account is connected and enabled (normally via connect-onboarding + webhook).
set role service_role;
select test.act('service_role');
select svc_set_stripe_account(:'rid', 'acct_A');
select svc_update_account_status('acct_A', true, true);
reset role;

-- Guests join anonymously.
set role anon;
select test.act('anon');
select (j ->> 'guestToken') as anna from join_table(:'code', 'Anna') j \gset
select (j ->> 'guestToken') as ben from join_table(:'code', 'Ben') j \gset
select (j ->> 'guestToken') as cem from join_table(:'code', '') j \gset
select test.ok((get_table_bill(:'code', :'cem') -> 'me' ->> 'name') like 'Bear %', 'generated emoji-style name');
select test.eq((get_table_bill(:'code') -> 'bill' ->> 'totalCents')::bigint, 3150::bigint, 'bill total');

-- Shared pizza between all three; Anna also takes a beer.
select claim_item(:'code', :'anna', :'pizza', 0, true);
select claim_item(:'code', :'ben', :'pizza', 0, true);
select claim_item(:'code', :'cem', :'pizza', 0, true);
select claim_item(:'code', :'anna', :'beer', 0, false);
select test.raises(format('select claim_item(%L, %L, %L, 0, false)', :'code', :'ben', :'beer'), 'unit_taken', 'exclusive unit');
select test.raises(format('select claim_item(%L, %L, %L, 0, false)', :'code', :'ben', :'pizza'), 'already_claimed', 'double claim');
select test.raises(format('select claim_item(%L, %L, %L, 7, false)', :'code', :'ben', :'beer'), 'unit_out_of_range', 'unit range');
select test.raises(format('select claim_item(%L, %L, %L, 0, false)', :'code', 'forged-token', :'water'), 'invalid_session', 'forged token');
select test.raises(format('select claim_item(%L, %L, %L, 0, false)', 'nonexistentcode', :'anna', :'water'), 'table_not_found', 'bad code');
select test.eq((quote_payment(:'code', :'anna', '{"kind":"items"}') ->> 'subtotalCents')::bigint, 950::bigint, 'anna: 500 pizza share + 450 beer');
select test.eq((quote_payment(:'code', :'anna', '{"kind":"items"}', '{"kind":"percent","bps":1000}', true) ->> 'tipCents')::bigint, 150::bigint, 'tip 10% of 9.50 = 0.95, total 10.45 rounded up to 11.00');
-- Guests can't use service RPCs.
select test.raises(format('select svc_begin_payment(%L, %L, ''{"kind":"items"}'', ''{"kind":"none"}'', false)', :'code', :'anna'), 'permission denied', 'anon cannot begin payment');
reset role;

-- Anna pays her items (create-payment Edge Function path).
set role service_role;
select test.act('service_role');
select (j ->> 'paymentId') as p1, (j ->> 'amountCents') as p1_amount, (j ->> 'feeCents') as p1_fee
  from svc_begin_payment(:'code', :'anna', '{"kind":"items"}', '{"kind":"percent","bps":1000}', false) j \gset
select test.eq(:p1_amount::bigint, 950::bigint, 'server-computed amount');
select test.eq(:p1_fee::bigint, 10::bigint, 'application fee 1 % of 9.50, half-up');
-- double submit returns the same payment
select test.eq((svc_begin_payment(:'code', :'anna', '{"kind":"items"}', '{"kind":"none"}', false) ->> 'paymentId'), :'p1', 'double submit is idempotent');
select svc_attach_payment_intent(:'p1', 'pi_A1', 'acct_A');
reset role;

-- While Anna's payment is pending, her units are locked.
set role anon;
select test.act('anon');
select test.raises(format('select release_claim(%L, %L, %L, 0)', :'code', :'anna', :'beer'), 'claim_not_found', 'pending claim cannot be released');
reset role;
-- Staff edit during payment: voiding the pending beer is refused.
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a2');
select test.raises(format('select void_bill_item(%L)', :'beer'), 'item_has_payments', 'cannot void pending item');
reset role;

-- Webhook: success, then a replay and an out-of-order failure are no-ops.
set role service_role;
select test.act('service_role');
select test.ok(svc_record_event('evt_1', 'payment_intent.succeeded', 'acct_A'), 'first event recorded');
select test.ok(not svc_record_event('evt_1', 'payment_intent.succeeded', 'acct_A'), 'replayed event detected');
select test.eq(svc_settle_intent('pi_A1', 'succeeded', 'acct_A') ->> 'status', 'succeeded', 'settled');
select test.eq(svc_settle_intent('pi_A1', 'failed', 'acct_A') ->> 'status', 'succeeded', 'late failure ignored');
select test.eq(svc_settle_intent('pi_A1', 'succeeded', 'acct_OTHER') ->> 'result', 'account_mismatch', 'account must match');
reset role;
select test.eq((select status from public.bills where id = :'bid'), 'partially_paid', 'bill partially paid');

-- Ben pays his pizza share; his payment fails → units released; retry succeeds.
set role service_role;
select test.act('service_role');
select (j ->> 'paymentId') as p2 from svc_begin_payment(:'code', :'ben', '{"kind":"items"}', '{"kind":"none"}', false) j \gset
select svc_attach_payment_intent(:'p2', 'pi_B1', 'acct_A');
select svc_settle_intent('pi_B1', 'failed', 'acct_A');
reset role;
select test.eq((select count(*) from public.claims where released_at is null and guest_id = (select id from public.guests where display_name = 'Ben'))::int, 0, 'failed payment released Ben''s claim');
set role anon;
select test.act('anon');
select claim_item(:'code', :'ben', :'pizza', 0, true);
select test.eq((quote_payment(:'code', :'ben', '{"kind":"items"}') ->> 'subtotalCents')::bigint, 500::bigint, 'ben still owes his third');
reset role;

-- A late success on the failed intent is flagged for refund, not counted.
set role service_role;
select test.act('service_role');
select test.eq((svc_settle_intent('pi_B1', 'succeeded', 'acct_A') ->> 'lateSuccess')::boolean, true, 'late success flagged');
reset role;
select test.eq((select paid from app.bill_money(:'bid')), 950::bigint, 'late success not counted');

-- Cem pays an even split of the rest among 2; staff records cash for the remainder.
set role service_role;
select test.act('service_role');
select (j ->> 'paymentId') as p3, (j ->> 'amountCents') as p3_amount
  from svc_begin_payment(:'code', :'cem', '{"kind":"even","ways":2}', '{"kind":"none"}', false) j \gset
select test.eq(:p3_amount::bigint, 1100::bigint, 'even split of 2200 available');
select svc_attach_payment_intent(:'p3', 'pi_C1', 'acct_A');
select svc_settle_intent('pi_C1', 'succeeded', 'acct_A');
reset role;
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a2');
select test.raises(format('select close_bill(%L)', :'bid'), 'open_balance_remaining', 'cannot close with balance');
select test.raises(format('select record_external_payment(%L, 999999, ''cash'')', :'bid'), 'amount_exceeds_open', 'cash cannot over-collect');
select record_external_payment(:'bid', 1100, 'cash');
reset role;
select test.eq((select status from public.bills where id = :'bid'), 'paid', 'bill paid');
select test.eq((select total - paid from app.bill_money(:'bid')), 0::bigint, 'open balance zero');

-- Per-rate VAT reconciles exactly with the bill.
select test.eq(
  (select sum((l ->> 'grossCents')::bigint) from public.payments p, jsonb_array_elements(p.vat) l
    where p.bill_id = :'bid' and p.status = 'succeeded' and (l ->> 'rateBps')::int = 700),
  300::numeric, '7 % gross across payments = water');
select test.eq(
  (select sum((l ->> 'grossCents')::bigint) from public.payments p, jsonb_array_elements(p.vat) l
    where p.bill_id = :'bid' and p.status = 'succeeded' and (l ->> 'rateBps')::int = 1900),
  2850::numeric, '19 % gross across payments = pizza + beers');

-- Close; a refund (card, owner only) comps money: total and paid drop together.
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a1');
select close_bill(:'bid');
select (request_refund(:'p1', 450, 0, 'beer was flat') ->> 'refundId') as rf1 \gset
select test.raises(format('select request_refund(%L, 600, 0)', :'p1'), 'refund_exceeds_payment', 'pending refunds count');
reset role;
set role service_role;
select test.act('service_role');
select svc_complete_refund(:'rf1', 're_1', 'succeeded');
select svc_complete_refund(:'rf1', 're_1', 'succeeded'); -- idempotent
reset role;
select test.eq((select refunded_cents from public.payments where id = :'p1'), 450::bigint, 'refund applied once');
select test.eq((select total - paid from app.bill_money(:'bid')), 0::bigint, 'open balance unchanged by refund');
select test.eq((select status from public.bills where id = :'bid'), 'closed', 'closed bill stays closed');
-- Refund made in the restaurant's own Stripe dashboard is reconciled from charge.refunded.
set role service_role;
select test.act('service_role');
select test.eq(svc_reconcile_charge_refund('pi_A1', 'acct_A', 650) ->> 'result', 'reconciled', 'external refund reconciled');
select test.eq(svc_reconcile_charge_refund('pi_A1', 'acct_A', 650) ->> 'result', 'already_known', 'reconcile idempotent');
reset role;
select test.eq((select refunded_cents + refunded_tip_cents from public.payments where id = :'p1'), 650::bigint, 'external refund applied');

-- Money audit is append-only, even for the service role.
set role service_role;
select test.raises('update public.money_audit set amount_cents = 0', 'permission denied', 'service role cannot update audit');
reset role;
select test.raises('delete from public.money_audit', 'money_audit is append-only', 'owner cannot delete audit');
select test.ok((select count(*) from public.money_audit where bill_id = :'bid') >= 8, 'audit trail written');

-- A new bill on the same table; discount fixed per rate; edits that would over-collect are refused.
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a2');
select open_bill(:'tid') as bid2 \gset
select add_bill_item(:'bid2', 'Menu', 2000, 1, 1900) as menu \gset
select add_bill_item(:'bid2', 'Juice', 1000, 1, 700) as juice \gset
select set_bill_discount(:'bid2', 300);
select record_external_payment(:'bid2', 2600, 'terminal');
select test.raises(format('select void_bill_item(%L)', :'juice'), 'edit_would_overcollect', 'void would over-collect');
select test.raises(format('select set_bill_discount(%L, 1000)', :'bid2'), 'edit_would_overcollect', 'discount would over-collect');
select test.raises(format('select update_bill_item(%L, ''{"unitPriceCents": 100}'')', :'menu'), 'edit_would_overcollect', 'reprice would over-collect');
reset role;
select test.eq((select total from app.bill_money(:'bid2')), 2700::bigint, 'discounted total');

-- SQL math mirrors the client engine.
select test.eq(app.compute_tip(2345, '{"kind":"percent","bps":1000}', false), 235::bigint, 'tip half-up like the client');
select test.eq(app.allocate(100, '{1,1,1}'), '{34,33,33}'::bigint[], 'allocation matches client');
select test.eq(app.allocate(7, '{2,1}'), '{5,2}'::bigint[], 'weighted allocation matches client');
select test.eq(app.mul_div_round(1255, 1000, 10000), 126::bigint, 'half-up');

-- Released claims are kept and reactivated on re-claim (no deletes anywhere): Ben has one row.
select test.eq((select count(*) from public.claims where guest_id = (select id from public.guests where display_name = 'Ben'))::int,
               1, 'released claim reactivated, not duplicated');
