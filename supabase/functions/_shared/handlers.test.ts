// Deno tests for the Edge Function handlers with recorded Stripe fixtures (real test-mode events,
// captured from the platform sandbox) and in-memory fakes for the database RPCs and Stripe API.
// Run: deno test -A supabase/functions
import { assert, assertEquals } from '@std/assert';
import { connectOnboarding, createPayment, type Deps, refund, stripeWebhook } from './handlers.ts';
import { signPayload, verifyStripeSignature } from './signature.ts';
import type { StripeRequest } from './stripe.ts';

const SECRET = 'whsec_test_fixture_secret';
const CONNECT_SECRET = 'whsec_test_fixture_secret_connect';
const fixture = (name: string) => Deno.readTextFileSync(new URL(`./fixtures/${name}.json`, import.meta.url));

type Call = { fn: string; args: Record<string, unknown>; jwt?: string };

function fakes(rpcImpl: (fn: string, args: Record<string, unknown>) => unknown = () => null) {
	const rpcCalls: Call[] = [];
	const stripeCalls: StripeRequest[] = [];
	const deps: Deps = {
		rpc: (fn, args, jwt) => {
			rpcCalls.push({ fn, args, jwt });
			return Promise.resolve(rpcImpl(fn, args));
		},
		stripe: (req) => {
			stripeCalls.push(req);
			if (req.path === '/v1/payment_intents' && req.method === 'POST') {
				return Promise.resolve({ id: 'pi_new', client_secret: 'pi_new_secret_x' });
			}
			if (req.path.startsWith('/v1/payment_intents/') && req.method === 'GET') {
				return Promise.resolve({ id: req.path.split('/')[3], client_secret: 'pi_existing_secret_x' });
			}
			if (req.path === '/v1/refunds') return Promise.resolve({ id: 're_1', status: 'succeeded' });
			return Promise.resolve({});
		},
		webhookSecrets: { platform: SECRET, connect: CONNECT_SECRET },
		appUrl: 'https://tablesplit-app.vercel.app',
		getUser: (jwt) => Promise.resolve(jwt === 'owner-jwt' ? { id: 'user-1', email: 'o@example.test' } : null),
	};
	return { deps, rpcCalls, stripeCalls };
}

async function webhookRequest(payload: string, secret = SECRET, source = 'platform', t?: number) {
	return new Request(`https://x.supabase.co/functions/v1/stripe-webhook?source=${source}`, {
		method: 'POST',
		headers: { 'Stripe-Signature': await signPayload(payload, secret, t) },
		body: payload,
	});
}

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
	new Request(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', ...headers },
		body: JSON.stringify(body),
	});

// ---------------------------------------------------------------- signatures

Deno.test('signature: valid, tampered, wrong secret, stale timestamp', async () => {
	const payload = fixture('payment_intent_succeeded');
	const header = await signPayload(payload, SECRET);
	assert(await verifyStripeSignature(payload, header, SECRET));
	assert(!(await verifyStripeSignature(payload + ' ', header, SECRET)));
	assert(!(await verifyStripeSignature(payload, header, 'whsec_other')));
	const old = await signPayload(payload, SECRET, Math.floor(Date.now() / 1000) - 3600);
	assert(!(await verifyStripeSignature(payload, old, SECRET)));
	assert(!(await verifyStripeSignature(payload, null, SECRET)));
});

Deno.test('webhook: invalid signature is rejected before touching the database', async () => {
	const { deps, rpcCalls } = fakes();
	const payload = fixture('payment_intent_succeeded');
	const res = await stripeWebhook(await webhookRequest(payload, 'whsec_wrong'), deps);
	assertEquals(res.status, 400);
	assertEquals(rpcCalls.length, 0);
});

// ---------------------------------------------------------------- settlement, replay, duplicates

Deno.test('webhook: payment_intent.succeeded settles the payment (recorded event)', async () => {
	const seen = new Set<string>();
	const { deps, rpcCalls } = fakes((fn, a) => {
		if (fn === 'svc_record_event') {
			return seen.has(a.p_event_id as string) ? false : (seen.add(a.p_event_id as string), true);
		}
		if (fn === 'svc_settle_intent') return { result: 'ok', status: 'succeeded', lateSuccess: false };
		if (fn === 'svc_expired_intents') return [];
	});
	const payload = fixture('payment_intent_succeeded');
	const event = JSON.parse(payload);
	const res = await stripeWebhook(await webhookRequest(payload), deps);
	assertEquals(res.status, 200);
	const settle = rpcCalls.find((c) => c.fn === 'svc_settle_intent')!;
	assertEquals(settle.args, { p_intent: event.data.object.id, p_outcome: 'succeeded', p_account: null });
	// replay of the same event id: acknowledged, not processed again
	const replay = await stripeWebhook(await webhookRequest(payload), deps);
	assertEquals((await replay.json()).duplicate, true);
	assertEquals(rpcCalls.filter((c) => c.fn === 'svc_settle_intent').length, 1);
});

