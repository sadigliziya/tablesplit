-- Tablesplit core schema: tenants, tables, bills, items, guests, claims, payments, refunds,
-- Stripe event idempotency, append-only money audit, waitlist and demo isolation.
-- Money is always bigint cents. Writes happen only through SECURITY DEFINER RPCs; RLS gives
-- members read access to their own restaurant's rows.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to anon, authenticated, service_role;

-- URL-safe random token with n bytes of entropy.
create or replace function app.random_token(n int)
returns text language sql volatile set search_path = '' as $$
  select translate(rtrim(encode(extensions.gen_random_bytes(n), 'base64'), '='), '+/', '-_')
$$;

create table if not exists public.restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  address text check (char_length(address) <= 300),
  logo_url text check (logo_url ~ '^https://' and char_length(logo_url) <= 500),
  accent_color text not null default '#0F766E' check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  tip_presets_bps int[] not null default '{0,500,1000}'
    check (cardinality(tip_presets_bps) between 1 and 6 and 0 <= all (tip_presets_bps) and 5000 >= all (tip_presets_bps)),
  vat_rates_bps int[] not null default '{700,1900}'
    check (cardinality(vat_rates_bps) between 1 and 6 and 0 <= all (vat_rates_bps) and 10000 >= all (vat_rates_bps)),
  default_vat_bps int not null default 1900 check (default_vat_bps between 0 and 10000),
  currency text not null default 'eur' check (currency = 'eur'),
  platform_fee_bps int not null default 100 check (platform_fee_bps between 0 and 1000),
  stripe_account_id text unique,
  stripe_charges_enabled boolean not null default false,
  stripe_details_submitted boolean not null default false,
  payment_mode text not null default 'connect'
    check (payment_mode in ('connect', 'platform_only_test_mode', 'demo')),
  is_demo boolean not null default false,
  realtime_topic text not null unique default app.random_token(18),
  created_at timestamptz not null default now()
);

create table if not exists public.restaurant_members (
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (restaurant_id, user_id)
);
create index if not exists restaurant_members_user_idx on public.restaurant_members (user_id);

create table if not exists public.tables (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 40),
  -- permanent QR code: 96 random bits, non-sequential, unguessable
  code text not null unique default app.random_token(12),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (restaurant_id, label)
);
create index if not exists tables_restaurant_idx on public.tables (restaurant_id);

create table if not exists public.bills (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  table_id uuid not null references public.tables (id) on delete cascade,
  status text not null default 'open'
    check (status in ('open', 'partially_paid', 'paid', 'closed', 'reopened', 'voided')),
  discount_cents bigint not null default 0 check (discount_cents >= 0),
  discount_by_rate jsonb not null default '[]',
  -- unguessable Realtime Broadcast topic for this bill
  topic text not null unique default app.random_token(18),
  version int not null default 1,
  pos_ref text check (char_length(pos_ref) <= 120),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  created_by uuid
);
create index if not exists bills_restaurant_idx on public.bills (restaurant_id, opened_at desc);
create index if not exists bills_table_idx on public.bills (table_id);
create unique index if not exists bills_one_active_per_table
  on public.bills (table_id) where status not in ('closed', 'voided');

create table if not exists public.bill_items (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills (id) on delete cascade,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  unit_price_cents bigint not null check (unit_price_cents between 0 and 10000000),
  qty int not null check (qty between 1 and 999),
  vat_rate_bps int not null check (vat_rate_bps between 0 and 10000),
  voided boolean not null default false,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists bill_items_bill_idx on public.bill_items (bill_id);
create index if not exists bill_items_restaurant_idx on public.bill_items (restaurant_id);

create table if not exists public.guests (
  id uuid primary key default gen_random_uuid(),
  -- join order: the stable tie-breaking order of the split engine
  seq bigint generated always as identity,
  bill_id uuid not null references public.bills (id) on delete cascade,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  token_hash bytea not null unique,
  color_index int not null default 0 check (color_index between 0 and 11),
  kind text not null default 'guest' check (kind in ('guest', 'staff', 'demo')),
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '8 hours'
);
create index if not exists guests_bill_idx on public.guests (bill_id, seq);
create index if not exists guests_restaurant_idx on public.guests (restaurant_id);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills (id) on delete cascade,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  guest_id uuid references public.guests (id) on delete set null,
  kind text not null check (kind in ('items', 'amount')),
  method text not null default 'card' check (method in ('card', 'cash', 'terminal', 'demo')),
  amount_cents bigint not null check (amount_cents > 0),
  tip_cents bigint not null default 0 check (tip_cents >= 0),
  fee_cents bigint not null default 0 check (fee_cents >= 0),
  refunded_cents bigint not null default 0 check (refunded_cents >= 0),
  refunded_tip_cents bigint not null default 0 check (refunded_tip_cents >= 0),
  status text not null default 'created'
    check (status in ('created', 'pending', 'succeeded', 'failed', 'canceled', 'refunded', 'partially_refunded')),
  vat jsonb not null default '[]',
  stripe_payment_intent_id text unique,
  stripe_account_id text,
  locked_until timestamptz,
  late_success boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (refunded_cents <= amount_cents and refunded_tip_cents <= tip_cents)
);
create index if not exists payments_bill_idx on public.payments (bill_id);
create index if not exists payments_restaurant_idx on public.payments (restaurant_id, created_at desc);
create index if not exists payments_guest_idx on public.payments (guest_id);

