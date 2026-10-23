-- Ledger operations (internal). Each takes the bill row lock first, so all money operations on a
-- bill are serialised; validation mirrors frontend/src/lib/core/bill.ts and raises the same codes.
--
-- Claims are never deleted: a released claim keeps its row with `released_at` set (claim history),
-- is stored as shared (so the one-exclusive-claim index ignores it) and is reactivated on re-claim.

alter table public.claims add column if not exists released_at timestamptz;

-- Unpaid, active claims with their equal share of the unit's open amount (stable guest order).
create or replace function app.claim_shares(p_bill uuid)
returns table (claim_id uuid, item_id uuid, unit int, guest_id uuid, vat_rate int, share bigint)
language sql stable set search_path = '' as $$
  with uv as (select * from app.unit_views(p_bill)),
  ranked as (
    select cl.id, cl.item_id, cl.unit, cl.guest_id,
           row_number() over (partition by cl.item_id, cl.unit order by g.seq) - 1 as idx,
           count(*) over (partition by cl.item_id, cl.unit) as n
    from public.claims cl join public.guests g on g.id = cl.guest_id
    where cl.bill_id = p_bill and cl.status = 'claimed' and cl.released_at is null
  )
  select r.id, r.item_id, r.unit, r.guest_id, uv.vat_rate,
         app.equal_share(uv.open, r.n::int, r.idx::int)
  from ranked r join uv on uv.item_id = r.item_id and uv.unit = r.unit
$$;

-- Releases claims (payment failed/canceled/expired, guest un-claims, item voided).
create or replace function app.release_claims(p_ids uuid[])
returns void language sql set search_path = '' as $$
  update public.claims
     set status = 'claimed', payment_id = null, gross_cents = null, charged_cents = null,
         shared = true, released_at = now()
   where id = any (p_ids) and released_at is null
$$;

create or replace function app.lock_bill(p_bill uuid)
returns public.bills language plpgsql set search_path = '' as $$
declare
  b public.bills;
begin
  select * into b from public.bills where id = p_bill for update;
  if not found then raise exception 'bill_not_found' using errcode = 'P0001'; end if;
  return b;
end $$;

create or replace function app.assert_payable(b public.bills)
returns void language plpgsql set search_path = '' as $$
begin
  if b.status in ('closed', 'voided', 'paid') then
    raise exception 'bill_not_payable' using errcode = 'P0001';
  end if;
end $$;

create or replace function app.assert_editable(b public.bills)
returns void language plpgsql set search_path = '' as $$
begin
  if b.status in ('closed', 'voided') then
    raise exception 'bill_not_editable' using errcode = 'P0001';
  end if;
end $$;

-- Release payments whose lock expired (lazy expiry). Returns the canceled payment ids.
-- Payments with a PaymentIntent get a 5-minute grace period so the sweep in the Edge Functions can
-- cancel the PaymentIntent at Stripe first; a success after release is refunded automatically.
create or replace function app.expire_locks(p_bill uuid)
returns setof uuid language plpgsql set search_path = '' as $$
declare
  p record;
begin
  perform app.lock_bill(p_bill); -- lock order: bill, then payments (same as settle_payment)
  for p in
    select id, restaurant_id, amount_cents from public.payments
    where bill_id = p_bill and status in ('created', 'pending')
      and locked_until + case when stripe_payment_intent_id is null then interval '0' else interval '5 minutes' end < now()
    for update
  loop
    update public.payments set status = 'canceled' where id = p.id;
    perform app.release_claims(array(select id from public.claims where payment_id = p.id));
    perform app.audit(p.restaurant_id, p_bill, p.id, null, 'lock_expired', p.amount_cents, 'system');
    return next p.id;
  end loop;
  if found then perform app.touch_bill(p_bill); end if;
end $$;

create or replace function app.claim(p_bill uuid, p_guest uuid, p_item uuid, p_unit int, p_shared boolean)
returns void language plpgsql set search_path = '' as $$
declare
  b public.bills := app.lock_bill(p_bill);
  it public.bill_items;
  u record;
