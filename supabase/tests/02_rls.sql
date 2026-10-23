-- RLS and tenant-isolation matrix: anon, guest (RPC only), staff of tenant A vs tenant B, owner.
-- Runs after 01_ledger.sql (Resto A exists with bills and payments).

select id as rid_a from public.restaurants where name = 'Resto A' \gset
-- Owner B creates a second tenant with a bill.
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000b1');
select create_restaurant('Resto B') as rid_b \gset
select id as tid_b from create_tables(:'rid_b', 'T', 1, 1) \gset
select open_bill(:'tid_b') as bid_b \gset
select add_bill_item(:'bid_b', 'Steak', 3000, 1, 1900) as item_b \gset
select record_external_payment(:'bid_b', 1000, 'cash') as pay_b \gset
reset role;

-- ---------------------------------------------------------------- anon
set role anon;
select test.act('anon');
select test.raises('select * from public.restaurants', 'permission denied', 'anon: restaurants');
select test.raises('select * from public.bills', 'permission denied', 'anon: bills');
select test.raises('select * from public.payments', 'permission denied', 'anon: payments');
select test.raises('select * from public.guests', 'permission denied', 'anon: guests');
select test.raises('select * from public.waitlist', 'permission denied', 'anon: waitlist read');
select test.raises('select * from public.tips', 'permission denied', 'anon: tips view');
select test.raises(format('select dashboard_floor(%L)', :'rid_a'), 'permission denied', 'anon: staff RPC');
select test.raises('select app.allocate(1, ''{1}'')', 'permission denied', 'anon: internal functions');
select test.raises(format('select svc_settle_intent(%L, %L, %L)', 'pi_A1', 'failed', 'acct_A'), 'permission denied', 'anon: service RPC');
select test.raises('update public.bills set status = ''closed''', 'permission denied', 'anon: direct write');
-- waitlist: insert-only, honeypot drops silently, consent required
insert into public.waitlist (restaurant_name, city, pos_system, email, consent, locale)
  values ('Café X', 'Bochum', 'SumUp', 'Owner@Example.test', true, 'de');
insert into public.waitlist (restaurant_name, city, email, consent, website)
  values ('Bot', 'Spam', 'bot@example.test', true, 'http://spam.example');
select test.raises('insert into public.waitlist (restaurant_name, city, email, consent) values (''A'', ''B'', ''a@b.cd'', false)',
  'new row violates', 'waitlist: consent required');
reset role;
select test.eq((select count(*) from public.waitlist)::int, 1, 'honeypot row dropped');
select test.eq((select email from public.waitlist), 'owner@example.test', 'email normalised');
-- rate limit: 5 per hour per client
set role anon;
select test.act('anon');
insert into public.waitlist (restaurant_name, city, email, consent) select 'R' || g, 'C', 'r' || g || '@example.test', true from generate_series(1, 4) g;
select test.raises('insert into public.waitlist (restaurant_name, city, email, consent) values (''R6'', ''C'', ''r6@example.test'', true)',
  'rate_limited', 'waitlist rate limit');
reset role;

-- ---------------------------------------------------------------- guest: only through RPCs, only own table
select code as code_a from public.tables where restaurant_id = :'rid_a' and label = 'Table 2' \gset
select code as code_b from public.tables where restaurant_id = :'rid_b' \gset
select id as bid_a from public.bills where restaurant_id = :'rid_a' and status not in ('closed', 'voided') limit 1 \gset
select id as item_a from public.bill_items where restaurant_id = :'rid_a' limit 1 \gset
set role anon;
select test.act('anon');
select (j ->> 'guestToken') as gb from join_table(:'code_b', 'Guest B') j \gset
-- a guest token for table B is useless on table A, and items of another bill can't be claimed
select test.raises(format('select claim_item(%L, %L, %L, 0, false)', :'code_a', :'gb', :'item_b'), 'invalid_session', 'token bound to table');
select test.raises(format('select claim_item(%L, %L, %L, 0, false)', :'code_b', :'gb', :'item_a'), 'item_not_found', 'cross-bill item');
select test.ok(get_table_bill(:'code_b', :'gb') -> 'me' is not null, 'guest sees own session');
select test.ok(get_table_bill(:'code_b') -> 'me' = 'null'::jsonb, 'no session without token');
-- responses carry display names only: no emails, user ids or token hashes
select test.ok(position('example.test' in get_table_bill(:'code_b', :'gb')::text) = 0, 'no emails in guest view');
select test.ok(position('token' in (get_table_bill(:'code_b', :'gb') -> 'bill')::text) = 0, 'no token data in guest view');
reset role;
-- tokens are stored hashed only
select test.ok((select bool_and(octet_length(token_hash) = 32) from public.guests), 'token stored as sha256');

