-- Staff RPCs (authenticated; membership checked inside) and service RPCs (service_role only, used by
-- Edge Functions). Staff can operate bills; owners additionally manage settings, members, reports.

create or replace function app.require_member(p_restaurant uuid, p_owner boolean default false)
returns void language plpgsql stable set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_owner and not app.is_owner(p_restaurant) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if not app.is_member(p_restaurant) then raise exception 'forbidden' using errcode = 'P0001'; end if;
end $$;

create or replace function app.bill_restaurant(p_bill uuid)
returns uuid language sql stable set search_path = '' as $$
  select restaurant_id from public.bills where id = p_bill
$$;

create or replace function app.actor()
returns text language sql stable set search_path = '' as $$
  select 'user:' || coalesce((select auth.uid())::text, 'anonymous')
$$;

-- ---------------------------------------------------------------- onboarding & settings (owner)

create or replace function app.create_restaurant(p_name text, p_address text default null,
  p_accent_color text default '#0F766E', p_tip_presets_bps int[] default '{0,500,1000}',
  p_vat_rates_bps int[] default '{700,1900}', p_default_vat_bps int default 1900)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  rid uuid;
begin
  if uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  perform app.rate_limit('create_restaurant:' || uid::text, 10, 86400);
  insert into public.restaurants (name, address, accent_color, tip_presets_bps, vat_rates_bps, default_vat_bps,
                                  payment_mode)
  values (btrim(p_name), nullif(btrim(p_address), ''), p_accent_color, p_tip_presets_bps, p_vat_rates_bps,
          p_default_vat_bps, 'connect')
  returning id into rid;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (rid, uid, 'owner');
  return rid;
end $$;