begin
  perform app.assert_payable(b);
  select * into it from public.bill_items where id = p_item and bill_id = p_bill;
  if not found then raise exception 'item_not_found' using errcode = 'P0001'; end if;
  if it.voided then raise exception 'item_voided' using errcode = 'P0001'; end if;
  if p_unit is null or p_unit < 0 or p_unit >= it.qty then raise exception 'unit_out_of_range' using errcode = 'P0001'; end if;
  if exists (select 1 from public.claims where item_id = p_item and unit = p_unit and guest_id = p_guest
             and released_at is null) then
    raise exception 'already_claimed' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.claims where item_id = p_item and unit = p_unit and not shared
             and released_at is null) then
    raise exception 'unit_taken' using errcode = 'P0001';
  end if;
  if not p_shared and exists (select 1 from public.claims where item_id = p_item and unit = p_unit
                              and released_at is null) then
    raise exception 'unit_taken' using errcode = 'P0001';
  end if;
  select * into u from app.unit_views(p_bill) v where v.item_id = p_item and v.unit = p_unit;
  if u.open <= 0 then raise exception 'unit_paid' using errcode = 'P0001'; end if;
  insert into public.claims (bill_id, restaurant_id, item_id, unit, guest_id, shared)
  values (p_bill, b.restaurant_id, p_item, p_unit, p_guest, coalesce(p_shared, false))
  on conflict (item_id, unit, guest_id) do update
    set shared = excluded.shared, released_at = null, created_at = now()
    where public.claims.released_at is not null;
  perform app.touch_bill(p_bill);
end $$;

create or replace function app.unclaim(p_bill uuid, p_guest uuid, p_item uuid, p_unit int)
returns void language plpgsql set search_path = '' as $$
declare
  cid uuid;
begin
  perform app.lock_bill(p_bill);
  select id into cid from public.claims
   where bill_id = p_bill and item_id = p_item and unit = p_unit and guest_id = p_guest
     and status = 'claimed' and released_at is null;
  if cid is null then raise exception 'claim_not_found' using errcode = 'P0001'; end if;
  perform app.release_claims(array[cid]);
  perform app.touch_bill(p_bill);
end $$;

-- Items quote for a guest: {subtotalCents, tipCents, totalCents, vat, lines:[{claimId,itemId,unit,grossCents,chargedCents}]}
create or replace function app.quote_items(p_bill uuid, p_guest uuid, p_tip jsonb, p_round_up boolean)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  b public.bills;
  m record;
  mine record;
  gross bigint := 0;
  covered bigint;
  charge bigint;
  amount bigint;
  ids uuid[] := '{}';
  items uuid[] := '{}';
  units int[] := '{}';
  rates int[] := '{}';
  shares bigint[] := '{}';
  charged bigint[];
  lines jsonb := '[]';
  pref jsonb := '{}';
  tip bigint;
begin
  select * into b from public.bills where id = p_bill;
  perform app.assert_payable(b);
  for mine in
    select s.* from app.claim_shares(p_bill) s join public.bill_items i on i.id = s.item_id
    where s.guest_id = p_guest order by i.position, i.created_at, s.unit
  loop
    ids := ids || mine.claim_id; items := items || mine.item_id; units := units || mine.unit;
    rates := rates || mine.vat_rate; shares := shares || mine.share; gross := gross + mine.share;
  end loop;
  if gross <= 0 then raise exception 'nothing_to_pay' using errcode = 'P0001'; end if;
  select * into m from app.bill_money(p_bill);
  select coalesce(sum(v.covered), 0) into covered from app.unit_views(p_bill) v;
  if m.discount = 0 then
    charge := gross;
  else
    charge := app.mul_div_round(covered + gross, m.base, greatest(1, m.gross))
            - app.mul_div_round(covered, m.base, greatest(1, m.gross));
  end if;
  amount := least(charge, m.available);
  if amount <= 0 then raise exception 'nothing_to_pay' using errcode = 'P0001'; end if;
  charged := app.allocate(amount, shares);
  for i in 1..cardinality(ids) loop
    lines := lines || jsonb_build_object('claimId', ids[i], 'itemId', items[i], 'unit', units[i],
                                         'grossCents', shares[i], 'chargedCents', charged[i]);
    pref := jsonb_set(pref, array[rates[i]::text], to_jsonb(coalesce((pref ->> rates[i]::text)::bigint, 0) + charged[i]));
  end loop;
  tip := app.compute_tip(amount, p_tip, p_round_up);
  return jsonb_build_object('subtotalCents', amount, 'tipCents', tip, 'totalCents', amount + tip,
                            'vat', app.attribute_vat(p_bill, amount, pref), 'lines', lines);
