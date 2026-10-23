-- Guest RPCs (anon). Guests never touch tables directly: every call validates the permanent table
-- code and the guest session token (stored only as a SHA-256 hash), applies rate limits, and
-- delegates to the ledger. Responses contain display names only — no other personal data.

create or replace function app.hash_token(p_token text)
returns bytea language sql immutable set search_path = '' as $$
  select extensions.digest(coalesce(p_token, ''), 'sha256')
$$;

-- Soft lookup: returns null for an unknown code. The enumeration counter of a miss is committed
-- because the caller returns an error object instead of raising.
create or replace function app.find_table(p_code text)
returns public.tables language plpgsql set search_path = '' as $$
declare
  t public.tables;
begin
  if p_code is not null and char_length(p_code) <= 64 then
    select * into t from public.tables where code = p_code and active;
  end if;
  if t.id is null then
    -- slow down code enumeration from one client (codes carry 96 random bits anyway)
    perform app.rate_limit('lookup:' || app.client_ip_hash(), 30, 60);
    return null;
  end if;
  return t;
end $$;

create or replace function app.resolve_table(p_code text)
returns public.tables language plpgsql set search_path = '' as $$
declare
  t public.tables := app.find_table(p_code);
begin
  if t.id is null then raise exception 'table_not_found' using errcode = 'P0001'; end if;
  return t;
end $$;

create or replace function app.active_bill(p_table uuid)
returns public.bills language sql stable set search_path = '' as $$
  select * from public.bills where table_id = p_table and status not in ('closed', 'voided')
  order by opened_at desc limit 1
$$;

-- Guest session for this table. p_require_active: the guest's bill must still be the active one.
create or replace function app.resolve_guest(p_code text, p_token text, p_require_active boolean default true)
returns public.guests language plpgsql set search_path = '' as $$
declare
  t public.tables := app.resolve_table(p_code);
  g public.guests;
  b public.bills;
begin
  select * into g from public.guests where token_hash = app.hash_token(p_token) and expires_at > now();
  if not found then raise exception 'invalid_session' using errcode = 'P0001'; end if;
  select * into b from public.bills where id = g.bill_id;
  if b.table_id <> t.id then raise exception 'invalid_session' using errcode = 'P0001'; end if;
  if p_require_active and b.status in ('closed', 'voided') then
    raise exception 'bill_not_payable' using errcode = 'P0001';
  end if;
  update public.guests set last_seen_at = now() where id = g.id;
  return g;
end $$;

-- Full guest-facing view of a bill.
create or replace function app.bill_json(p_bill uuid, p_me uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  b public.bills;
  m record;
  my_quote jsonb;
begin
  select * into b from public.bills where id = p_bill;
  select * into m from app.bill_money(p_bill);
  if p_me is not null then
    begin
      my_quote := app.quote_items(p_bill, p_me, '{"kind":"none"}', false);
    exception when others then
      my_quote := null;
    end;
  end if;
  return jsonb_build_object(
    'id', b.id,
    'topic', b.topic,
    'status', b.status,
    'version', b.version,
    'discountCents', b.discount_cents,
    'grossCents', m.gross,
    'totalCents', m.total,
    'paidCents', m.paid,
    'reservedCents', m.reserved,
    'openCents', m.total - m.paid,
    'availableCents', m.available,
    'myItemsQuote', my_quote,
    'guests', coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.display_name, 'color', g.color_index, 'kind', g.kind) order by g.seq)
      from public.guests g where g.bill_id = p_bill), '[]'),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'name', i.name, 'unitPriceCents', i.unit_price_cents, 'qty', i.qty,
        'vatRateBps', i.vat_rate_bps,
        'units', (
          select jsonb_agg(jsonb_build_object(
            'unit', uv.unit, 'openCents', uv.open, 'coveredCents', uv.covered,
            'claims', coalesce((
              select jsonb_agg(jsonb_build_object(
                'guestId', c.guest_id, 'shared', c.shared, 'status', c.status,
                'cents', coalesce(c.gross_cents, cs.share)) order by g.seq)
              from public.claims c
              join public.guests g on g.id = c.guest_id
              left join app.claim_shares(p_bill) cs on cs.claim_id = c.id
              where c.item_id = i.id and c.unit = uv.unit and c.released_at is null), '[]')) order by uv.unit)
          from app.unit_views(p_bill) uv where uv.item_id = i.id)
      ) order by i.position, i.created_at)
      from public.bill_items i where i.bill_id = p_bill and not i.voided), '[]'),
    'myPayments', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'status', p.status, 'amountCents', p.amount_cents,
                                          'tipCents', p.tip_cents, 'kind', p.kind) order by p.created_at)
      from public.payments p where p.bill_id = p_bill and p_me is not null and p.guest_id = p_me), '[]')
  );
end $$;