-- ---------------------------------------------------------------- staff of A vs tenant B
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a2');
select test.eq((select count(*) from public.restaurants)::int, 1, 'staff A sees only A');
select test.eq((select count(*) from public.bills where restaurant_id = :'rid_b')::int, 0, 'staff A cannot read B bills');
select test.eq((select count(*) from public.payments where restaurant_id = :'rid_b')::int, 0, 'staff A cannot read B payments');
select test.eq((select count(*) from public.guests where restaurant_id = :'rid_b')::int, 0, 'staff A cannot read B guests');
select test.raises(format('select add_bill_item(%L, ''x'', 100)', :'bid_b'), 'forbidden', 'staff A cannot edit B bill');
select test.raises(format('select void_bill_item(%L)', :'item_b'), 'forbidden', 'staff A cannot void B item');
select test.raises(format('select request_refund(%L, 100)', :'pay_b'), 'forbidden', 'staff A cannot refund B');
select test.raises(format('select dashboard_floor(%L)', :'rid_b'), 'forbidden', 'staff A cannot see B floor');
select test.raises(format('select open_bill(%L)', :'tid_b'), 'forbidden', 'staff A cannot open B bill');
-- staff role limits inside own tenant
select test.ok(jsonb_array_length(dashboard_floor(:'rid_a')) = 3, 'staff A sees A floor');
select test.raises(format('select * from report_payments(%L, current_date - 1, current_date)', :'rid_a'), 'forbidden', 'staff cannot see reports');
select test.raises(format('select update_restaurant(%L, ''{"name":"X"}'')', :'rid_a'), 'forbidden', 'staff cannot change settings');
select test.raises(format('select create_tables(%L, ''T'', 10, 11)', :'rid_a'), 'forbidden', 'staff cannot add tables');
select test.raises(format('select add_member(%L, ''owner-b@example.test'', ''owner'')', :'rid_a'), 'forbidden', 'staff cannot add members');
select test.eq((select count(*) from public.refunds)::int, 0, 'staff cannot read refunds');
select test.eq((select count(*) from public.money_audit)::int, 0, 'staff cannot read audit');
-- no direct writes, even to own rows
select test.raises('update public.bills set discount_cents = 0', 'permission denied', 'staff: direct update');
select test.raises('insert into public.payments (bill_id, restaurant_id, kind, amount_cents) select id, restaurant_id, ''amount'', 1 from public.bills limit 1', 'permission denied', 'staff: direct insert');
select test.raises('delete from public.bill_items', 'permission denied', 'staff: direct delete');
select test.raises('select * from public.payment_events', 'permission denied', 'staff: stripe events');
select test.raises(format('select svc_set_payment_mode(%L, ''demo'')', :'rid_a'), 'permission denied', 'staff: service RPC');
reset role;

-- ---------------------------------------------------------------- owner
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a1');
select test.ok((select count(*) from public.refunds) > 0, 'owner reads refunds');
select test.ok((select count(*) from public.money_audit) > 0, 'owner reads audit');
select test.ok((select count(*) from report_payments(:'rid_a', current_date - 1, current_date + 1)) >= 4, 'owner reports');
select test.ok((select count(*) from public.tips) >= 1, 'owner reads tips view');
select test.eq((select count(*) from public.money_audit where restaurant_id = :'rid_b')::int, 0, 'owner A cannot read B audit');
select test.raises(format('select * from report_payments(%L, current_date - 1, current_date)', :'rid_b'), 'forbidden', 'owner A cannot report on B');
select test.eq((select count(*) from public.waitlist)::int, 0, 'owner of a restaurant is not platform admin');
reset role;
-- platform admin can read the waitlist
insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000b1');
select test.eq((select count(*) from public.waitlist)::int, 5, 'platform admin reads waitlist');
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a1');
select test.eq((select count(*) from public.waitlist)::int, 0, 'non-admin sees no waitlist rows');
reset role;

-- ---------------------------------------------------------------- demo isolation
set role anon;
select test.act('anon');
select (start_demo() ->> 'code') as demo_code \gset
select demo_simulate_step(:'demo_code');
select demo_simulate_step(:'demo_code');
select test.eq(jsonb_array_length(get_table_bill(:'demo_code') -> 'bill' -> 'guests'), 2, 'two simulated friends');
select test.raises(format('select demo_simulate_step(%L)', :'code_a'), 'not_demo', 'simulation only on demo tables');
reset role;
select test.ok((select is_demo and payment_mode = 'demo' from public.restaurants r join public.tables t on t.restaurant_id = r.id where t.code = :'demo_code'), 'demo tenant flagged');
-- expired demo sessions are cleaned up
update public.demo_sessions set expires_at = now() - interval '1 minute';
set role anon;
select test.act('anon');
select start_demo();
select test.eq(get_table_bill(:'demo_code') ->> 'error', 'table_not_found', 'expired demo deactivated');
reset role;

