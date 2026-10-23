-- Staff can cancel a guest's pending payment that blocks the bill (e.g. an abandoned "pay the rest").
-- The PaymentIntent is canceled at Stripe by the sweep; a success after this is refunded automatically.

create or replace function app.cancel_pending_payment(p_payment uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p public.payments;
begin
  select * into p from public.payments where id = p_payment;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;
  perform app.require_member(p.restaurant_id);
  if p.status not in ('created', 'pending') then raise exception 'payment_not_pending' using errcode = 'P0001'; end if;
  perform app.settle_payment(p.id, 'canceled', app.actor());
end $$;

create or replace function public.cancel_pending_payment(p_payment uuid)
returns void language sql security invoker set search_path = '' as $$ select app.cancel_pending_payment(p_payment) $$;

revoke all on function app.cancel_pending_payment(uuid), public.cancel_pending_payment(uuid) from public, anon, authenticated;
grant execute on function app.cancel_pending_payment(uuid), public.cancel_pending_payment(uuid) to authenticated, service_role;
revoke all on function app.find_table(text) from public, anon, authenticated;
