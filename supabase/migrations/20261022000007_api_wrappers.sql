-- Exposed API = thin SECURITY INVOKER wrappers in `public`; the SECURITY DEFINER bodies live in the
-- unexposed `app` schema (Supabase advisor lints 0028/0029). Roles get EXECUTE on exactly the
-- app.* RPC bodies their wrappers call, and nothing else in `app`.

-- Hosted transition (no-op on a fresh database): move earlier public definer functions into app.
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and not exists (select 1 from pg_proc p2 where p2.pronamespace = 'app'::regnamespace and p2.proname = p.proname)
  loop
    execute format('alter function %s set schema app', f.sig);
  end loop;
end $$;

create or replace function public.get_table_bill(p_code text, p_guest_token text default null)
returns jsonb language sql security invoker set search_path = '' as $$ select app.get_table_bill(p_code, p_guest_token) $$;
create or replace function public.join_table(p_code text, p_display_name text default null)
returns jsonb language sql security invoker set search_path = '' as $$ select app.join_table(p_code, p_display_name) $$;
create or replace function public.claim_item(p_code text, p_guest_token text, p_item_id uuid, p_unit int, p_shared boolean default false)
returns jsonb language sql security invoker set search_path = '' as $$ select app.claim_item(p_code, p_guest_token, p_item_id, p_unit, p_shared) $$;
create or replace function public.release_claim(p_code text, p_guest_token text, p_item_id uuid, p_unit int)
returns jsonb language sql security invoker set search_path = '' as $$ select app.release_claim(p_code, p_guest_token, p_item_id, p_unit) $$;
create or replace function public.quote_payment(p_code text, p_guest_token text, p_mode jsonb, p_tip jsonb default '{"kind":"none"}', p_round_up boolean default false)
returns jsonb language sql security invoker set search_path = '' as $$ select app.quote_payment(p_code, p_guest_token, p_mode, p_tip, p_round_up) $$;
create or replace function public.start_demo()
returns jsonb language sql security invoker set search_path = '' as $$ select app.start_demo() $$;
create or replace function public.demo_simulate_step(p_code text)
returns jsonb language sql security invoker set search_path = '' as $$ select app.demo_simulate_step(p_code) $$;
create or replace function public.create_restaurant(p_name text, p_address text default null, p_accent_color text default '#0F766E', p_tip_presets_bps int[] default '{0,500,1000}', p_vat_rates_bps int[] default '{700,1900}', p_default_vat_bps int default 1900)
returns uuid language sql security invoker set search_path = '' as $$ select app.create_restaurant(p_name, p_address, p_accent_color, p_tip_presets_bps, p_vat_rates_bps, p_default_vat_bps) $$;
create or replace function public.update_restaurant(p_restaurant uuid, p_patch jsonb)
returns void language sql security invoker set search_path = '' as $$ select app.update_restaurant(p_restaurant, p_patch) $$;
create or replace function public.create_tables(p_restaurant uuid, p_prefix text, p_from int, p_to int)
returns setof public.tables language sql security invoker set search_path = '' as $$ select * from app.create_tables(p_restaurant, p_prefix, p_from, p_to) $$;
create or replace function public.add_member(p_restaurant uuid, p_email text, p_role text)
returns void language sql security invoker set search_path = '' as $$ select app.add_member(p_restaurant, p_email, p_role) $$;
create or replace function public.open_bill(p_table uuid)
returns uuid language sql security invoker set search_path = '' as $$ select app.open_bill(p_table) $$;
create or replace function public.add_bill_item(p_bill uuid, p_name text, p_unit_price_cents bigint, p_qty int default 1, p_vat_rate_bps int default null)
returns uuid language sql security invoker set search_path = '' as $$ select app.add_bill_item(p_bill, p_name, p_unit_price_cents, p_qty, p_vat_rate_bps) $$;
create or replace function public.update_bill_item(p_item uuid, p_patch jsonb)
returns void language sql security invoker set search_path = '' as $$ select app.update_bill_item(p_item, p_patch) $$;
create or replace function public.void_bill_item(p_item uuid)
returns void language sql security invoker set search_path = '' as $$ select app.void_bill_item(p_item) $$;
create or replace function public.set_bill_discount(p_bill uuid, p_discount_cents bigint)
returns void language sql security invoker set search_path = '' as $$ select app.set_bill_discount(p_bill, p_discount_cents) $$;
create or replace function public.close_bill(p_bill uuid)
returns void language sql security invoker set search_path = '' as $$ select app.close_bill(p_bill) $$;
create or replace function public.reopen_bill(p_bill uuid)
returns void language sql security invoker set search_path = '' as $$ select app.reopen_bill(p_bill) $$;
create or replace function public.record_external_payment(p_bill uuid, p_amount_cents bigint, p_method text)
returns uuid language sql security invoker set search_path = '' as $$ select app.record_external_payment(p_bill, p_amount_cents, p_method) $$;
create or replace function public.record_external_item_payment(p_bill uuid, p_units jsonb, p_method text)
returns uuid language sql security invoker set search_path = '' as $$ select app.record_external_item_payment(p_bill, p_units, p_method) $$;
create or replace function public.request_refund(p_payment uuid, p_amount_cents bigint, p_tip_cents bigint default 0, p_reason text default null)
returns jsonb language sql security invoker set search_path = '' as $$ select app.request_refund(p_payment, p_amount_cents, p_tip_cents, p_reason) $$;
create or replace function public.dashboard_floor(p_restaurant uuid)
returns jsonb language sql security invoker set search_path = '' as $$ select app.dashboard_floor(p_restaurant) $$;
create or replace function public.report_payments(p_restaurant uuid, p_from date, p_to date)
returns table (payment_id uuid, created_at timestamptz, local_date date, table_label text, method text, kind text, status text, amount_cents bigint, tip_cents bigint, fee_cents bigint, refunded_cents bigint, refunded_tip_cents bigint, vat jsonb) language sql security invoker set search_path = '' as $$ select * from app.report_payments(p_restaurant, p_from, p_to) $$;
create or replace function public.svc_begin_payment(p_code text, p_guest_token text, p_mode jsonb, p_tip jsonb, p_round_up boolean)
returns jsonb language sql security invoker set search_path = '' as $$ select app.svc_begin_payment(p_code, p_guest_token, p_mode, p_tip, p_round_up) $$;
create or replace function public.svc_attach_payment_intent(p_payment uuid, p_intent text, p_account text)
returns void language sql security invoker set search_path = '' as $$ select app.svc_attach_payment_intent(p_payment, p_intent, p_account) $$;
create or replace function public.svc_record_event(p_event_id text, p_type text, p_account text)
returns boolean language sql security invoker set search_path = '' as $$ select app.svc_record_event(p_event_id, p_type, p_account) $$;
create or replace function public.svc_event_result(p_event_id text, p_result text)
returns void language sql security invoker set search_path = '' as $$ select app.svc_event_result(p_event_id, p_result) $$;
create or replace function public.svc_settle_intent(p_intent text, p_outcome text, p_account text)
returns jsonb language sql security invoker set search_path = '' as $$ select app.svc_settle_intent(p_intent, p_outcome, p_account) $$;
create or replace function public.svc_complete_refund(p_refund uuid, p_stripe_refund_id text, p_status text)
returns jsonb language sql security invoker set search_path = '' as $$ select app.svc_complete_refund(p_refund, p_stripe_refund_id, p_status) $$;
create or replace function public.svc_reconcile_charge_refund(p_intent text, p_account text, p_total_refunded bigint)
returns jsonb language sql security invoker set search_path = '' as $$ select app.svc_reconcile_charge_refund(p_intent, p_account, p_total_refunded) $$;
create or replace function public.svc_owner_restaurant(p_user uuid, p_restaurant uuid)
returns jsonb language sql security invoker set search_path = '' as $$ select app.svc_owner_restaurant(p_user, p_restaurant) $$;
create or replace function public.svc_set_stripe_account(p_restaurant uuid, p_account text)
returns void language sql security invoker set search_path = '' as $$ select app.svc_set_stripe_account(p_restaurant, p_account) $$;
create or replace function public.svc_update_account_status(p_account text, p_charges_enabled boolean, p_details_submitted boolean)
returns void language sql security invoker set search_path = '' as $$ select app.svc_update_account_status(p_account, p_charges_enabled, p_details_submitted) $$;
create or replace function public.svc_set_payment_mode(p_restaurant uuid, p_mode text)
returns void language sql security invoker set search_path = '' as $$ select app.svc_set_payment_mode(p_restaurant, p_mode) $$;
create or replace function public.svc_expired_intents(p_limit int default 50)
returns table (payment_id uuid, payment_intent_id text, stripe_account_id text) language sql security invoker set search_path = '' as $$ select * from app.svc_expired_intents(p_limit) $$;
create or replace function public.svc_expire_payment(p_payment uuid)
returns void language sql security invoker set search_path = '' as $$ select app.svc_expire_payment(p_payment) $$;