create or replace function app.get_table_bill(p_code text, p_guest_token text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.tables := app.find_table(p_code);
  r public.restaurants;
  b public.bills;
  g public.guests;
begin
  if t.id is null then return jsonb_build_object('error', 'table_not_found'); end if;
  select * into r from public.restaurants where id = t.restaurant_id;
  if p_guest_token is not null then
    begin
      g := app.resolve_guest(p_code, p_guest_token, false);
    exception when others then
      g := null;
    end;
  end if;
  if g.id is not null then
    select * into b from public.bills where id = g.bill_id;
    -- a newer bill on this table supersedes the guest's closed one
    if b.status in ('closed', 'voided') and (app.active_bill(t.id)).id is not null then
      b := app.active_bill(t.id);
      g := null;
    end if;
  else
    b := app.active_bill(t.id);
  end if;
  if b.id is not null and b.status not in ('closed', 'voided') then
    perform app.expire_locks(b.id);
  end if;
  return jsonb_build_object(
    'restaurant', jsonb_build_object(
      'name', r.name, 'logoUrl', r.logo_url, 'accentColor', r.accent_color,
      'tipPresetsBps', to_jsonb(r.tip_presets_bps), 'paymentMode', r.payment_mode,
      'isDemo', r.is_demo,
      'acceptsCards', (r.payment_mode <> 'connect' or (r.stripe_account_id is not null and r.stripe_charges_enabled))),
    'table', jsonb_build_object('label', t.label),
    'bill', case when b.id is null then null else app.bill_json(b.id, g.id) end,
    'me', case when g.id is null then null
               else jsonb_build_object('id', g.id, 'name', g.display_name, 'color', g.color_index) end
  );
end $$;

create or replace function app.join_table(p_code text, p_display_name text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.tables := app.resolve_table(p_code);
  b public.bills := app.active_bill(t.id);
  token text := app.random_token(32);
  name text := nullif(btrim(regexp_replace(coalesce(p_display_name, ''), '[[:cntrl:]]', '', 'g')), '');
  n int;
  g public.guests;
begin
  if b.id is null then raise exception 'no_open_bill' using errcode = 'P0001'; end if;
  perform app.rate_limit('join:' || b.id::text, 120, 3600);
  perform app.rate_limit('joinip:' || app.client_ip_hash(), 30, 600);
  select count(*) into n from public.guests where bill_id = b.id;
  if n >= 50 then raise exception 'table_full' using errcode = 'P0001'; end if;
  if name is null then
    name := (array['Fox','Owl','Bear','Lynx','Otter','Heron','Badger','Seal','Wren','Hare','Elk','Robin'])[1 + (n % 12)]
            || ' ' || (n / 12 + 1)::text;
  end if;
  insert into public.guests (bill_id, restaurant_id, display_name, token_hash, color_index)
  values (b.id, b.restaurant_id, left(name, 40), app.hash_token(token), n % 12)
  returning * into g;
  perform app.touch_bill(b.id);
  return jsonb_build_object('guestToken', token, 'guestId', g.id, 'name', g.display_name, 'color', g.color_index);
end $$;

create or replace function app.claim_item(p_code text, p_guest_token text, p_item_id uuid, p_unit int, p_shared boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  g public.guests := app.resolve_guest(p_code, p_guest_token);
begin
  perform app.rate_limit('claim:' || g.id::text, 120, 60);
  perform app.claim(g.bill_id, g.id, p_item_id, p_unit, p_shared);
  return app.bill_json(g.bill_id, g.id);
end $$;

create or replace function app.release_claim(p_code text, p_guest_token text, p_item_id uuid, p_unit int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  g public.guests := app.resolve_guest(p_code, p_guest_token);
begin
  perform app.rate_limit('claim:' || g.id::text, 120, 60);
  perform app.unclaim(g.bill_id, g.id, p_item_id, p_unit);
  return app.bill_json(g.bill_id, g.id);
end $$;

-- Server-side quote for the chosen split ("set split"): {"kind":"items"} or an amount mode.
create or replace function app.quote_payment(p_code text, p_guest_token text, p_mode jsonb,
                                                p_tip jsonb default '{"kind":"none"}', p_round_up boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  g public.guests := app.resolve_guest(p_code, p_guest_token);
begin
  perform app.rate_limit('quote:' || g.id::text, 120, 60);
  if (p_mode ->> 'kind') = 'items' then
    return app.quote_items(g.bill_id, g.id, p_tip, p_round_up);
  end if;
  return app.quote_amount(g.bill_id, p_mode, p_tip, p_round_up);
end $$;

revoke all on function app.get_table_bill(text, text), app.join_table(text, text),
  app.claim_item(text, text, uuid, int, boolean), app.release_claim(text, text, uuid, int),
  app.quote_payment(text, text, jsonb, jsonb, boolean) from public;
grant execute on function app.get_table_bill(text, text), app.join_table(text, text),
  app.claim_item(text, text, uuid, int, boolean), app.release_claim(text, text, uuid, int),
  app.quote_payment(text, text, jsonb, jsonb, boolean) to anon, authenticated;
