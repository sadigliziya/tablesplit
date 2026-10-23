import { errorResponse, json } from './http.ts';
import { StripeError } from './stripe.ts';
import { BadRequest, bearer, type Handler, intIn, type Obj, readJson, str } from './common.ts';

// ---------------------------------------------------------------- refund (staff only)

export const refund: Handler = async (req, deps) => {
	try {
		const jwt = bearer(req);
		if (!jwt || !(await deps.getUser(jwt))) return json(req, { error: 'not_authenticated' }, 401);
		const b = await readJson(req);
		if (!str(b.paymentId, 64) || !intIn(b.amountCents, 0, 10_000_000) || !intIn(b.tipCents ?? 0, 0, 1_000_000)) {
			throw new BadRequest();
		}
		if (b.reason !== undefined && !str(b.reason, 200)) throw new BadRequest();
		// membership and amount checks run inside the RPC under the staff member's own JWT
		const r = (await deps.rpc(
			'request_refund',
			{
				p_payment: b.paymentId,
				p_amount_cents: b.amountCents,
				p_tip_cents: b.tipCents ?? 0,
				p_reason: b.reason ?? null,
			},
			jwt,
		)) as Obj;
		if (r.method !== 'card' || r.status !== 'pending') return json(req, r);
		if (!deps.stripe) return json(req, { error: 'payments_not_configured' }, 503);
		const account = (r.stripeAccountId as string | null) ?? null;
		let status = 'pending';
		let stripeRefundId: string | null = null;
		try {
			const re = await deps.stripe({
				method: 'POST',
				path: '/v1/refunds',
				account,
				idempotencyKey: `refund-${r.refundId}`,
				params: {
					payment_intent: r.paymentIntentId,
					amount: (r.amountCents as number) + (r.tipCents as number),
					refund_application_fee: account ? true : undefined,
					metadata: { refund_id: r.refundId, app: 'tablesplit' },
				},
			});
			stripeRefundId = re.id as string;
			status = re.status === 'succeeded'
				? 'succeeded'
				: re.status === 'failed' || re.status === 'canceled'
				? 'failed'
				: 'pending';
		} catch (e) {
			// Only a definite rejection (4xx) is a failure. On timeouts/5xx the refund may exist at Stripe:
			// keep it pending (it still blocks a second refund) and let refund.updated/charge.refunded settle it.
			const definite = e instanceof StripeError && e.status >= 400 && e.status < 500;
			status = definite ? 'failed' : 'pending';
			console.error('stripe refund error', String(e).slice(0, 200));
		}
		if (status !== 'pending') {
			await deps.rpc('svc_complete_refund', {
				p_refund: r.refundId,
				p_stripe_refund_id: stripeRefundId,
				p_status: status,
			});
		}
		return json(req, { refundId: r.refundId, status }, status === 'failed' ? 502 : 200);
	} catch (e) {
		return errorResponse(req, e);
	}
};