end $$;

-- Amount quote. p_mode: {"kind":"even","ways":n} | {"kind":"custom","cents":n} | {"kind":"rest"}
create or replace function app.quote_amount(p_bill uuid, p_mode jsonb, p_tip jsonb, p_round_up boolean)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  b public.bills;
  m record;
  kind text := p_mode ->> 'kind';
  amount bigint;
  ways int;
  tip bigint;
begin
  select * into b from public.bills where id = p_bill;
  perform app.assert_payable(b);
  select * into m from app.bill_money(p_bill);
  if m.available <= 0 then raise exception 'nothing_to_pay' using errcode = 'P0001'; end if;
  if kind = 'even' then
    ways := (p_mode ->> 'ways')::int;
    if ways is null or ways < 1 or ways > 50 then raise exception 'invalid_amount' using errcode = 'P0001'; end if;
    amount := app.equal_share(m.available, ways, 0);
  elsif kind = 'custom' then
    amount := (p_mode ->> 'cents')::bigint;
    if amount is null or amount < 1 then raise exception 'invalid_amount' using errcode = 'P0001'; end if;
    if amount > m.available then raise exception 'amount_exceeds_open' using errcode = 'P0001'; end if;
  elsif kind = 'rest' then
    amount := m.available;
  else
    raise exception 'invalid_mode' using errcode = 'P0001';
  end if;
  tip := app.compute_tip(amount, p_tip, p_round_up);
  return jsonb_build_object('subtotalCents', amount, 'tipCents', tip, 'totalCents', amount + tip,
                            'vat', app.attribute_vat(p_bill, amount, '{}'), 'lines', '[]'::jsonb);
end $$;

-- Starts a payment: locks the guest's claims (items mode) and reserves the amount.
-- p_mode: {"kind":"items"} or an amount mode. Returns the payment row.
create or replace function app.start_payment(p_bill uuid, p_guest uuid, p_mode jsonb, p_tip jsonb,
                                             p_round_up boolean, p_method text, p_actor uuid,
                                             p_lock interval default interval '15 minutes')
returns public.payments language plpgsql set search_path = '' as $$
declare
  b public.bills := app.lock_bill(p_bill);
  r public.restaurants;
  q jsonb;
  p public.payments;
  l jsonb;
  is_items boolean := (p_mode ->> 'kind') = 'items';
begin
  perform app.expire_locks(p_bill);
  select * into b from public.bills where id = p_bill;
  select * into r from public.restaurants where id = b.restaurant_id;
  if is_items then q := app.quote_items(p_bill, p_guest, p_tip, p_round_up);
  else q := app.quote_amount(p_bill, p_mode, p_tip, p_round_up);
  end if;
  insert into public.payments (bill_id, restaurant_id, guest_id, kind, method, amount_cents, tip_cents,
                               fee_cents, status, vat, locked_until, created_by)
  values (p_bill, b.restaurant_id, p_guest, case when is_items then 'items' else 'amount' end, p_method,
          (q ->> 'subtotalCents')::bigint, (q ->> 'tipCents')::bigint,
          case when p_method = 'card' and r.payment_mode = 'connect'
               then app.mul_div_round((q ->> 'subtotalCents')::bigint, r.platform_fee_bps, 10000) else 0 end,
          'created', q -> 'vat', now() + p_lock, p_actor)
  returning * into p;
  for l in select * from jsonb_array_elements(q -> 'lines') loop
    update public.claims
       set status = 'pending', payment_id = p.id,
           gross_cents = (l ->> 'grossCents')::bigint, charged_cents = (l ->> 'chargedCents')::bigint
     where id = (l ->> 'claimId')::uuid and status = 'claimed' and released_at is null;
    if not found then raise exception 'claim_changed' using errcode = 'P0001'; end if;
  end loop;
  perform app.audit(b.restaurant_id, p_bill, p.id, null, 'payment_started', p.amount_cents,
                    coalesce(p_actor::text, 'guest:' || p_guest::text),
                    jsonb_build_object('tip', p.tip_cents, 'kind', p.kind, 'method', p.method));
  perform app.touch_bill(p_bill);
  return p;
