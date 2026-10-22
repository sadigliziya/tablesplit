import { json } from './http.ts';
import { verifyStripeSignature } from './signature.ts';
import { type Deps, type Handler, type Obj, sweepExpired } from './common.ts';

// ---------------------------------------------------------------- stripe-webhook

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function processEvent(event: Obj, account: string | null, deps: Deps): Promise<string> {
	const obj = ((event.data as Obj)?.object ?? {}) as Obj;
	const stripe = deps.stripe;
	switch (event.type) {
		case 'payment_intent.succeeded': {
			const r =
				(await deps.rpc('svc_settle_intent', { p_intent: obj.id, p_outcome: 'succeeded', p_account: account })) as Obj;
			if (r.lateSuccess === true && stripe) {
				// success after we released the lock: never keep money we did not account for
				await stripe({
					method: 'POST',
					path: '/v1/refunds',
					account,
					idempotencyKey: `late-${obj.id}`,
					params: {
						payment_intent: obj.id,
						refund_application_fee: account ? true : undefined,
						metadata: { reason: 'late_success_after_lock_release' },
					},
				});
				return 'late_success_refunded';
			}
			return String(r.result ?? 'ok');
		}
		case 'payment_intent.payment_failed': {
			const r =
				(await deps.rpc('svc_settle_intent', { p_intent: obj.id, p_outcome: 'failed', p_account: account })) as Obj;
			// the items are released now, so make sure this PaymentIntent can never succeed later
			if (stripe && r.result === 'ok') {
				await stripe({
					method: 'POST',
					path: `/v1/payment_intents/${obj.id}/cancel`,
					account,
					idempotencyKey: `cancel-${obj.id}`,
				}).catch(
					() => undefined,
				);
			}
			return String(r.result ?? 'ok');
		}
		case 'payment_intent.canceled': {
			const r =
				(await deps.rpc('svc_settle_intent', { p_intent: obj.id, p_outcome: 'canceled', p_account: account })) as Obj;
			return String(r.result ?? 'ok');
		}
		case 'charge.refunded': {
			const r = (await deps.rpc('svc_reconcile_charge_refund', {
				p_intent: obj.payment_intent,
				p_account: account,
				p_total_refunded: obj.amount_refunded,
			})) as Obj;
			return String(r.result ?? 'ok');
		}
		case 'refund.updated':
		case 'refund.failed': {
			const refundId = (obj.metadata as Obj | undefined)?.refund_id;
			if (typeof refundId !== 'string' || !UUID_RE.test(refundId)) return 'not_ours';
			const status = obj.status === 'succeeded'
				? 'succeeded'
				: obj.status === 'failed' || obj.status === 'canceled'
				? 'failed'
				: null;
			if (!status) return 'pending';
			const r = (await deps.rpc('svc_complete_refund_checked', {
				p_refund: refundId,
				p_stripe_refund_id: obj.id,
				p_status: status,
				p_account: account,
			})) as Obj;
			return String(r.result ?? r.status ?? status);
		}
		case 'account.updated': {
			if (obj.id !== account) return 'account_mismatch';
			await deps.rpc('svc_update_account_status', {
				p_account: obj.id,
				p_charges_enabled: obj.charges_enabled === true,
				p_details_submitted: obj.details_submitted === true,
			});
			return 'account_status';
		}
		default:
			return 'ignored';
	}
}

export const stripeWebhook: Handler = async (req, deps) => {
	const source = new URL(req.url).searchParams.get('source') === 'connect' ? 'connect' : 'platform';
	const secret = deps.webhookSecrets[source];
	if (!secret) return json(req, { error: 'webhook_not_configured' }, 503);
	const payload = await req.text();
	const ok = await verifyStripeSignature(payload, req.headers.get('Stripe-Signature'), secret, deps.nowSec?.());
	if (!ok) return json(req, { error: 'invalid_signature' }, 400);
	let event: Obj;
	try {
		event = JSON.parse(payload);
	} catch {
		return json(req, { error: 'bad_request' }, 400);
	}
	const account = typeof event.account === 'string' ? event.account : null;
	// Direct-charge events come from connected accounts (Connect endpoint); the platform endpoint
	// only receives platform events. Reject mismatches.
	if ((source === 'connect') !== (account !== null)) return json(req, { error: 'endpoint_mismatch' }, 400);
	const fresh = await deps.rpc('svc_record_event', { p_event_id: event.id, p_type: event.type, p_account: account });
	if (fresh !== true) return json(req, { received: true, duplicate: true });
	let result: string;
	try {
		result = await processEvent(event, account, deps);
		await deps.rpc('svc_event_result', { p_event_id: event.id, p_result: result });
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		await deps.rpc('svc_event_result', { p_event_id: event.id, p_result: `error: ${msg}`.slice(0, 200) }).catch(() =>
			undefined
		);
		console.error('webhook processing failed', event.type, msg.slice(0, 200));
		return json(req, { error: 'processing_failed' }, 500); // Stripe retries; the event id is re-processable
	}
	await sweepExpired(deps).catch((e) => console.error('sweep failed', String(e).slice(0, 200)));
	return json(req, { received: true, result });
};
