import { errorResponse, json } from './http.ts';
import {
	BadRequest,
	EMAIL_RE,
	type Handler,
	type Obj,
	readJson,
	str,
	sweepExpired,
	validMode,
	validTip,
} from './common.ts';

// ---------------------------------------------------------------- create-payment

export const createPayment: Handler = async (req, deps) => {
	try {
		const b = await readJson(req);
		if (!str(b.code, 64) || !str(b.guestToken, 128) || !validMode(b.mode) || !validTip(b.tip ?? { kind: 'none' })) {
			throw new BadRequest();
		}
		if (b.receiptEmail !== undefined && (!str(b.receiptEmail, 254) || !EMAIL_RE.test(b.receiptEmail as string))) {
			throw new BadRequest();
		}
		if (!deps.stripe) return json(req, { error: 'payments_not_configured' }, 503);
		await sweepExpired(deps).catch(() => undefined); // free items held by abandoned payments
		const begin = (await deps.rpc('svc_begin_payment', {
			p_code: b.code,
			p_guest_token: b.guestToken,
			p_mode: b.mode,
			p_tip: b.tip ?? { kind: 'none' },
			p_round_up: b.roundUp === true,
		})) as Obj;
		const paymentId = begin.paymentId as string;
		const connect = begin.paymentMode === 'connect';
		const account = connect ? (begin.stripeAccountId as string) : null;
		const amount = (begin.amountCents as number) + (begin.tipCents as number);
		let pi: Obj;
		try {
			if (begin.paymentIntentId) {
				pi = await deps.stripe({ method: 'GET', path: `/v1/payment_intents/${begin.paymentIntentId}`, account });
			} else {
				pi = await deps.stripe({
					method: 'POST',
					path: '/v1/payment_intents',
					account,
					// one PaymentIntent per payment row, however often the guest taps "Pay"
					idempotencyKey: `pi-${paymentId}`,
					params: {
						amount,
						currency: 'eur',
						automatic_payment_methods: { enabled: true },
						application_fee_amount: connect && (begin.feeCents as number) > 0 ? begin.feeCents : undefined,
						receipt_email: b.receiptEmail,
						description: `Table bill · ${String(begin.restaurantName).slice(0, 60)}`,
						metadata: {
							app: 'tablesplit',
							payment_id: paymentId,
							bill_id: begin.billId,
							restaurant_id: begin.restaurantId,
							mode: begin.paymentMode,
						},
					},
				});
				await deps.rpc('svc_attach_payment_intent', { p_payment: paymentId, p_intent: pi.id, p_account: account });
			}
		} catch (e) {
			// release the locked items again so the guest can retry — but never a payment another request
			// may already be confirming (double tap); its lock simply expires
			if (!begin.existing) await deps.rpc('svc_expire_payment', { p_payment: paymentId }).catch(() => undefined);
			throw e;
		}
		return json(req, {
			paymentId,
			clientSecret: pi.client_secret,
			amountCents: begin.amountCents,
			tipCents: begin.tipCents,
			totalCents: amount,
			stripeAccount: account,
			paymentMode: begin.paymentMode,
		});
	} catch (e) {
		return errorResponse(req, e);
	}
};
