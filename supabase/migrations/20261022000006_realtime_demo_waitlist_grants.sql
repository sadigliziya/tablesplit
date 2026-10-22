-- Realtime Broadcast from triggers, demo mode, waitlist abuse guard and the final grant sweep.

-- ---------------------------------------------------------------- Realtime (ADR-009)
-- Minimal payloads on unguessable topics: guests get {v, status} on the bill topic and re-fetch
-- through the RPC; the dashboard gets {billId, tableId, status, v} on the restaurant topic.
create or replace function app.broadcast_bill()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  rt text;
begin
  if tg_op = 'UPDATE' and new.version = old.version and new.status = old.status then return null; end if;
  perform realtime.send(jsonb_build_object('v', new.version, 'status', new.status), 'bill', new.topic, false);
  select realtime_topic into rt from public.restaurants where id = new.restaurant_id;
  perform realtime.send(jsonb_build_object('billId', new.id, 'tableId', new.table_id, 'status', new.status, 'v', new.version),
                        'floor', rt, false);
  return null;
exception when others then
  -- never let a broadcast failure roll back a money operation
  return null;
end $$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'bills_broadcast') then
    create trigger bills_broadcast after insert or update on public.bills
      for each row execute function app.broadcast_bill();
  end if;
end $$;

-- ---------------------------------------------------------------- waitlist guard

create or replace function app.waitlist_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.website, '') <> '' then return null; end if; -- honeypot: discard silently
  new.ip_hash := app.client_ip_hash();
  perform app.rate_limit('waitlist:' || new.ip_hash, 5, 3600);
  new.email := lower(btrim(new.email));
  new.website := null;
  new.created_at := now();
  return new;
end $$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'waitlist_guard') then
    create trigger waitlist_guard before insert on public.waitlist for each row execute function app.waitlist_guard();
  end if;
end $$;

-- ---------------------------------------------------------------- demo mode
-- One shared demo restaurant (no Stripe account; payments run on the platform test account).
-- Each visitor gets an isolated table + bill that expires after 2 hours.

create or replace function app.demo_restaurant()
returns uuid language plpgsql set search_path = '' as $$
declare
  rid uuid;
begin
  select id into rid from public.restaurants where is_demo order by created_at limit 1;
  if rid is null then
    insert into public.restaurants (name, address, accent_color, tip_presets_bps, payment_mode, is_demo, platform_fee_bps)
    values ('Trattoria Demo', 'Musterstraße 1, 44135 Dortmund (fictional)', '#B45309', '{0,500,1000,1500}', 'demo', true, 0)
    returning id into rid;
  end if;
  return rid;
end $$;

-- Expired demo tables are deactivated (their QR code stops resolving). Rows are kept; a periodic
-- purge is an owner-run maintenance step (docs/HANDOFF_SUMMARY.md).
create or replace function app.demo_cleanup()
returns void language plpgsql set search_path = '' as $$
begin
  update public.tables set active = false
   where active
     and id in (select table_id from public.demo_sessions where expires_at < now())
     and restaurant_id in (select id from public.restaurants where is_demo);
end $$;

create or replace function app.start_demo()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rid uuid := app.demo_restaurant();
  t public.tables;
  bid uuid;
  item record;
begin
  perform app.rate_limit('demo:' || app.client_ip_hash(), 20, 3600);
  perform app.rate_limit('demo:global', 2000, 3600);
  perform app.demo_cleanup();
  insert into public.tables (restaurant_id, label) values (rid, 'Demo ' || upper(app.random_token(3)))
  returning * into t;
  insert into public.bills (restaurant_id, table_id) values (rid, t.id) returning id into bid;
  for item in
    select * from (values
      ('Pizza Margherita', 1250, 1, 1900, 0), ('Spaghetti Carbonara', 1450, 1, 1900, 1),
      ('Insalata Mista', 890, 1, 1900, 2), ('Tiramisù (to share)', 790, 1, 1900, 3),
      ('Aperol Spritz', 750, 2, 1900, 4), ('Acqua Minerale 0,75 l', 590, 1, 1900, 5),
      ('Espresso', 260, 3, 1900, 6)) v(name, price, qty, vat, pos)
  loop
    insert into public.bill_items (bill_id, restaurant_id, name, unit_price_cents, qty, vat_rate_bps, position)
    values (bid, rid, item.name, item.price, item.qty, item.vat, item.pos);
  end loop;
  insert into public.demo_sessions (table_id, bill_id) values (t.id, bid);
  return jsonb_build_object('code', t.code);