Deno.test('webhook: out-of-order late success after release is refunded in full', async () => {
	const { deps, stripeCalls } = fakes((fn) => {
		if (fn === 'svc_record_event') return true;
		if (fn === 'svc_settle_intent') return { result: 'ok', status: 'canceled', lateSuccess: true };
		if (fn === 'svc_expired_intents') return [];
	});
	const payload = fixture('payment_intent_succeeded');
	const pi = JSON.parse(payload).data.object.id;
	const res = await stripeWebhook(await webhookRequest(payload), deps);
	assertEquals((await res.json()).result, 'late_success_refunded');
	const r = stripeCalls.find((c) => c.path === '/v1/refunds')!;
	assertEquals(r.idempotencyKey, `late-${pi}`);
	assertEquals((r.params as Record<string, unknown>).payment_intent, pi);
	assertEquals((r.params as Record<string, unknown>).amount, undefined); // full refund
});

Deno.test('webhook: payment_failed releases items and cancels the PaymentIntent', async () => {
	const { deps, rpcCalls, stripeCalls } = fakes((fn) => {
		if (fn === 'svc_record_event') return true;
		if (fn === 'svc_settle_intent') return { result: 'ok', status: 'failed' };
		if (fn === 'svc_expired_intents') return [];
	});
	const payload = fixture('payment_intent_payment_failed');
	const pi = JSON.parse(payload).data.object.id;
	await stripeWebhook(await webhookRequest(payload), deps);
	assertEquals(rpcCalls.find((c) => c.fn === 'svc_settle_intent')!.args.p_outcome, 'failed');
	assert(stripeCalls.some((c) => c.path === `/v1/payment_intents/${pi}/cancel`));
});

Deno.test('webhook: charge.refunded reconciles the cumulative refunded amount (recorded event)', async () => {
	const { deps, rpcCalls } = fakes((fn) => {
		if (fn === 'svc_record_event') return true;
		if (fn === 'svc_reconcile_charge_refund') return { result: 'reconciled' };
		if (fn === 'svc_expired_intents') return [];
	});
	const payload = fixture('charge_refunded');
	const charge = JSON.parse(payload).data.object;
	await stripeWebhook(await webhookRequest(payload), deps);
	const c = rpcCalls.find((x) => x.fn === 'svc_reconcile_charge_refund')!;
	assertEquals(c.args, { p_intent: charge.payment_intent, p_account: null, p_total_refunded: charge.amount_refunded });
	assertEquals(charge.amount_refunded, 450);
});

Deno.test('webhook: processing error returns 500 and marks the event retryable', async () => {
	const { deps, rpcCalls } = fakes((fn) => {
		if (fn === 'svc_record_event') return true;
		if (fn === 'svc_settle_intent') throw new Error('deadlock detected');
	});
	const res = await stripeWebhook(await webhookRequest(fixture('payment_intent_canceled')), deps);
	assertEquals(res.status, 500);
	const r = rpcCalls.find((c) => c.fn === 'svc_event_result')!;
	assert(String(r.args.p_result).startsWith('error:'));
});

Deno.test('webhook: Connect events route by account and must arrive on the Connect endpoint', async () => {
	const { deps, rpcCalls } = fakes((fn) => {
		if (fn === 'svc_record_event') return true;
		if (fn === 'svc_settle_intent') return { result: 'ok' };
		if (fn === 'svc_expired_intents') return [];
	});
	// Derived fixture: the recorded platform event as Stripe delivers it for a connected account.
	const event = { ...JSON.parse(fixture('payment_intent_succeeded')), account: 'acct_restaurant1' };
	const payload = JSON.stringify(event);
	const wrong = await stripeWebhook(await webhookRequest(payload, SECRET, 'platform'), deps);
	assertEquals(wrong.status, 400);
	const badSecret = await stripeWebhook(await webhookRequest(payload, SECRET, 'connect'), deps);
	assertEquals(badSecret.status, 400);
	const ok = await stripeWebhook(await webhookRequest(payload, CONNECT_SECRET, 'connect'), deps);
	assertEquals(ok.status, 200);
	assertEquals(rpcCalls.find((c) => c.fn === 'svc_settle_intent')!.args.p_account, 'acct_restaurant1');
});