-- ---------------------------------------------------------------- audit regressions
-- unknown codes return an error object (and count towards the lookup limit)
set role anon;
select test.act('anon');
select test.eq(get_table_bill('no-such-code') ->> 'error', 'table_not_found', 'soft miss');
reset role;
select test.ok((select sum(count) from public.rate_limits where key like 'lookup:%') >= 1, 'lookup misses are counted');
-- staff can cancel a guest reservation that blocks the bill; staff cannot refund
select id as tid3 from public.tables where restaurant_id = :'rid_a' and label = 'Table 2' \gset
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a2');
select open_bill(:'tid3') as bid3 \gset
select add_bill_item(:'bid3', 'Soup', 800) as soup \gset
reset role;
set role anon;
select test.act('anon');
select (j ->> 'guestToken') as gx from join_table(:'code_a', 'Blocker') j \gset
reset role;
set role service_role;
select test.act('service_role');
select (svc_begin_payment(:'code_a', :'gx', '{"kind":"rest"}', '{"kind":"none"}', false) ->> 'paymentId') as px \gset
reset role;
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a2');
select test.raises(format('select record_external_payment(%L, 800, ''cash'')', :'bid3'), 'nothing_to_pay', 'reservation blocks cash');
select cancel_pending_payment(:'px');
select record_external_payment(:'bid3', 800, 'cash') as cashpay \gset
select test.raises(format('select request_refund(%L, 100)', :'cashpay'), 'forbidden', 'staff cannot refund');
reset role;
-- a PaymentIntent-backed payment is not lazily released before the grace period
set role anon;
select test.act('anon');
select (j ->> 'guestToken') as gy from join_table(:'code_b', 'Late') j \gset
reset role;
set role service_role;
select test.act('service_role');
select svc_set_payment_mode(:'rid_b', 'platform_only_test_mode');
select svc_set_payment_mode(:'rid_b', 'demo'); -- ignored: only connect / platform_only_test_mode
select (svc_begin_payment(:'code_b', :'gy', '{"kind":"rest"}', '{"kind":"none"}', false) ->> 'paymentId') as py \gset
select test.raises(format('select svc_attach_payment_intent(%L, ''pi_y'', ''acct_WRONG'')', :'py'), 'payment_not_found', 'attach checks account');
select svc_attach_payment_intent(:'py', 'pi_y', null);
reset role;
update public.payments set locked_until = now() - interval '1 minute' where id = :'py';
set role anon;
select test.act('anon');
select get_table_bill(:'code_b');
reset role;
select test.eq((select status from public.payments where id = :'py'), 'pending', 'PI-backed payment waits for the sweep');
select test.eq((select payment_mode from public.restaurants where id = :'rid_b'), 'platform_only_test_mode', 'mode set, demo refused');
set role service_role;
select test.act('service_role');
select test.eq((select count(*) from svc_expired_intents(10))::int, 1, 'sweep finds it');
select svc_expire_payment(:'py');
select test.ok(svc_record_event('evt_retry', 'x', null), 'first delivery');
select svc_event_result('evt_retry', 'error: boom');
select test.ok(svc_record_event('evt_retry', 'x', null), 'failed event can be retried');
select svc_event_result('evt_retry', 'ok');
select test.ok(not svc_record_event('evt_retry', 'x', null), 'processed event is not retried');
reset role;

-- a refund marked failed is never applied later (e.g. by a late refund.updated)
select id as p1x from public.payments where stripe_payment_intent_id = 'pi_A1' \gset
set role authenticated;
select test.act('authenticated', '00000000-0000-0000-0000-0000000000a1');
select (request_refund(:'p1x', 100, 0, 'x') ->> 'refundId') as rf_fail \gset
reset role;
set role service_role;
select test.act('service_role');
select svc_complete_refund(:'rf_fail', null, 'failed');
select test.eq(svc_complete_refund(:'rf_fail', 're_late', 'succeeded') ->> 'status', 'failed', 'failed refund stays failed');
select test.eq(svc_complete_refund_checked(:'rf_fail', 're_x', 'succeeded', 'acct_EVIL') ->> 'result', 'account_mismatch', 'refund event account checked');
reset role;