create or replace function app.update_restaurant(p_restaurant uuid, p_patch jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_member(p_restaurant, true);
  update public.restaurants set
    name = coalesce(btrim(p_patch ->> 'name'), name),
    address = case when p_patch ? 'address' then nullif(btrim(p_patch ->> 'address'), '') else address end,
    logo_url = case when p_patch ? 'logoUrl' then nullif(btrim(p_patch ->> 'logoUrl'), '') else logo_url end,
    accent_color = coalesce(p_patch ->> 'accentColor', accent_color),
    tip_presets_bps = coalesce((select array_agg(x::int) from jsonb_array_elements_text(p_patch -> 'tipPresetsBps') x), tip_presets_bps),
    vat_rates_bps = coalesce((select array_agg(x::int) from jsonb_array_elements_text(p_patch -> 'vatRatesBps') x), vat_rates_bps),
    default_vat_bps = coalesce((p_patch ->> 'defaultVatBps')::int, default_vat_bps)
  where id = p_restaurant;
end $$;

-- Batch-create tables "<prefix> <from>".."<prefix> <to>" (max 100 per call).
create or replace function app.create_tables(p_restaurant uuid, p_prefix text, p_from int, p_to int)
returns setof public.tables language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_member(p_restaurant, true);
  if p_from is null or p_to is null or p_from < 0 or p_to < p_from or p_to - p_from >= 100 then
    raise exception 'invalid_range' using errcode = 'P0001';
  end if;
  return query
    insert into public.tables (restaurant_id, label)
    select p_restaurant, left(btrim(coalesce(p_prefix, '') || ' ' || n::text), 40)
    from generate_series(p_from, p_to) n
    on conflict (restaurant_id, label) do nothing
    returning *;
end $$;

create or replace function app.add_member(p_restaurant uuid, p_email text, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid;
begin
  perform app.require_member(p_restaurant, true);
  perform app.rate_limit('add_member:' || (select auth.uid())::text, 20, 86400);
  if p_role not in ('owner', 'staff') then raise exception 'invalid_role' using errcode = 'P0001'; end if;
  select id into uid from auth.users where lower(email) = lower(btrim(p_email));
  if uid is null then raise exception 'user_not_found' using errcode = 'P0001'; end if;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (p_restaurant, uid, p_role)
  on conflict (restaurant_id, user_id) do update set role = excluded.role;
end $$;

-- ---------------------------------------------------------------- bill management (staff)

create or replace function app.open_bill(p_table uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  t public.tables;
  bid uuid;
begin
  select * into t from public.tables where id = p_table;
  if not found then raise exception 'table_not_found' using errcode = 'P0001'; end if;
  perform app.require_member(t.restaurant_id);
  select id into bid from public.bills where table_id = p_table and status not in ('closed', 'voided');
  if bid is null then
    insert into public.bills (restaurant_id, table_id, created_by) values (t.restaurant_id, p_table, (select auth.uid()))
    returning id into bid;
  end if;
  return bid;
end $$;

create or replace function app.add_bill_item(p_bill uuid, p_name text, p_unit_price_cents bigint,
  p_qty int default 1, p_vat_rate_bps int default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  b public.bills;
  vat int;
  iid uuid;
begin
  perform app.require_member(app.bill_restaurant(p_bill));
  b := app.lock_bill(p_bill);
  perform app.assert_editable(b);
  select coalesce(p_vat_rate_bps, r.default_vat_bps) into vat from public.restaurants r where r.id = b.restaurant_id;
  perform app.validate_item(p_unit_price_cents, p_qty, vat);
  insert into public.bill_items (bill_id, restaurant_id, name, unit_price_cents, qty, vat_rate_bps, position)
  values (p_bill, b.restaurant_id, btrim(p_name), p_unit_price_cents, p_qty, vat,
          coalesce((select max(position) + 1 from public.bill_items where bill_id = p_bill), 0))
  returning id into iid;
  if b.status = 'paid' then update public.bills set status = 'partially_paid' where id = p_bill; end if;
  perform app.assert_not_overcollected(p_bill);
  perform app.touch_bill(p_bill);
  return iid;
end $$;

create or replace function app.update_bill_item(p_item uuid, p_patch jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  it public.bill_items;
  b public.bills;
begin
  select * into it from public.bill_items where id = p_item;
  if not found then raise exception 'item_not_found' using errcode = 'P0001'; end if;
  perform app.require_member(it.restaurant_id);
  b := app.lock_bill(it.bill_id);
  perform app.assert_editable(b);
  if it.voided then raise exception 'item_voided' using errcode = 'P0001'; end if;
  if exists (select 1 from public.claims where item_id = p_item and released_at is null) then
    raise exception 'item_has_payments' using errcode = 'P0001';
  end if;
  update public.bill_items set
    name = coalesce(btrim(p_patch ->> 'name'), name),
    unit_price_cents = coalesce((p_patch ->> 'unitPriceCents')::bigint, unit_price_cents),
    qty = coalesce((p_patch ->> 'qty')::int, qty),
    vat_rate_bps = coalesce((p_patch ->> 'vatRateBps')::int, vat_rate_bps)
  where id = p_item returning * into it;
  perform app.validate_item(it.unit_price_cents, it.qty, it.vat_rate_bps);
  perform app.assert_not_overcollected(it.bill_id);
  perform app.touch_bill(it.bill_id);
end $$;

create or replace function app.void_bill_item(p_item uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  it public.bill_items;
  b public.bills;
begin
  select * into it from public.bill_items where id = p_item;
  if not found then raise exception 'item_not_found' using errcode = 'P0001'; end if;
  perform app.require_member(it.restaurant_id);
  b := app.lock_bill(it.bill_id);
  perform app.assert_editable(b);
  if it.voided then return; end if;
  -- paid items are never voided silently: refund instead
  if exists (select 1 from public.claims where item_id = p_item and status in ('pending', 'paid')) then
    raise exception 'item_has_payments' using errcode = 'P0001';
  end if;
  perform app.release_claims(array(select id from public.claims where item_id = p_item and status = 'claimed'));
  update public.bill_items set voided = true where id = p_item;
  perform app.assert_not_overcollected(it.bill_id);
  perform app.audit(it.restaurant_id, it.bill_id, null, null, 'item_voided', it.unit_price_cents * it.qty, app.actor(),
                    jsonb_build_object('item', it.name));
  perform app.touch_bill(it.bill_id);
end $$;

create or replace function app.set_bill_discount(p_bill uuid, p_discount_cents bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.bills;
  m record;
  rates int[];
  gross bigint[];
  parts bigint[];
  by_rate jsonb := '[]';
begin
  perform app.require_member(app.bill_restaurant(p_bill));
  b := app.lock_bill(p_bill);
  perform app.assert_editable(b);
  select * into m from app.bill_money(p_bill);
  if p_discount_cents is null or p_discount_cents < 0 or p_discount_cents > m.gross then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(vat_rate_bps order by vat_rate_bps), '{}'), coalesce(array_agg(c order by vat_rate_bps), '{}')
    into rates, gross
    from (select vat_rate_bps, sum(unit_price_cents * qty)::bigint c from public.bill_items
          where bill_id = p_bill and not voided group by 1) x;
  if cardinality(rates) > 0 then
    parts := app.allocate(p_discount_cents, gross);
    for i in 1..cardinality(rates) loop
      by_rate := by_rate || jsonb_build_object('rateBps', rates[i], 'cents', parts[i]);
    end loop;
  end if;
  update public.bills set discount_cents = p_discount_cents, discount_by_rate = by_rate where id = p_bill;
  perform app.assert_not_overcollected(p_bill);
  perform app.audit(b.restaurant_id, p_bill, null, null, 'discount_set', p_discount_cents, app.actor());
  perform app.touch_bill(p_bill);
end $$;

create or replace function app.close_bill(p_bill uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.bills;
  m record;
begin
  perform app.require_member(app.bill_restaurant(p_bill));
  b := app.lock_bill(p_bill);
  if b.status = 'closed' then return; end if;
  if b.status = 'voided' then raise exception 'bill_not_editable' using errcode = 'P0001'; end if;
  perform app.expire_locks(p_bill);
  select * into m from app.bill_money(p_bill);
  if m.total - m.paid <> 0 or m.reserved <> 0 then raise exception 'open_balance_remaining' using errcode = 'P0001'; end if;
  update public.bills set status = 'closed', closed_at = now(), version = version + 1 where id = p_bill;
end $$;

create or replace function app.reopen_bill(p_bill uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.bills;
begin
  perform app.require_member(app.bill_restaurant(p_bill));
  b := app.lock_bill(p_bill);
  if b.status <> 'closed' then raise exception 'bill_not_editable' using errcode = 'P0001'; end if;
  if exists (select 1 from public.bills where table_id = b.table_id and status not in ('closed', 'voided')) then
    raise exception 'table_has_open_bill' using errcode = 'P0001';
  end if;
  update public.bills set status = 'reopened', closed_at = null, version = version + 1 where id = p_bill;
end $$;

-- Cash/terminal payment for an amount.
create or replace function app.record_external_payment(p_bill uuid, p_amount_cents bigint, p_method text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  p public.payments;
begin
  perform app.require_member(app.bill_restaurant(p_bill));
  if p_method not in ('cash', 'terminal') then raise exception 'invalid_method' using errcode = 'P0001'; end if;
  p := app.start_payment(p_bill, null, jsonb_build_object('kind', 'custom', 'cents', p_amount_cents),
                         '{"kind":"none"}', false, p_method, (select auth.uid()));
  p := app.settle_payment(p.id, 'succeeded', app.actor());
  return p.id;
end $$;

-- Cash/terminal payment for specific units: p_units = [{"itemId":..., "unit":0}, ...]
create or replace function app.record_external_item_payment(p_bill uuid, p_units jsonb, p_method text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  b public.bills;
  g public.guests;
  u jsonb;
  p public.payments;
begin
  perform app.require_member(app.bill_restaurant(p_bill));
  if p_method not in ('cash', 'terminal') then raise exception 'invalid_method' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_units) <> 'array' or jsonb_array_length(p_units) = 0 or jsonb_array_length(p_units) > 200 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  b := app.lock_bill(p_bill);
  insert into public.guests (bill_id, restaurant_id, display_name, token_hash, kind)
  values (p_bill, b.restaurant_id, 'Staff', app.hash_token(app.random_token(32)), 'staff') returning * into g;
  for u in select * from jsonb_array_elements(p_units) loop
    if exists (select 1 from public.claims where item_id = (u ->> 'itemId')::uuid and unit = (u ->> 'unit')::int
               and released_at is null) then
      raise exception 'unit_taken' using errcode = 'P0001';
    end if;
    perform app.claim(p_bill, g.id, (u ->> 'itemId')::uuid, (u ->> 'unit')::int, false);
  end loop;
  p := app.start_payment(p_bill, g.id, '{"kind":"items"}', '{"kind":"none"}', false, p_method, (select auth.uid()));
  p := app.settle_payment(p.id, 'succeeded', app.actor());
  return p.id;
end $$;

-- Creates a refund request. Card refunds are executed by the `refund` Edge Function; cash/terminal
-- refunds are applied immediately. Returns what the Edge Function needs.
create or replace function app.request_refund(p_payment uuid, p_amount_cents bigint, p_tip_cents bigint default 0,
                                                 p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.payments;
  rf public.refunds;
  pending_amount bigint;
  pending_tip bigint;
begin
  select * into p from public.payments where id = p_payment;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;
  -- refunds move money: owners only (staff cannot see refunds or the audit trail)
  perform app.require_member(p.restaurant_id, true);
  perform app.lock_bill(p.bill_id);
  select * into p from public.payments where id = p_payment for update;
  if p.status not in ('succeeded', 'partially_refunded') then raise exception 'payment_not_refundable' using errcode = 'P0001'; end if;
  if coalesce(p_amount_cents, 0) < 0 or coalesce(p_tip_cents, 0) < 0 or coalesce(p_amount_cents, 0) + coalesce(p_tip_cents, 0) <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  select coalesce(sum(amount_cents), 0), coalesce(sum(tip_cents), 0) into pending_amount, pending_tip
    from public.refunds where payment_id = p.id and status = 'pending';
  if p.refunded_cents + pending_amount + p_amount_cents > p.amount_cents
     or p.refunded_tip_cents + pending_tip + coalesce(p_tip_cents, 0) > p.tip_cents then
    raise exception 'refund_exceeds_payment' using errcode = 'P0001';
  end if;
  perform app.rate_limit('refund:' || p.restaurant_id::text, 60, 3600);
  insert into public.refunds (payment_id, restaurant_id, bill_id, amount_cents, tip_cents, reason, created_by)
  values (p.id, p.restaurant_id, p.bill_id, p_amount_cents, coalesce(p_tip_cents, 0), left(p_reason, 200), (select auth.uid()))
  returning * into rf;
  perform app.audit(p.restaurant_id, p.bill_id, p.id, rf.id, 'refund_requested', rf.amount_cents, app.actor(),
                    jsonb_build_object('tip', rf.tip_cents, 'method', p.method));
  if p.method <> 'card' then
    rf := app.apply_refund(rf.id, app.actor());
  end if;
  return jsonb_build_object('refundId', rf.id, 'status', rf.status, 'method', p.method,
                            'paymentIntentId', p.stripe_payment_intent_id, 'stripeAccountId', p.stripe_account_id,
                            'amountCents', rf.amount_cents, 'tipCents', rf.tip_cents);
end $$;

-- ---------------------------------------------------------------- dashboard reads

create or replace function app.dashboard_floor(p_restaurant uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_member(p_restaurant);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'tableId', t.id, 'label', t.label, 'code', t.code,
      'bill', case when b.id is null then null else jsonb_build_object(
        'id', b.id, 'status', b.status, 'version', b.version,
        'totalCents', m.total, 'paidCents', m.paid, 'openCents', m.total - m.paid, 'reservedCents', m.reserved,
        'payers', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(g.display_name, initcap(p.method)),
                                                               'amountCents', p.amount_cents, 'method', p.method) order by p.created_at)
                            from public.payments p left join public.guests g on g.id = p.guest_id
                            where p.bill_id = b.id and p.status in ('succeeded', 'partially_refunded')), '[]'))
      end) order by t.label)
    from public.tables t
    left join lateral (
      select * from public.bills b2 where b2.table_id = t.id
      order by (b2.status in ('closed', 'voided')), b2.opened_at desc limit 1) b on true
    left join lateral (select * from app.bill_money(b.id)) m on b.id is not null
    where t.restaurant_id = p_restaurant and t.active), '[]');
end $$;

-- Owner reports: payments in a date range (inclusive dates, restaurant local time = Europe/Berlin).
create or replace function app.report_payments(p_restaurant uuid, p_from date, p_to date)
returns table (payment_id uuid, created_at timestamptz, local_date date, table_label text, method text, kind text,
               status text, amount_cents bigint, tip_cents bigint, fee_cents bigint, refunded_cents bigint,
               refunded_tip_cents bigint, vat jsonb)
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_member(p_restaurant, true);
  if p_to - p_from > 366 then raise exception 'range_too_large' using errcode = 'P0001'; end if;
  return query
    select p.id, p.created_at, (p.created_at at time zone 'Europe/Berlin')::date, t.label, p.method, p.kind,
           p.status, p.amount_cents, p.tip_cents, p.fee_cents, p.refunded_cents, p.refunded_tip_cents, p.vat
    from public.payments p
    join public.bills b on b.id = p.bill_id
    join public.tables t on t.id = b.table_id
    where p.restaurant_id = p_restaurant
      and p.status in ('succeeded', 'partially_refunded', 'refunded')
      and (p.created_at at time zone 'Europe/Berlin')::date between p_from and p_to
    order by p.created_at;
end $$;

-- ---------------------------------------------------------------- service RPCs (Edge Functions only)

-- Validates guest + split server-side, locks items, computes amount/tip/fee from the database.
-- A repeated call from the same guest while a payment is pending returns that payment (double submit).
create or replace function app.svc_begin_payment(p_code text, p_guest_token text, p_mode jsonb,
                                                    p_tip jsonb, p_round_up boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  g public.guests := app.resolve_guest(p_code, p_guest_token);
  r public.restaurants;
  p public.payments;
  existing boolean := false;
begin
  select * into r from public.restaurants where id = g.restaurant_id;
  if r.payment_mode = 'connect' and (r.stripe_account_id is null or not r.stripe_charges_enabled) then
    raise exception 'restaurant_not_ready' using errcode = 'P0001';
  end if;
  perform app.lock_bill(g.bill_id);
  perform app.expire_locks(g.bill_id);
  select * into p from public.payments
   where guest_id = g.id and status in ('created', 'pending') and locked_until > now()
   order by created_at desc limit 1;
  if found then
    existing := true;
  else
    perform app.rate_limit('pay:' || g.id::text, 20, 600);
    p := app.start_payment(g.bill_id, g.id, p_mode, p_tip, p_round_up, 'card', null);
  end if;
  return jsonb_build_object(
    'paymentId', p.id, 'existing', existing, 'status', p.status,
    'amountCents', p.amount_cents, 'tipCents', p.tip_cents, 'feeCents', p.fee_cents,
    'paymentIntentId', p.stripe_payment_intent_id,
    'paymentMode', r.payment_mode, 'stripeAccountId', r.stripe_account_id,
    'restaurantId', r.id, 'restaurantName', r.name, 'billId', g.bill_id, 'guestId', g.id,
    'lockedUntil', p.locked_until);
end $$;

create or replace function app.svc_attach_payment_intent(p_payment uuid, p_intent text, p_account text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.payments p
     set stripe_payment_intent_id = p_intent, stripe_account_id = p_account,
         status = case when p.status = 'created' then 'pending' else p.status end
   where p.id = p_payment and p.status in ('created', 'pending')
     and (p.stripe_payment_intent_id is null or p.stripe_payment_intent_id = p_intent)
     and p_account is not distinct from (
       select case when r.payment_mode = 'connect' then r.stripe_account_id end
       from public.restaurants r where r.id = p.restaurant_id);
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;
end $$;

-- Records a Stripe event id; returns false if it was already processed (idempotency).
-- Returns true if the event should be processed: first delivery, or a retry of a delivery whose
-- processing failed (result 'error: ...'). Successfully processed events are never processed twice.
create or replace function app.svc_record_event(p_event_id text, p_type text, p_account text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  insert into public.payment_events as e (stripe_event_id, type, account) values (p_event_id, p_type, p_account)
  on conflict (stripe_event_id) do update set result = null, received_at = now()
    where e.result like 'error:%';
  return found;
end $$;

create or replace function app.svc_event_result(p_event_id text, p_result text)
returns void language sql security definer set search_path = '' as $$
  update public.payment_events set result = left(p_result, 200) where stripe_event_id = p_event_id
$$;

-- Applies a payment-intent outcome. p_account must match the account the payment was created on.
create or replace function app.svc_settle_intent(p_intent text, p_outcome text, p_account text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.payments;
begin
  select * into p from public.payments where stripe_payment_intent_id = p_intent;
  if not found then return jsonb_build_object('result', 'unknown_intent'); end if;
  if p.stripe_account_id is distinct from p_account then return jsonb_build_object('result', 'account_mismatch'); end if;
  p := app.settle_payment(p.id, p_outcome, 'stripe');
  return jsonb_build_object('result', 'ok', 'status', p.status, 'lateSuccess', p.late_success,
                            'paymentId', p.id, 'amountCents', p.amount_cents, 'tipCents', p.tip_cents);
end $$;

create or replace function app.svc_complete_refund(p_refund uuid, p_stripe_refund_id text, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rf public.refunds;
begin
  update public.refunds set stripe_refund_id = coalesce(stripe_refund_id, p_stripe_refund_id), updated_at = now()
   where id = p_refund returning * into rf;
  if not found then raise exception 'refund_not_found' using errcode = 'P0001'; end if;
  if p_status = 'succeeded' then
    rf := app.apply_refund(rf.id, 'stripe');
  elsif p_status = 'failed' and rf.status = 'pending' then
    update public.refunds set status = 'failed', updated_at = now() where id = rf.id returning * into rf;
    perform app.audit(rf.restaurant_id, rf.bill_id, rf.payment_id, rf.id, 'refund_failed', rf.amount_cents, 'stripe');
  end if;
  return jsonb_build_object('refundId', rf.id, 'status', rf.status);
end $$;

-- charge.refunded: reconcile refunds made outside the dashboard (e.g. in the restaurant's Stripe
-- dashboard). p_total_refunded = cumulative amount refunded on the charge (amount + tip).
create or replace function app.svc_reconcile_charge_refund(p_intent text, p_account text, p_total_refunded bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.payments;
  known bigint;
  diff bigint;
  amt bigint;
  rf public.refunds;
begin
  select * into p from public.payments where stripe_payment_intent_id = p_intent;
  if not found then return jsonb_build_object('result', 'unknown_intent'); end if;
  if p.stripe_account_id is distinct from p_account then return jsonb_build_object('result', 'account_mismatch'); end if;
  if p.late_success then return jsonb_build_object('result', 'late_success_refund'); end if;
  perform app.lock_bill(p.bill_id);
  select coalesce(sum(amount_cents + tip_cents), 0) into known from public.refunds
   where payment_id = p.id and status in ('pending', 'succeeded');
  diff := p_total_refunded - known;
  if diff <= 0 then return jsonb_build_object('result', 'already_known'); end if;
  amt := least(diff, p.amount_cents - p.refunded_cents);
  insert into public.refunds (payment_id, restaurant_id, bill_id, amount_cents, tip_cents, reason)
  values (p.id, p.restaurant_id, p.bill_id, amt, least(diff - amt, p.tip_cents - p.refunded_tip_cents), 'external')
  returning * into rf;
  rf := app.apply_refund(rf.id, 'stripe');
  return jsonb_build_object('result', 'reconciled', 'refundId', rf.id);
end $$;

create or replace function app.svc_owner_restaurant(p_user uuid, p_restaurant uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'name', r.name, 'stripeAccountId', r.stripe_account_id,
                            'chargesEnabled', r.stripe_charges_enabled, 'paymentMode', r.payment_mode)
  from public.restaurants r
  join public.restaurant_members m on m.restaurant_id = r.id and m.user_id = p_user and m.role = 'owner'
  where r.id = p_restaurant
$$;

create or replace function app.svc_set_stripe_account(p_restaurant uuid, p_account text)
returns void language sql security definer set search_path = '' as $$
  update public.restaurants set stripe_account_id = p_account where id = p_restaurant and stripe_account_id is null
$$;

create or replace function app.svc_update_account_status(p_account text, p_charges_enabled boolean, p_details_submitted boolean)
returns void language sql security definer set search_path = '' as $$
  update public.restaurants set stripe_charges_enabled = p_charges_enabled, stripe_details_submitted = p_details_submitted
  where stripe_account_id = p_account
$$;

create or replace function app.svc_set_payment_mode(p_restaurant uuid, p_mode text)
returns void language sql security definer set search_path = '' as $$
  update public.restaurants set payment_mode = p_mode
  where id = p_restaurant and not is_demo and p_mode in ('connect', 'platform_only_test_mode')
$$;

-- Pending payments whose lock expired but still have a PaymentIntent to cancel at Stripe.
create or replace function app.svc_expired_intents(p_limit int default 50)
returns table (payment_id uuid, payment_intent_id text, stripe_account_id text)
language sql security definer set search_path = '' as $$
  select id, stripe_payment_intent_id, stripe_account_id from public.payments
  where status in ('created', 'pending') and locked_until < now() and stripe_payment_intent_id is not null
  limit greatest(1, least(p_limit, 200))
$$;

create or replace function app.svc_expire_payment(p_payment uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p public.payments;
begin
  select * into p from public.payments where id = p_payment;
  if found then perform app.settle_payment(p.id, 'canceled', 'system'); end if;
end $$;
