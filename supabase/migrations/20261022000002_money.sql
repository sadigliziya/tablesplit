-- Money math and the bill ledger, mirroring frontend/src/lib/core (ADR-007). The database is the
-- source of truth; every function here is internal (schema `app`, not exposed by the API).

-- round_half_up(a * b / c) for a, b >= 0, c > 0
create or replace function app.mul_div_round(a bigint, b bigint, c bigint)
returns bigint language sql immutable strict set search_path = '' as $$
  select div(2::numeric * a * b + c, 2::numeric * c)::bigint
$$;

-- Largest-remainder allocation; ties go to the lower index; all-zero weights split equally.
create or replace function app.allocate(total bigint, weights bigint[])
returns bigint[] language plpgsql immutable set search_path = '' as $$
declare
  n int := coalesce(cardinality(weights), 0);
  w numeric[];
  wsum numeric := 0;
  base bigint[] := '{}';
  rems numeric[] := '{}';
  assigned bigint := 0;
  left_over bigint;
  idx int;
begin
  if total < 0 then raise exception 'negative_total'; end if;
  if n = 0 then
    if total = 0 then return '{}'; end if;
    raise exception 'allocate_to_nobody';
  end if;
  w := weights::numeric[];
  for i in 1..n loop
    if w[i] < 0 then raise exception 'negative_weight'; end if;
    wsum := wsum + w[i];
  end loop;
  if wsum = 0 then
    w := array_fill(1::numeric, array[n]);
    wsum := n;
  end if;
  for i in 1..n loop
    base := base || div(total * w[i], wsum)::bigint;
    rems := rems || mod(total * w[i], wsum);
    assigned := assigned + base[i];
  end loop;
  left_over := total - assigned;
  for idx in
    select g.i from generate_series(1, n) g(i) order by rems[g.i] desc, g.i asc limit left_over
  loop
    base[idx] := base[idx] + 1;
  end loop;
  return base;
end $$;

-- Share of `idx` (0-based) when splitting `total` equally among n (larger shares first).
create or replace function app.equal_share(total bigint, n int, idx int)
returns bigint language sql immutable strict set search_path = '' as $$
  select (total / n) + case when idx < (total % n) then 1 else 0 end
$$;

-- [{rateBps, grossCents}] → [{rateBps, grossCents, vatCents, netCents}] grouped, sorted, gross > 0
create or replace function app.vat_breakdown(parts jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'rateBps', rate, 'grossCents', gross,
           'vatCents', app.mul_div_round(gross, rate, 10000 + rate),
           'netCents', gross - app.mul_div_round(gross, rate, 10000 + rate)) order by rate), '[]')
  from (
    select (p ->> 'rateBps')::int as rate, sum((p ->> 'grossCents')::bigint)::bigint as gross
    from jsonb_array_elements(coalesce(parts, '[]')) p
    group by 1
  ) g
  where gross > 0
$$;

-- Tip on a subtotal. p_tip: {"kind":"none"} | {"kind":"percent","bps":n} | {"kind":"amount","cents":n}
create or replace function app.compute_tip(p_subtotal bigint, p_tip jsonb, p_round_up boolean)
returns bigint language plpgsql immutable set search_path = '' as $$
declare
  kind text := coalesce(p_tip ->> 'kind', 'none');
  tip bigint := 0;
  bps bigint;
begin
  if p_subtotal < 0 then raise exception 'invalid_amount'; end if;
  if kind = 'percent' then
    bps := (p_tip ->> 'bps')::bigint;
    if bps is null or bps < 0 or bps > 10000 then raise exception 'invalid_tip'; end if;
    tip := app.mul_div_round(p_subtotal, bps, 10000);
  elsif kind = 'amount' then
    tip := (p_tip ->> 'cents')::bigint;
    if tip is null or tip < 0 then raise exception 'invalid_tip'; end if;
  elsif kind <> 'none' then
    raise exception 'invalid_tip';
  end if;
  if coalesce(p_round_up, false) then
    tip := tip + mod(100 - mod(p_subtotal + tip, 100), 100);
  end if;
  if tip > greatest(p_subtotal, 5000) then raise exception 'tip_too_large'; end if;
  return tip;
