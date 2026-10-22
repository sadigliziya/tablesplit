// Local end-to-end money test: the real Edge Function handlers against the real Stripe test API and
// a local Postgres with all migrations (run scripts/db-test.sh first). Webhooks are delivered by
// fetching the real events from Stripe's events API and signing them with a local secret.
//
//   STRIPE_SECRET_KEY=sk_test_... deno run -A scripts/integration/stripe-local.ts
//
// Scenarios: (a) two guests claim different items and one shared item, both pay with a test card,
// the bill becomes paid and is closed; (b) a declined card releases the items; (c) a refund.
import postgres from 'npm:postgres@3.4.5';
import { connectOnboarding, createPayment, type Deps, refund, stripeWebhook } from '../../supabase/functions/_shared/handlers.ts';
import { signPayload } from '../../supabase/functions/_shared/signature.ts';
import { createStripeClient } from '../../supabase/functions/_shared/stripe.ts';

const key = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
if (!key.startsWith('sk_test_')) throw new Error('STRIPE_SECRET_KEY must be a test key');
const sql = postgres({ host: 'localhost', user: 'postgres', password: 'postgres', database: Deno.env.get('TEST_DB') ?? 'tablesplit_test', max: 1 });
const SECRET = 'whsec_test_fixture_secret';
const OWNER = '00000000-0000-0000-0000-0000000000c1';
const stripe = createStripeClient(key);

const SET_RETURNING = new Set(['svc_expired_intents', 'create_tables', 'report_payments']);

async function rpc(fn: string, args: Record<string, unknown>, jwt?: string): Promise<unknown> {
	const names = Object.keys(args);
	const isJson = (v: unknown) => typeof v === 'object' && v !== null;
	const argList = names.map((n, i) => `${n} => $${i + 1}${isJson(args[n]) ? '::jsonb' : ''}`).join(', ');
	// set-returning RPCs come back as a JSON array, like PostgREST returns them
	const call = SET_RETURNING.has(fn)
		? `select coalesce(jsonb_agg(t), '[]'::jsonb) as r from public.${fn}(${argList}) t`
		: `select public.${fn}(${argList}) as r`;
	return await sql.begin(async (tx) => {
		if (jwt) {
			await tx.unsafe(`set local role authenticated`);
			await tx.unsafe(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'authenticated', sub: jwt })]);
		} else {
			await tx.unsafe(`set local role service_role`);
		}
		const rows = await tx.unsafe(call, names.map((n) => args[n]) as never[]);
		return rows[0].r;
	});
}
async function asAnon(query: string, params: unknown[]) {
	return await sql.begin(async (tx) => {
		await tx.unsafe(`set local role anon`);
		return (await tx.unsafe(query, params as never[]))[0];
	});
}
async function asOwner(query: string, params: unknown[]) {
	return await sql.begin(async (tx) => {
		await tx.unsafe(`set local role authenticated`);
		await tx.unsafe(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'authenticated', sub: OWNER })]);
		return (await tx.unsafe(query, params as never[]))[0];
	});
}

const deps: Deps = {
	rpc,
	stripe,
	webhookSecrets: { platform: SECRET, connect: SECRET },
	appUrl: 'http://localhost:5173',
	getUser: (jwt) => Promise.resolve(jwt === OWNER ? { id: OWNER, email: 'owner-c@example.test' } : null)
};
const post = (body: unknown, jwt?: string) =>
	new Request('http://local/fn', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) }, body: JSON.stringify(body) });

