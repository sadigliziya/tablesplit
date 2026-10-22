-- Webhook/refund hardening (Phase 4 audit):
--  * a refund marked failed is never applied later (avoids double counting after reconciliation);
--  * refund events from Stripe must come from the payment's own account;
--  * an event whose processing died mid-way (result still null after 5 minutes) can be re-processed.

create or replace function app.apply_refund(p_refund uuid, p_actor text)
returns public.refunds language plpgsql set search_path = '' as $$
declare
  rf public.refunds;
  p public.payments;
begin
  select * into rf from public.refunds where id = p_refund for update;
  if not found then raise exception 'refund_not_found' using errcode = 'P0001'; end if;
  if rf.status = 'succeeded' then return rf; end if;
  if rf.status = 'failed' then raise exception 'refund_not_pending' using errcode = 'P0001'; end if;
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

create or replace function app.svc_complete_refund(p_refund uuid, p_stripe_refund_id text, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rf public.refunds;
begin
  select * into rf from public.refunds where id = p_refund;
  if not found then raise exception 'refund_not_found' using errcode = 'P0001'; end if;
  if rf.status <> 'pending' then return jsonb_build_object('refundId', rf.id, 'status', rf.status); end if;
  update public.refunds set stripe_refund_id = coalesce(stripe_refund_id, p_stripe_refund_id), updated_at = now()
   where id = p_refund returning * into rf;
  if p_status = 'succeeded' then
    rf := app.apply_refund(rf.id, 'stripe');
  elsif p_status = 'failed' then
    update public.refunds set status = 'failed', updated_at = now() where id = rf.id returning * into rf;
    perform app.audit(rf.restaurant_id, rf.bill_id, rf.payment_id, rf.id, 'refund_failed', rf.amount_cents, 'stripe');
  end if;
  return jsonb_build_object('refundId', rf.id, 'status', rf.status);
end $$;

-- Webhook variant: the refund's payment must belong to the account the event came from.
create or replace function app.svc_complete_refund_checked(p_refund uuid, p_stripe_refund_id text, p_status text, p_account text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.refunds r join public.payments p on p.id = r.payment_id
                 where r.id = p_refund and p.stripe_account_id is not distinct from p_account) then
    return jsonb_build_object('result', 'account_mismatch');
  end if;
  return app.svc_complete_refund(p_refund, p_stripe_refund_id, p_status);
end $$;

create or replace function public.svc_complete_refund_checked(p_refund uuid, p_stripe_refund_id text, p_status text, p_account text)
returns jsonb language sql security invoker set search_path = '' as $$ select app.svc_complete_refund_checked(p_refund, p_stripe_refund_id, p_status, p_account) $$;

create or replace function app.svc_record_event(p_event_id text, p_type text, p_account text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  insert into public.payment_events as e (stripe_event_id, type, account) values (p_event_id, p_type, p_account)
  on conflict (stripe_event_id) do update set result = null, received_at = now()
    where e.result like 'error:%' or (e.result is null and e.received_at < now() - interval '5 minutes');
  return found;
end $$;

revoke all on function app.svc_complete_refund_checked(uuid, text, text, text), public.svc_complete_refund_checked(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function app.svc_complete_refund_checked(uuid, text, text, text), public.svc_complete_refund_checked(uuid, text, text, text)
  to service_role;