end $$;

-- ---------------------------------------------------------------- ledger views

-- Unit-level view of a bill: price, covered (locked shares), open.
create or replace function app.unit_views(p_bill uuid)
returns table (item_id uuid, unit int, price bigint, vat_rate int, covered bigint, open bigint)
language sql stable set search_path = '' as $$
  select i.id, u.unit, i.unit_price_cents, i.vat_rate_bps,
         coalesce(c.covered, 0)::bigint,
         (i.unit_price_cents - coalesce(c.covered, 0))::bigint
  from public.bill_items i
  cross join lateral generate_series(0, i.qty - 1) as u(unit)
  left join lateral (
    select sum(cl.gross_cents) as covered from public.claims cl
    where cl.item_id = i.id and cl.unit = u.unit and cl.status in ('pending', 'paid')
  ) c on true
  where i.bill_id = p_bill and not i.voided
$$;

-- Unpaid claims with their equal share of the unit's open amount (stable guest order).
create or replace function app.claim_shares(p_bill uuid)
returns table (claim_id uuid, item_id uuid, unit int, guest_id uuid, vat_rate int, share bigint)
language sql stable set search_path = '' as $$
  with uv as (select * from app.unit_views(p_bill)),
  ranked as (
    select cl.id, cl.item_id, cl.unit, cl.guest_id,
           row_number() over (partition by cl.item_id, cl.unit order by g.seq) - 1 as idx,
           count(*) over (partition by cl.item_id, cl.unit) as n
    from public.claims cl join public.guests g on g.id = cl.guest_id
    where cl.bill_id = p_bill and cl.status = 'claimed'
  )
  select r.id, r.item_id, r.unit, r.guest_id, uv.vat_rate,
         app.equal_share(uv.open, r.n::int, r.idx::int)
  from ranked r join uv on uv.item_id = r.item_id and uv.unit = r.unit
$$;

create or replace function app.bill_money(p_bill uuid)
returns table (gross bigint, discount bigint, base bigint, refunded bigint, total bigint,
               paid bigint, reserved bigint, available bigint)
language sql stable set search_path = '' as $$
  with g as (
    select coalesce(sum(unit_price_cents * qty), 0)::bigint as gross
    from public.bill_items where bill_id = p_bill and not voided
  ), p as (
    select
      coalesce(sum(refunded_cents) filter (where status in ('succeeded','partially_refunded','refunded')), 0)::bigint as refunded,
      coalesce(sum(amount_cents - refunded_cents) filter (where status in ('succeeded','partially_refunded','refunded')), 0)::bigint as paid,
      coalesce(sum(amount_cents) filter (where status in ('created','pending')), 0)::bigint as reserved
    from public.payments where bill_id = p_bill
  ), b as (select discount_cents from public.bills where id = p_bill)
  select g.gross, b.discount_cents, g.gross - b.discount_cents,
         p.refunded, g.gross - b.discount_cents - p.refunded,
         p.paid, p.reserved, g.gross - b.discount_cents - p.refunded - p.paid - p.reserved
  from g, p, b
$$;

-- Per-rate base (gross − fixed discount) and remaining (base − VAT consumed by payments).
create or replace function app.rate_ledger(p_bill uuid)
returns table (rate int, base bigint, remaining bigint)
language sql stable set search_path = '' as $$
  with gross as (
    select vat_rate_bps as rate, sum(unit_price_cents * qty)::bigint as c
    from public.bill_items where bill_id = p_bill and not voided group by 1
  ), disc as (
    select (d ->> 'rateBps')::int as rate, sum((d ->> 'cents')::bigint)::bigint as c
    from public.bills b, jsonb_array_elements(b.discount_by_rate) d where b.id = p_bill group by 1
  ), consumed as (
    select (l ->> 'rateBps')::int as rate, sum((l ->> 'grossCents')::bigint)::bigint as c
    from public.payments p, jsonb_array_elements(p.vat) l
    where p.bill_id = p_bill and p.status not in ('failed', 'canceled') group by 1
  ), rates as (
    select rate from gross union select rate from disc union select rate from consumed
  )
  select r.rate,
         (coalesce(g.c, 0) - coalesce(d.c, 0))::bigint,
         (coalesce(g.c, 0) - coalesce(d.c, 0) - coalesce(c.c, 0))::bigint
  from rates r
  left join gross g on g.rate = r.rate
  left join disc d on d.rate = r.rate
  left join consumed c on c.rate = r.rate