/** Delivers every Stripe event about `pi` (oldest first) to the webhook handler. */
async function deliverEvents(pi: string, types: string[]) {
	for (let attempt = 0; attempt < 10; attempt++) {
		const list = (await stripe({ method: 'GET', path: '/v1/events', params: { limit: 50, types } })) as { data: Record<string, any>[] };
		const events = list.data
			.filter((e) => (e.data.object.payment_intent ?? e.data.object.id) === pi)
			.reverse();
		if (events.length) {
			for (const e of events) {
				const payload = JSON.stringify(e);
				const res = await stripeWebhook(
					new Request('http://local/stripe-webhook?source=platform', { method: 'POST', headers: { 'Stripe-Signature': await signPayload(payload, SECRET) }, body: payload }),
					deps
				);
				console.log(`  webhook ${e.type} → ${res.status} ${JSON.stringify(await res.json())}`);
			}
			return;
		}
		await new Promise((r) => setTimeout(r, 1500));
	}
	throw new Error(`no events for ${pi}`);
}

const check = (cond: boolean, label: string) => {
	if (!cond) throw new Error(`FAIL: ${label}`);
	console.log(`PASS ${label}`);
};

// ---------------------------------------------------------------- setup
await sql`insert into auth.users (id, email) values (${OWNER}, 'owner-c@example.test') on conflict do nothing`;
const rid = (await asOwner(`select public.create_restaurant('Integration Bistro') as id`, [])).id as string;
await rpc('svc_set_payment_mode', { p_restaurant: rid, p_mode: 'platform_only_test_mode' });
const table = await asOwner(`select id, code from public.create_tables($1, 'I', 1, 1)`, [rid]);
const bill = (await asOwner(`select public.open_bill($1) as id`, [table.id])).id as string;
const pasta = (await asOwner(`select public.add_bill_item($1, 'Pasta', 1400, 1, 1900) as id`, [bill])).id;
const salad = (await asOwner(`select public.add_bill_item($1, 'Salad', 900, 1, 1900) as id`, [bill])).id;
const wine = (await asOwner(`select public.add_bill_item($1, 'Wine bottle', 2800, 1, 1900) as id`, [bill])).id;
const water = (await asOwner(`select public.add_bill_item($1, 'Water', 400, 1, 700) as id`, [bill])).id;
const join = async (name: string) => ((await asAnon(`select public.join_table($1, $2) as j`, [table.code, name])).j as Record<string, string>).guestToken;
const anna = await join('Anna');
const ben = await join('Ben');
const claim = (tok: string, item: string, shared: boolean) => asAnon(`select public.claim_item($1, $2, $3, 0, $4)`, [table.code, tok, item, shared]);

// ---------------------------------------------------------------- (a) two guests, different + shared items, test card
console.log('(a) two guests pay their items with 4242 4242 4242 4242 (pm_card_visa)');
await claim(anna, pasta, false);
await claim(ben, salad, false);
await claim(anna, wine, true);
await claim(ben, wine, true);
const pay = async (tok: string, mode: unknown, tip: unknown, pm: string) => {
	const res = await createPayment(post({ code: table.code, guestToken: tok, mode, tip }), deps);
	const out = await res.json();
	if (res.status !== 200) throw new Error(`create-payment ${res.status} ${JSON.stringify(out)}`);
	const pi = String(out.clientSecret).split('_secret_')[0];
	try {
		await stripe({ method: 'POST', path: `/v1/payment_intents/${pi}/confirm`, params: { payment_method: pm, return_url: 'http://localhost:5173/return' } });
	} catch (e) {
		console.log(`  confirm declined: ${(e as Error).message}`);
	}
	return { pi, out };
};
const a1 = await pay(anna, { kind: 'items' }, { kind: 'percent', bps: 1000 }, 'pm_card_visa');
check(a1.out.amountCents === 1400 + 1400 && a1.out.tipCents === 280, 'Anna: pasta + half wine = 28.00, tip 2.80 computed server-side');
await deliverEvents(a1.pi, ['payment_intent.succeeded']);
const b1 = await pay(ben, { kind: 'items' }, { kind: 'none' }, 'pm_card_visa');
check(b1.out.amountCents === 900 + 1400, 'Ben: salad + half wine = 23.00');
await deliverEvents(b1.pi, ['payment_intent.succeeded']);
let m = (await sql`select * from app.bill_money(${bill})`)[0];
check(Number(m.paid) === 5100 && Number(m.total) === 5500, 'paid 51.00 of 55.00 (water still open)');