end $$;

-- Provider outcome for a payment. Idempotent; late success after release is flagged, not counted.
create or replace function app.settle_payment(p_payment uuid, p_outcome text, p_actor text)
returns public.payments language plpgsql set search_path = '' as $$
declare
  p public.payments;
begin
  select * into p from public.payments where id = p_payment;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;
  perform app.lock_bill(p.bill_id);
  select * into p from public.payments where id = p_payment for update;
  if p_outcome not in ('succeeded', 'failed', 'canceled') then raise exception 'invalid_outcome'; end if;
  if p.status = p_outcome then return p; end if;
  if p.status not in ('created', 'pending') then
    if p_outcome = 'succeeded' and p.status in ('failed', 'canceled') and not p.late_success then
      update public.payments set late_success = true where id = p.id returning * into p;
      perform app.audit(p.restaurant_id, p.bill_id, p.id, null, 'late_success_needs_refund',
                        p.amount_cents + p.tip_cents, p_actor);
    end if;
    return p;
  end if;
  update public.payments set status = p_outcome where id = p.id returning * into p;
  if p_outcome = 'succeeded' then
    update public.claims set status = 'paid' where payment_id = p.id;
  else
    perform app.release_claims(array(select id from public.claims where payment_id = p.id));
  end if;
  perform app.audit(p.restaurant_id, p.bill_id, p.id, null, 'payment_' || p_outcome,
                    p.amount_cents, p_actor, jsonb_build_object('tip', p.tip_cents));
  perform app.touch_bill(p.bill_id);
  return p;
end $$;

-- Applies a completed refund to the ledger (lowers payment and bill total together).
create or replace function app.apply_refund(p_refund uuid, p_actor text)
returns public.refunds language plpgsql set search_path = '' as $$
declare
  rf public.refunds;
  p public.payments;
begin
  select * into rf from public.refunds where id = p_refund for update;
  if not found then raise exception 'refund_not_found' using errcode = 'P0001'; end if;
  if rf.status = 'succeeded' then return rf; end if;
  perform app.lock_bill(rf.bill_id);
  select * into p from public.payments where id = rf.payment_id for update;
  if p.refunded_cents + rf.amount_cents > p.amount_cents or p.refunded_tip_cents + rf.tip_cents > p.tip_cents then
    raise exception 'refund_exceeds_payment' using errcode = 'P0001';
  end if;
  update public.payments
     set refunded_cents = refunded_cents + rf.amount_cents,
         refunded_tip_cents = refunded_tip_cents + rf.tip_cents,
         status = case when refunded_cents + rf.amount_cents = amount_cents
                        and refunded_tip_cents + rf.tip_cents = tip_cents
                       then 'refunded' else 'partially_refunded' end
   where id = p.id;
  update public.refunds set status = 'succeeded', updated_at = now() where id = rf.id returning * into rf;
  perform app.audit(rf.restaurant_id, rf.bill_id, rf.payment_id, rf.id, 'refund_succeeded',
                    rf.amount_cents, p_actor, jsonb_build_object('tip', rf.tip_cents));
  perform app.touch_bill(rf.bill_id);
  return rf;
end $$;

-- Validates the current ledger state after a staff edit (raises the engine's error code).
create or replace function app.assert_not_overcollected(p_bill uuid)
returns void language plpgsql set search_path = '' as $$
declare
  m record;
begin
  select * into m from app.bill_money(p_bill);
  if m.total < m.paid + m.reserved or m.base < 0
     or exists (select 1 from app.rate_ledger(p_bill) where base < 0 or remaining < 0) then
    raise exception 'edit_would_overcollect' using errcode = 'P0001';
  end if;
end $$;

create or replace function app.validate_item(p_price bigint, p_qty int, p_vat int)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_price is null or p_price < 0 or p_vat is null or p_vat < 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if p_price > 10000000 or p_vat > 10000 then raise exception 'too_large' using errcode = 'P0001'; end if;
  if p_qty is null or p_qty < 1 or p_qty > 999 then raise exception 'invalid_amount' using errcode = 'P0001'; end if;
end $$;

revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.is_owner(uuid), app.is_platform_admin() to authenticated;