$$;

-- Attribute an amount to VAT rates (see attributeVat in bill.ts). p_preferred: {"<rate>": cents}
create or replace function app.attribute_vat(p_bill uuid, p_amount bigint, p_preferred jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  rates int[];
  rem bigint[];
  take bigint[] := '{}';
  room bigint[] := '{}';
  extra bigint[];
  parts jsonb := '[]';
  leftover bigint;
  n int;
  s bigint := 0;
  assigned bigint := 0;
begin
  select coalesce(array_agg(rate order by rate), '{}'), coalesce(array_agg(greatest(remaining, 0) order by rate), '{}')
    into rates, rem from app.rate_ledger(p_bill);
  n := cardinality(rates);
  for i in 1..n loop
    take := take || greatest(0, least(coalesce((p_preferred ->> rates[i]::text)::bigint, 0), rem[i]));
    s := s + take[i];
  end loop;
  if s > p_amount then take := app.allocate(p_amount, take); end if;
  s := 0;
  for i in 1..n loop s := s + take[i]; end loop;
  leftover := p_amount - s;
  s := 0;
  for i in 1..n loop room := room || (rem[i] - take[i]); s := s + room[i]; end loop;
  if leftover > 0 and s >= leftover then extra := app.allocate(leftover, room);
  else extra := array_fill(0::bigint, array[greatest(n, 0)]);
  end if;
  for i in 1..n loop
    parts := parts || jsonb_build_object('rateBps', rates[i], 'grossCents', take[i] + coalesce(extra[i], 0));
    assigned := assigned + take[i] + coalesce(extra[i], 0);
  end loop;
  if assigned < p_amount then
    parts := parts || jsonb_build_object('rateBps', coalesce(rates[1], 0), 'grossCents', p_amount - assigned);
  end if;
  return app.vat_breakdown(parts);
end $$;

-- ---------------------------------------------------------------- invariants and status

create or replace function app.derive_bill_status(p_current text, p_total bigint, p_paid bigint)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_current in ('closed', 'voided') then p_current
    when p_paid <= 0 then case when p_current = 'reopened' then 'reopened' else 'open' end
    when p_paid >= p_total then 'paid'
    else 'partially_paid' end
$$;

create or replace function app.bill_transition_ok(p_from text, p_to text)
returns boolean language sql immutable set search_path = '' as $$
  select p_from = p_to or (p_from, p_to) in (
    ('open','partially_paid'), ('open','paid'), ('open','closed'), ('open','voided'),
    ('reopened','partially_paid'), ('reopened','paid'), ('reopened','closed'), ('reopened','voided'),
    ('partially_paid','open'), ('partially_paid','reopened'), ('partially_paid','paid'), ('partially_paid','closed'),
    ('paid','open'), ('paid','partially_paid'), ('paid','closed'),
    ('closed','reopened'))
$$;

create or replace function app.payment_transition_ok(p_from text, p_to text)
returns boolean language sql immutable set search_path = '' as $$
  select p_from = p_to or (p_from, p_to) in (
    ('created','pending'), ('created','succeeded'), ('created','failed'), ('created','canceled'),
    ('pending','succeeded'), ('pending','failed'), ('pending','canceled'),
    ('succeeded','partially_refunded'), ('succeeded','refunded'),
    ('partially_refunded','partially_refunded'), ('partially_refunded','refunded'))
$$;

create or replace function app.guard_bill_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not app.bill_transition_ok(old.status, new.status) then
    raise exception 'illegal_bill_transition % -> %', old.status, new.status using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace function app.guard_payment_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not app.payment_transition_ok(old.status, new.status) then
    raise exception 'illegal_payment_transition % -> %', old.status, new.status using errcode = 'P0001';
  end if;
  if new.amount_cents <> old.amount_cents or new.tip_cents <> old.tip_cents or new.bill_id <> old.bill_id then
    raise exception 'payment_amount_immutable' using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Deferred check: a bill is never over-collected, overall or per VAT rate.
create or replace function app.check_bill_invariants()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_bill uuid;
  m record;
begin
  if tg_table_name = 'bills' then v_bill := new.id; else v_bill := new.bill_id; end if;
  if not exists (select 1 from public.bills where id = v_bill) then return null; end if;
  select * into m from app.bill_money(v_bill);
  if m.total < m.paid + m.reserved or m.base < 0 then
    raise exception 'invariant_overcollected bill=% total=% paid=% reserved=%', v_bill, m.total, m.paid, m.reserved
      using errcode = 'P0001';
  end if;
  if exists (select 1 from app.rate_ledger(v_bill) where base < 0 or remaining < 0) then
    raise exception 'invariant_rate_overcollected bill=%', v_bill using errcode = 'P0001';
  end if;
  if exists (select 1 from app.unit_views(v_bill) where open < 0) then
    raise exception 'invariant_unit_overpaid bill=%', v_bill using errcode = 'P0001';
  end if;
  return null;
end $$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'bills_status_guard') then
    create trigger bills_status_guard before update of status on public.bills
      for each row execute function app.guard_bill_status();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'payments_status_guard') then
    create trigger payments_status_guard before update on public.payments
      for each row execute function app.guard_payment_status();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'payments_invariants') then
    create constraint trigger payments_invariants after insert or update on public.payments
      deferrable initially deferred for each row execute function app.check_bill_invariants();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'bill_items_invariants') then
    create constraint trigger bill_items_invariants after insert or update on public.bill_items
      deferrable initially deferred for each row execute function app.check_bill_invariants();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'bills_invariants') then
    create constraint trigger bills_invariants after update on public.bills
      deferrable initially deferred for each row execute function app.check_bill_invariants();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'claims_invariants') then
    create constraint trigger claims_invariants after insert or update on public.claims
      deferrable initially deferred for each row execute function app.check_bill_invariants();
  end if;