end $$;

-- One step of "Simulate friends": a virtual friend joins, claims something, or pays (demo money).
create or replace function app.demo_simulate_step(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.tables := app.resolve_table(p_code);
  r public.restaurants;
  b public.bills;
  friend public.guests;
  n_friends int;
  u record;
  p public.payments;
  names text[] := array['Anna', 'Ben', 'Chiara'];
  action text := 'none';
begin
  select * into r from public.restaurants where id = t.restaurant_id;
  if not r.is_demo then raise exception 'not_demo' using errcode = 'P0001'; end if;
  perform app.rate_limit('demostep:' || t.id::text, 120, 60);
  b := app.active_bill(t.id);
  if b.id is null or b.status not in ('open', 'partially_paid', 'reopened') then
    return jsonb_build_object('action', 'done');
  end if;
  select count(*) into n_friends from public.guests where bill_id = b.id and kind = 'demo';
  if n_friends < 2 then
    insert into public.guests (bill_id, restaurant_id, display_name, token_hash, color_index, kind)
    values (b.id, b.restaurant_id, names[n_friends + 1], app.hash_token(app.random_token(32)), 6 + n_friends, 'demo');
    perform app.touch_bill(b.id);
    return jsonb_build_object('action', 'joined', 'name', names[n_friends + 1]);
  end if;
  -- a friend with claims pays with a 50 % chance per step
  select g.* into friend from public.guests g
   where g.bill_id = b.id and g.kind = 'demo'
     and exists (select 1 from public.claims c where c.guest_id = g.id and c.status = 'claimed' and c.released_at is null)
   order by random() limit 1;
  if friend.id is not null and random() < 0.5 then
    p := app.start_payment(b.id, friend.id, '{"kind":"items"}', '{"kind":"percent","bps":1000}', false, 'demo', null);
    perform app.settle_payment(p.id, 'succeeded', 'demo');
    return jsonb_build_object('action', 'paid', 'name', friend.display_name, 'amountCents', p.amount_cents);
  end if;
  -- otherwise a friend without too many claims takes an unclaimed unit (or shares the dessert)
  select g.* into friend from public.guests g where g.bill_id = b.id and g.kind = 'demo'
   and (select count(*) from public.claims c where c.guest_id = g.id and c.released_at is null) < 3
   order by random() limit 1;
  if friend.id is null then return jsonb_build_object('action', 'none'); end if;
  select uv.item_id, uv.unit, i.name into u from app.unit_views(b.id) uv join public.bill_items i on i.id = uv.item_id
   where uv.open > 0 and not exists (select 1 from public.claims c where c.item_id = uv.item_id and c.unit = uv.unit
                                       and c.released_at is null)
   order by random() limit 1;
  if u.item_id is null then return jsonb_build_object('action', 'none'); end if;
  perform app.claim(b.id, friend.id, u.item_id, u.unit, u.name like '%share%');
  return jsonb_build_object('action', 'claimed', 'name', friend.display_name, 'item', u.name);
end $$;

-- ---------------------------------------------------------------- grant sweep (re-run in later migrations)
-- Supabase grants EXECUTE on new public functions to anon/authenticated by default: revoke all,
-- then grant narrowly.
do $$
declare
  f record;
  guest_fns text[] := array['get_table_bill', 'join_table', 'claim_item', 'release_claim', 'quote_payment',
                            'start_demo', 'demo_simulate_step'];
  staff_fns text[] := array['create_restaurant', 'update_restaurant', 'create_tables', 'add_member', 'open_bill',
                            'add_bill_item', 'update_bill_item', 'void_bill_item', 'set_bill_discount', 'close_bill',
                            'reopen_bill', 'record_external_payment', 'record_external_item_payment',
                            'request_refund', 'dashboard_floor', 'report_payments'];
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname = any (guest_fns) then
      execute format('grant execute on function %s to anon, authenticated, service_role', f.sig);
    elsif f.proname = any (staff_fns) then
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    elsif f.proname like 'svc\_%' then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
grant execute on function app.is_member(uuid), app.is_owner(uuid), app.is_platform_admin() to authenticated;