-- Deny-all policies make the intent explicit on internal tables (lint 0008).
do $$
declare
  t text;
begin
  foreach t in array array['payment_events', 'rate_limits', 'demo_sessions'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_no_access') then
      execute format('create policy %I on public.%I for all to anon, authenticated using (false) with check (false)', t || '_no_access', t);
    end if;
  end loop;
end $$;

-- Grant sweep (idempotent). public wrappers: by audience. app: only the RPC bodies + RLS helpers.
do $$
declare
  f record;
  guest_fns text[] := array['get_table_bill', 'join_table', 'claim_item', 'release_claim', 'quote_payment', 'start_demo', 'demo_simulate_step'];
  staff_fns text[] := array['create_restaurant', 'update_restaurant', 'create_tables', 'add_member', 'open_bill', 'add_bill_item', 'update_bill_item', 'void_bill_item', 'set_bill_discount', 'close_bill', 'reopen_bill', 'record_external_payment', 'record_external_item_payment', 'request_refund', 'dashboard_floor', 'report_payments', 'cancel_pending_payment'];
begin
  for f in
    select p.oid::regprocedure as sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then
      execute format('revoke all on function %s from service_role', f.sig);
    end if;
    if f.proname = any (guest_fns) then
      execute format('grant execute on function %s to anon, authenticated, service_role', f.sig);
    elsif f.proname = any (staff_fns) then
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    elsif f.proname like 'svc\_%' then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;
grant execute on function app.is_member(uuid), app.is_owner(uuid), app.is_platform_admin() to authenticated;