end $$;

-- Recompute status from money and bump the version (which fans out a Realtime broadcast).
create or replace function app.touch_bill(p_bill uuid)
returns void language plpgsql set search_path = '' as $$
declare
  m record;
  cur text;
begin
  select status into cur from public.bills where id = p_bill;
  select * into m from app.bill_money(p_bill);
  update public.bills
     set status = app.derive_bill_status(cur, m.total, m.paid),
         version = version + 1
   where id = p_bill;
end $$;

create or replace function app.audit(p_restaurant uuid, p_bill uuid, p_payment uuid, p_refund uuid,
                                     p_action text, p_amount bigint, p_actor text, p_detail jsonb default '{}')
returns void language sql set search_path = '' as $$
  insert into public.money_audit (restaurant_id, bill_id, payment_id, refund_id, action, amount_cents, actor, detail)
  values (p_restaurant, p_bill, p_payment, p_refund, p_action, p_amount, p_actor, coalesce(p_detail, '{}'))
$$;

-- Fixed-window rate limiter. Raises 'rate_limited' when exceeded.
create or replace function app.rate_limit(p_key text, p_max int, p_window_secs int)
returns void language plpgsql set search_path = '' as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_secs) * p_window_secs);
  c int;
begin
  insert into public.rate_limits as r (key, window_start, count) values (p_key, w, 1)
  on conflict (key, window_start) do update set count = r.count + 1
  returning r.count into c;
  if c > p_max then raise exception 'rate_limited' using errcode = 'P0001'; end if;
end $$;

-- Hash of the caller IP (never stored raw). Prefers the edge-set cf-connecting-ip, otherwise the last
-- x-forwarded-for hop (appended by the platform proxy; earlier hops are client-controlled).
create or replace function app.client_ip_hash()
returns text language sql stable set search_path = '' as $$
  with h as (select nullif(current_setting('request.headers', true), '')::json as j)
  select encode(extensions.digest(coalesce(
    nullif(btrim(h.j ->> 'cf-connecting-ip'), ''),
    nullif(btrim(reverse(split_part(reverse(coalesce(h.j ->> 'x-forwarded-for', '')), ',', 1))), ''),
    'unknown'), 'sha256'), 'hex')
  from h
$$;