create table if not exists public.claims (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills (id) on delete cascade,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  item_id uuid not null references public.bill_items (id) on delete cascade,
  unit int not null check (unit >= 0 and unit < 999),
  guest_id uuid not null references public.guests (id) on delete cascade,
  shared boolean not null default false,
  status text not null default 'claimed' check (status in ('claimed', 'pending', 'paid')),
  payment_id uuid references public.payments (id) on delete set null,
  gross_cents bigint check (gross_cents >= 0),
  charged_cents bigint check (charged_cents >= 0),
  created_at timestamptz not null default now(),
  unique (item_id, unit, guest_id),
  check ((status = 'claimed') = (payment_id is null))
);
-- at most one exclusive claim per unit (the RPC also serialises on the bill row)
create unique index if not exists claims_one_exclusive_per_unit
  on public.claims (item_id, unit) where not shared;
create index if not exists claims_bill_idx on public.claims (bill_id);
create index if not exists claims_payment_idx on public.claims (payment_id);
create index if not exists claims_guest_idx on public.claims (guest_id);
create index if not exists claims_restaurant_idx on public.claims (restaurant_id);

create table if not exists public.refunds (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments (id) on delete cascade,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  bill_id uuid not null references public.bills (id) on delete cascade,
  amount_cents bigint not null default 0 check (amount_cents >= 0),
  tip_cents bigint not null default 0 check (tip_cents >= 0),
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'failed')),
  stripe_refund_id text unique,
  reason text check (char_length(reason) <= 200),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (amount_cents + tip_cents > 0)
);
create index if not exists refunds_payment_idx on public.refunds (payment_id);
create index if not exists refunds_restaurant_idx on public.refunds (restaurant_id);
create index if not exists refunds_bill_idx on public.refunds (bill_id);

-- Stripe event ids for webhook idempotency.
create table if not exists public.payment_events (
  stripe_event_id text primary key,
  type text not null,
  account text,
  received_at timestamptz not null default now(),
  result text
);

-- Append-only audit log of every money event.
create table if not exists public.money_audit (
  id bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  bill_id uuid,
  payment_id uuid,
  refund_id uuid,
  action text not null,
  amount_cents bigint,
  actor text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists money_audit_restaurant_idx on public.money_audit (restaurant_id, created_at desc);

create or replace function app.forbid_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'money_audit is append-only' using errcode = 'P0001';
end $$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'money_audit_append_only') then
    create trigger money_audit_append_only before update or delete on public.money_audit
      for each row execute function app.forbid_change();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'money_audit_no_truncate') then
    create trigger money_audit_no_truncate before truncate on public.money_audit
      for each statement execute function app.forbid_change();
  end if;
end $$;

create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create table if not exists public.waitlist (
  id uuid primary key default gen_random_uuid(),
  restaurant_name text not null check (char_length(restaurant_name) between 1 and 120),
  city text not null check (char_length(city) between 1 and 80),
  pos_system text check (char_length(pos_system) <= 80),
  email text not null check (char_length(email) <= 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  consent boolean not null check (consent),
  locale text check (locale in ('de', 'en', 'tr')),
  -- honeypot: real users leave it empty; rows with a value are silently dropped
  website text,
  ip_hash text,
  created_at timestamptz not null default now()
);

create table if not exists public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (key, window_start)
);