Deno.test('webhook: sweep cancels expired PaymentIntents before releasing their items', async () => {
	const { deps, rpcCalls, stripeCalls } = fakes((fn) => {
		if (fn === 'svc_record_event') return true;
		if (fn === 'svc_settle_intent') return { result: 'ok' };
		if (fn === 'svc_expired_intents') {
			return [{ payment_id: 'p9', payment_intent_id: 'pi_9', stripe_account_id: 'acct_r' }];
		}
	});
	await stripeWebhook(await webhookRequest(fixture('payment_intent_canceled')), deps);
	const cancel = stripeCalls.findIndex((c) => c.path === '/v1/payment_intents/pi_9/cancel');
	assert(cancel >= 0);
	assertEquals(stripeCalls[cancel].account, 'acct_r');
	assert(rpcCalls.some((c) => c.fn === 'svc_expire_payment' && c.args.p_payment === 'p9'));
});

// ---------------------------------------------------------------- create-payment

Deno.test('create-payment: amounts come from the database; direct charge with fee; double submit is idempotent', async () => {
	let existing = false;
	const { deps, stripeCalls, rpcCalls } = fakes((fn) => {
		if (fn === 'svc_begin_payment') {
			return {
				paymentId: 'pay_1',
				amountCents: 950,
				tipCents: 95,
				feeCents: 10,
				paymentMode: 'connect',
				stripeAccountId: 'acct_r',
				restaurantName: 'Resto',
				billId: 'b1',
				restaurantId: 'r1',
				paymentIntentId: existing ? 'pi_new' : null,
			};
		}
	});
	// a client-sent amount is simply ignored
	const body = {
		code: 'abc',
		guestToken: 'tok',
		mode: { kind: 'items' },
		tip: { kind: 'percent', bps: 1000 },
		amount: 1,
	};
	const res = await createPayment(post('https://x/create-payment', body), deps);
	const out = await res.json();
	assertEquals(res.status, 200);
	assertEquals(out.totalCents, 1045);
	const create = stripeCalls.find((c) => c.path === '/v1/payment_intents')!;
	assertEquals(create.account, 'acct_r');
	assertEquals(create.idempotencyKey, 'pi-pay_1');
	const p = create.params as Record<string, unknown>;
	assertEquals(p.amount, 1045);
	assertEquals(p.application_fee_amount, 10);
	assert(rpcCalls.some((c) => c.fn === 'svc_attach_payment_intent' && c.args.p_intent === 'pi_new'));
	// second tap: the database returns the same pending payment; no second PaymentIntent
	existing = true;
	const again = await (await createPayment(post('https://x/create-payment', body), deps)).json();
	assertEquals(again.clientSecret, 'pi_existing_secret_x');
	assertEquals(stripeCalls.filter((c) => c.path === '/v1/payment_intents').length, 1);
});

Deno.test('create-payment: rejects malformed input and releases items when Stripe fails', async () => {
	const { deps } = fakes();
	for (
		const bad of [{}, { code: 'a', guestToken: 't', mode: { kind: 'custom', cents: 1.5 } }, {
			code: 'a',
			guestToken: 't',
			mode: { kind: 'items', cents: 5 },
		}]
	) {
		assertEquals((await createPayment(post('https://x', bad), deps)).status, 400);
	}
	const f = fakes((fn) =>
		fn === 'svc_begin_payment'
			? { paymentId: 'pay_2', amountCents: 100, tipCents: 0, feeCents: 0, paymentMode: 'platform_only_test_mode' }
			: null
	);
	f.deps.stripe = () => Promise.reject(new Error('card_declined'));
	const res = await createPayment(post('https://x', { code: 'a', guestToken: 't', mode: { kind: 'rest' } }), f.deps);
	assertEquals(res.status, 500);
	assert(f.rpcCalls.some((c) => c.fn === 'svc_expire_payment' && c.args.p_payment === 'pay_2'));
});

// ---------------------------------------------------------------- refund and onboarding

Deno.test('refund: runs under the staff JWT, uses an idempotency key, refunds the application fee', async () => {
	const { deps, rpcCalls, stripeCalls } = fakes((fn) =>
		fn === 'request_refund'
			? {
				refundId: 'rf_1',
				status: 'pending',
				method: 'card',
				paymentIntentId: 'pi_1',
				stripeAccountId: 'acct_r',
				amountCents: 450,
				tipCents: 0,
			}
			: null
	);
	const res = await refund(
		post('https://x', { paymentId: 'p1', amountCents: 450 }, { Authorization: 'Bearer owner-jwt' }),
		deps,
	);
	assertEquals(res.status, 200);
	assertEquals(rpcCalls[0].jwt, 'owner-jwt');
	const r = stripeCalls.find((c) => c.path === '/v1/refunds')!;
	assertEquals(r.idempotencyKey, 'refund-rf_1');
	assertEquals((r.params as Record<string, unknown>).refund_application_fee, true);
	assert(rpcCalls.some((c) => c.fn === 'svc_complete_refund' && c.args.p_status === 'succeeded'));
	const anon = await refund(post('https://x', { paymentId: 'p1', amountCents: 450 }), deps);
	assertEquals(anon.status, 401);
});