// ---------------------------------------------------------------- (b) declined card releases items
console.log('(b) declined card (4000 0000 0000 0002 = pm_card_chargeDeclined) releases the items');
await claim(anna, water, false);
const f1 = await pay(anna, { kind: 'items' }, { kind: 'none' }, 'pm_card_chargeDeclined');
await deliverEvents(f1.pi, ['payment_intent.payment_failed']);
const waterClaims = await sql`select count(*)::int as n from public.claims where item_id = ${water} and released_at is null`;
check(waterClaims[0].n === 0, 'water released after failed payment');
const pf = await sql`select status from public.payments where stripe_payment_intent_id = ${f1.pi}`;
check(pf[0].status === 'failed', 'payment marked failed');
const piState = (await stripe({ method: 'GET', path: `/v1/payment_intents/${f1.pi}` })) as Record<string, unknown>;
check(piState.status === 'canceled', 'failed PaymentIntent canceled at Stripe (cannot succeed later)');
// Ben pays the rest; staff closes the table
const r1 = await pay(ben, { kind: 'rest' }, { kind: 'none' }, 'pm_card_visa');
await deliverEvents(r1.pi, ['payment_intent.succeeded']);
m = (await sql`select * from app.bill_money(${bill})`)[0];
check(Number(m.paid) === Number(m.total), 'bill fully paid');
await asOwner(`select public.close_bill($1)`, [bill]);
const st = await sql`select status from public.bills where id = ${bill}`;
check(st[0].status === 'closed', 'table closed');
const floor = (await asOwner(`select public.dashboard_floor($1) as f`, [rid])).f as Record<string, any>[];
check(floor[0].bill.status === 'closed' && floor[0].bill.payers.length === 3, 'dashboard floor shows closed table with 3 payments');

// ---------------------------------------------------------------- (c) refund
console.log('(c) owner refunds 14.00 of Anna\'s payment');
const annaPay = (await sql`select id from public.payments where stripe_payment_intent_id = ${a1.pi}`)[0].id;
const rf = await refund(post({ paymentId: annaPay, amountCents: 1400, reason: 'pasta was cold' }, OWNER), deps);
const rfOut = await rf.json();
check(rf.status === 200 && rfOut.status === 'succeeded', 'Stripe refund succeeded');
await deliverEvents(a1.pi, ['charge.refunded']);
const ap = (await sql`select refunded_cents, status from public.payments where id = ${annaPay}`)[0];
check(Number(ap.refunded_cents) === 1400 && ap.status === 'partially_refunded', 'refund applied once (webhook reconciliation is a no-op)');
m = (await sql`select * from app.bill_money(${bill})`)[0];
check(Number(m.total) - Number(m.paid) === 0, 'open balance unchanged by refund');
const audit = await sql`select action from public.money_audit where bill_id = ${bill} order by id`;
check(audit.some((a) => a.action === 'refund_succeeded'), 'refund in append-only audit log');

// ---------------------------------------------------------------- Connect: v2 account + onboarding link
console.log('Connect: Accounts v2 creation and onboarding link for the restaurant');
const ob = await connectOnboarding(post({ restaurantId: rid, action: 'start' }, OWNER), deps);
const obOut = await ob.json();
check(ob.status === 200 && String(obOut.url).startsWith('https://connect.stripe.com/'), 'onboarding link created');
const status = await (await connectOnboarding(post({ restaurantId: rid, action: 'status' }, OWNER), deps)).json();
check(status.connected === true && status.chargesEnabled === false, 'account exists, charges not yet enabled (onboarding pending)');

await sql.end();
console.log('ALL INTEGRATION CHECKS PASSED');