create table if not exists public.demo_sessions (
  id uuid primary key default gen_random_uuid(),
  table_id uuid not null references public.tables (id) on delete cascade,
  bill_id uuid not null references public.bills (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 hours'
);
create index if not exists demo_sessions_expires_idx on public.demo_sessions (expires_at);
create index if not exists demo_sessions_table_idx on public.demo_sessions (table_id);
create index if not exists demo_sessions_bill_idx on public.demo_sessions (bill_id);

-- ---------------------------------------------------------------- access helpers (used by RLS)

create or replace function app.is_member(p_restaurant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.restaurant_members m
    where m.restaurant_id = p_restaurant and m.user_id = (select auth.uid())
  )
$$;

create or replace function app.is_owner(p_restaurant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.restaurant_members m
    where m.restaurant_id = p_restaurant and m.user_id = (select auth.uid()) and m.role = 'owner'
  )
$$;

create or replace function app.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins a where a.user_id = (select auth.uid()))
$$;

revoke all on function app.random_token(int), app.forbid_change() from public;
revoke all on function app.is_member(uuid), app.is_owner(uuid), app.is_platform_admin() from public;
grant execute on function app.is_member(uuid), app.is_owner(uuid), app.is_platform_admin() to authenticated;

-- ---------------------------------------------------------------- tips view

create or replace view public.tips with (security_invoker = true) as
  select p.id as payment_id, p.restaurant_id, p.bill_id, p.method,
         p.tip_cents - p.refunded_tip_cents as tip_cents, p.created_at
  from public.payments p
  where p.status in ('succeeded', 'partially_refunded', 'refunded') and p.tip_cents > 0;

-- ---------------------------------------------------------------- RLS

alter table public.restaurants enable row level security;
alter table public.restaurant_members enable row level security;
alter table public.tables enable row level security;
alter table public.bills enable row level security;
alter table public.bill_items enable row level security;
alter table public.guests enable row level security;
alter table public.payments enable row level security;
alter table public.claims enable row level security;
alter table public.refunds enable row level security;
alter table public.payment_events enable row level security;
alter table public.money_audit enable row level security;
alter table public.platform_admins enable row level security;
alter table public.waitlist enable row level security;
alter table public.rate_limits enable row level security;
alter table public.demo_sessions enable row level security;

do $$
declare
  t text;
begin
  -- members read their restaurant's operational rows
  foreach t in array array['tables', 'bills', 'bill_items', 'guests', 'payments', 'claims'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_member_read') then
      execute format(
        'create policy %I on public.%I for select to authenticated using ((select app.is_member(restaurant_id)))',
        t || '_member_read', t);
    end if;
  end loop;
  -- owners only: refunds and the money audit (reports)
  foreach t in array array['refunds', 'money_audit'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_owner_read') then
      execute format(
        'create policy %I on public.%I for select to authenticated using ((select app.is_owner(restaurant_id)))',
        t || '_owner_read', t);
    end if;
  end loop;
  if not exists (select 1 from pg_policies where policyname = 'restaurants_member_read') then
    create policy restaurants_member_read on public.restaurants for select to authenticated
      using ((select app.is_member(id)));
  end if;
  if not exists (select 1 from pg_policies where policyname = 'members_read') then
    create policy members_read on public.restaurant_members for select to authenticated
      using (user_id = (select auth.uid()) or (select app.is_owner(restaurant_id)));
  end if;
  if not exists (select 1 from pg_policies where policyname = 'waitlist_insert') then
    create policy waitlist_insert on public.waitlist for insert to anon, authenticated
      with check (consent);
  end if;
  if not exists (select 1 from pg_policies where policyname = 'waitlist_admin_read') then
    create policy waitlist_admin_read on public.waitlist for select to authenticated
      using ((select app.is_platform_admin()));
  end if;
  if not exists (select 1 from pg_policies where policyname = 'platform_admins_self') then
    create policy platform_admins_self on public.platform_admins for select to authenticated
      using (user_id = (select auth.uid()));
  end if;
end $$;

-- Table privileges: nobody writes directly; anon reads nothing; the waitlist accepts inserts.
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant insert on public.waitlist to anon, authenticated;
revoke update, delete, truncate on public.money_audit from service_role;
-- Internal tables: no API access at all (RLS has no policies; the grant is removed as well).
revoke all on public.payment_events, public.rate_limits, public.demo_sessions from authenticated;