Deno.test('connect-onboarding: owner only; creates a v2 account once and returns a link', async () => {
	const { deps, stripeCalls } = fakes((fn) =>
		fn === 'svc_owner_restaurant' ? { id: 'r1', name: 'Resto', stripeAccountId: null, paymentMode: 'connect' } : null
	);
	deps.stripe = (req) => {
		stripeCalls.push(req);
		return Promise.resolve(
			req.path === '/v2/core/accounts' ? { id: 'acct_v2' } : { url: 'https://connect.stripe.com/x' },
		);
	};
	const res = await connectOnboarding(
		post('https://x', { restaurantId: 'r1', action: 'start' }, { Authorization: 'Bearer owner-jwt' }),
		deps,
	);
	assertEquals((await res.json()).url, 'https://connect.stripe.com/x');
	const acct = stripeCalls.find((c) => c.path === '/v2/core/accounts')!;
	assertEquals(acct.idempotencyKey, 'acct-r1');
	assertEquals((acct.params as Record<string, unknown>).dashboard, 'full');
	const link = stripeCalls.find((c) => c.path === '/v2/core/account_links')!;
	const ob = ((link.params as Record<string, unknown>).use_case as Record<string, Record<string, string>>)
		.account_onboarding;
	assertEquals(ob.return_url, 'https://tablesplit-app.vercel.app/dashboard/r1/setup?stripe=return');
	assertEquals(ob.refresh_url, 'https://tablesplit-app.vercel.app/dashboard/r1/setup?stripe=refresh');
	const denied = fakes(() => null);
	const r2 = await connectOnboarding(
		post('https://x', { restaurantId: 'r1', action: 'start' }, { Authorization: 'Bearer owner-jwt' }),
		denied.deps,
	);
	assertEquals(r2.status, 403);
});

Deno.test('refund: a timeout keeps the refund pending (no double refund on retry); a 4xx marks it failed', async () => {
	const { StripeError } = await import('./stripe.ts');
	const pending = {
		refundId: 'rf_2',
		status: 'pending',
		method: 'card',
		paymentIntentId: 'pi_1',
		stripeAccountId: null,
		amountCents: 100,
		tipCents: 0,
	};
	const timeout = fakes((fn) => (fn === 'request_refund' ? pending : null));
	timeout.deps.stripe = () => Promise.reject(new Error('connection reset'));
	const r1 = await (await refund(
		post('https://x', { paymentId: 'p1', amountCents: 100 }, { Authorization: 'Bearer owner-jwt' }),
		timeout.deps,
	)).json();
	assertEquals(r1.status, 'pending');
	assert(!timeout.rpcCalls.some((c) => c.fn === 'svc_complete_refund'));
	const rejected = fakes((fn) => (fn === 'request_refund' ? pending : null));
	rejected.deps.stripe = () => Promise.reject(new StripeError(400, 'charge_already_refunded', 'already refunded'));
	await refund(
		post('https://x', { paymentId: 'p1', amountCents: 100 }, { Authorization: 'Bearer owner-jwt' }),
		rejected.deps,
	);
	assert(rejected.rpcCalls.some((c) => c.fn === 'svc_complete_refund' && c.args.p_status === 'failed'));
});

Deno.test('webhook: late success on a Connect account also refunds the application fee', async () => {
	const { deps, stripeCalls } = fakes((fn) => {
		if (fn === 'svc_record_event') return true;
		if (fn === 'svc_settle_intent') return { result: 'ok', lateSuccess: true };
		if (fn === 'svc_expired_intents') return [];
	});
	const payload = JSON.stringify({ ...JSON.parse(fixture('payment_intent_succeeded')), account: 'acct_r' });
	await stripeWebhook(await webhookRequest(payload, CONNECT_SECRET, 'connect'), deps);
	const r = stripeCalls.find((c) => c.path === '/v1/refunds')!;
	assertEquals(r.account, 'acct_r');
	assertEquals((r.params as Record<string, unknown>).refund_application_fee, true);
});
