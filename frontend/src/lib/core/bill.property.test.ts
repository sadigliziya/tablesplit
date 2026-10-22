/**
 * Stateful property tests for the split engine. fast-check generates thousands of random bills and
 * random operation sequences (claims, shared claims, item and amount payments, settlements, staff
 * edits *during* payments, discounts, refunds, cash, lock expiry). After every step the money
 * invariants from the product spec are checked.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
	addItem,
	allUnits,
	availableCents,
	billTotal,
	claim,
	closeBill,
	reopenBill,
	emptyBill,
	expireLocks,
	join,
	LedgerError,
	openBalance,
	paidCents,
	quoteAmount,
	quoteItems,
	recordExternalItemPayment,
	recordExternalPayment,
	refund,
	reservedCents,
	setDiscount,
	settlePayment,
	startAmountPayment,
	startItemPayment,
	tipsCents,
	unclaim,
	updateItem,
	voidItem,
	type BillState
} from './bill.js';
import { MoneyError } from './money.js';
import { billMachine } from './state.js';
import type { TipChoice } from './tip.js';

const RATES = [0, 700, 1000, 1900, 2500];

const itemArb = fc.record({
	unitPriceCents: fc.oneof(
		{ weight: 9, arbitrary: fc.integer({ min: 0, max: 20_000 }) },
		{ weight: 1, arbitrary: fc.integer({ min: 0, max: 10_000_000 }) }
	),
	qty: fc.integer({ min: 1, max: 4 }),
	vatRateBps: fc.constantFrom(...RATES)
});

const tipArb: fc.Arbitrary<TipChoice> = fc.oneof(
	fc.constant<TipChoice>({ kind: 'none' }),
	fc.constantFrom(500, 1000, 1500).map<TipChoice>((bps) => ({ kind: 'percent', bps })),
	fc.integer({ min: 0, max: 3_000 }).map<TipChoice>((cents) => ({ kind: 'amount', cents }))
);

const opArb = fc.oneof(
	{
		weight: 6,
		arbitrary: fc.record({
			t: fc.constant('claim' as const),
			g: fc.nat(5),
			i: fc.nat(9),
			u: fc.nat(3),
			shared: fc.boolean()
		})
	},
	{
		weight: 1,
		arbitrary: fc.record({
			t: fc.constant('unclaim' as const),
			g: fc.nat(5),
			i: fc.nat(9),
			u: fc.nat(3)
		})
	},
	{
		weight: 3,
		arbitrary: fc.record({
			t: fc.constant('payItems' as const),
			g: fc.nat(5),
			tip: tipArb,
			roundUp: fc.boolean()
		})
	},
	{
		weight: 2,
		arbitrary: fc.record({
			t: fc.constant('payAmount' as const),
			g: fc.nat(5),
			mode: fc.oneof(
				fc.record({ kind: fc.constant('even' as const), ways: fc.integer({ min: 1, max: 6 }) }),
				fc.record({
					kind: fc.constant('custom' as const),
					cents: fc.integer({ min: 1, max: 30_000 })
				}),
				fc.record({ kind: fc.constant('rest' as const) })
			),
			tip: tipArb
		})
	},
	{
		weight: 5,
		arbitrary: fc.record({
			t: fc.constant('settle' as const),
			any: fc.boolean(),
			k: fc.nat(10),
			outcome: fc.constantFrom(
				'succeeded' as const,
				'succeeded' as const,
				'failed' as const,
				'canceled' as const
			)
		})
	},
	{ weight: 1, arbitrary: fc.record({ t: fc.constant('add' as const), item: itemArb }) },
	{ weight: 1, arbitrary: fc.record({ t: fc.constant('void' as const), i: fc.nat(9) }) },
	{
		weight: 1,
		arbitrary: fc.record({
			t: fc.constant('update' as const),
			i: fc.nat(9),
			price: fc.integer({ min: 0, max: 20_000 })
		})
	},
	{
		weight: 1,
		arbitrary: fc.record({
			t: fc.constant('discount' as const),
			cents: fc.integer({ min: 0, max: 5_000 })
		})
	},
	{
		weight: 1,
		arbitrary: fc.record({
			t: fc.constant('refund' as const),
			k: fc.nat(10),
			cents: fc.integer({ min: 0, max: 20_000 }),
			tip: fc.integer({ min: 0, max: 500 })
		})
	},
	{
		weight: 1,
		arbitrary: fc.record({
			t: fc.constant('cash' as const),
			cents: fc.integer({ min: 1, max: 20_000 })
		})
	},
	{
		weight: 1,
		arbitrary: fc.record({ t: fc.constant('cashItems' as const), i: fc.nat(9), u: fc.nat(3) })
	},
	{ weight: 1, arbitrary: fc.record({ t: fc.constant('expire' as const) }) },
	{ weight: 1, arbitrary: fc.record({ t: fc.constant('close' as const) }) },
	{ weight: 1, arbitrary: fc.record({ t: fc.constant('reopen' as const) }) }
);

type OpValue = typeof opArb extends fc.Arbitrary<infer T> ? T : never;

let seq = 0;
let runsWithPayments = 0;
const pid = () => `p${++seq}`;

function apply(s: BillState, op: OpValue, now: number): BillState {
	const item = (i: number) => s.items[i % Math.max(1, s.items.length)];
	const guest = (g: number) => `g${g}`;
	const pending = s.payments.filter((p) => p.status === 'pending');
	const settled = s.payments.filter(
		(p) => p.status === 'succeeded' || p.status === 'partially_refunded'
	);
	switch (op.t) {
		case 'claim': {
			const it = item(op.i);
			return it ? claim(join(s, guest(op.g)), guest(op.g), it.id, op.u % it.qty, op.shared) : s;
		}
		case 'unclaim': {
			const it = item(op.i);
			return it ? unclaim(s, guest(op.g), it.id, op.u % it.qty) : s;
		}
		case 'payItems':
			return startItemPayment(s, guest(op.g), pid(), op.tip, op.roundUp, now).state;
		case 'payAmount':
			return startAmountPayment(s, guest(op.g), pid(), op.mode, op.tip, false, now).state;
		case 'settle': {
			// Webhooks may also arrive late (after expiry/cancel) or out of order.
			const pool = op.any ? s.payments : pending;
			return pool.length ? settlePayment(s, pool[op.k % pool.length].id, op.outcome) : s;
		}
		case 'add':
			return addItem(s, { id: `i${s.items.length}`, name: 'x', ...op.item });
		case 'void': {
			const it = item(op.i);
			return it ? voidItem(s, it.id) : s;
		}
		case 'update': {
			const it = item(op.i);
			return it ? updateItem(s, it.id, { unitPriceCents: op.price }) : s;
		}
		case 'discount':
			return setDiscount(s, op.cents);
		case 'refund': {
			if (!settled.length) return s;
			const p = settled[op.k % settled.length];
			return refund(
				s,
				p.id,
				Math.min(op.cents, p.amountCents - p.refundedCents),
				Math.min(op.tip, p.tipCents - p.refundedTipCents)
			);
		}
		case 'cash':
			return recordExternalPayment(s, pid(), op.cents, 'cash', now);
		case 'cashItems': {
			const it = item(op.i);
			return it
				? recordExternalItemPayment(
						s,
						pid(),
						[{ itemId: it.id, unit: op.u % it.qty }],
						'terminal',
						now
					)
				: s;
		}
		case 'expire':
			return expireLocks(s, now, 5);
		case 'close':
			return closeBill(s);
		case 'reopen':
			return reopenBill(s);
	}
}

/** Per-rate bill amount computed independently of the engine's helpers. */
function oracleByRate(s: BillState): Map<number, number> {
	const m = new Map<number, number>();
	for (const i of s.items)
		if (!i.voided) m.set(i.vatRateBps, (m.get(i.vatRateBps) ?? 0) + i.unitPriceCents * i.qty);
	for (const d of s.discountByRate) m.set(d.rateBps, (m.get(d.rateBps) ?? 0) - d.cents);
	return m;
}

function checkInvariants(s: BillState, settledAll = false) {
	const total = billTotal(s);
	// Independent oracle for the total: items − discount − refunds.
	const refunds = s.payments
		.filter((p) => ['succeeded', 'partially_refunded', 'refunded'].includes(p.status))
		.reduce((a, p) => a + p.refundedCents, 0);
	const oracleBase = [...oracleByRate(s).values()].reduce((a, b) => a + b, 0);
	expect(total).toBe(oracleBase - refunds);
	expect(s.discountByRate.reduce((a, d) => a + d.cents, 0)).toBe(s.discountCents);
	// Per-rate VAT reconciliation: payments never take more than a rate holds; when everything is
	// settled and paid they match the bill exactly.
	const consumed = new Map<number, number>();
	for (const p of s.payments)
		if (!['failed', 'canceled'].includes(p.status))
			for (const l of p.vat) consumed.set(l.rateBps, (consumed.get(l.rateBps) ?? 0) + l.grossCents);
	for (const [rate, c] of consumed) expect(c).toBeLessThanOrEqual(oracleByRate(s).get(rate) ?? 0);
	if (settledAll && openBalance(s) === 0)
		for (const [rate, base] of oracleByRate(s)) expect(consumed.get(rate) ?? 0).toBe(base);
	const paid = paidCents(s);
	const reserved = reservedCents(s);
	// Sum of all payments plus the open balance is exactly the bill total, and never over-collected.
	const sumPayments = s.payments
		.filter((p) => ['succeeded', 'partially_refunded', 'refunded'].includes(p.status))
		.reduce((a, p) => a + p.amountCents - p.refundedCents, 0);
	expect(sumPayments + openBalance(s)).toBe(total);
	expect(openBalance(s)).toBeGreaterThanOrEqual(0);
	expect(paid + reserved).toBeLessThanOrEqual(total);
	expect(availableCents(s)).toBeGreaterThanOrEqual(0);

	for (const u of allUnits(s)) {
		// No unit is ever paid twice: locked shares never exceed its price.
		expect(u.coveredCents).toBeLessThanOrEqual(u.priceCents);
		expect(u.openCents).toBeGreaterThanOrEqual(0);
		const guests = u.claims.map((c) => c.guestId);
		expect(new Set(guests).size).toBe(guests.length);
		// Equal split: shares differ by at most one cent and sum to the open amount.
		if (u.shares.length) {
			const cents = u.shares.map((x) => x.cents);
			expect(Math.max(...cents) - Math.min(...cents)).toBeLessThanOrEqual(1);
			expect(cents.reduce((a, b) => a + b, 0)).toBe(u.openCents);
		}
	}
	for (const c of s.claims) {
		if (c.status === 'claimed') continue;
		const p = s.payments.find((x) => x.id === c.paymentId);
		expect(p).toBeDefined();
		expect(['pending', 'succeeded', 'partially_refunded', 'refunded']).toContain(p!.status);
	}
	for (const p of s.payments) {
		expect(Number.isSafeInteger(p.amountCents) && p.amountCents > 0).toBe(true);
		expect(p.tipCents).toBeGreaterThanOrEqual(0);
		// VAT breakdown sums exactly to the paid portion of the bill.
		expect(p.vat.reduce((a, l) => a + l.grossCents, 0)).toBe(p.amountCents);
		for (const l of p.vat) expect(l.netCents + l.vatCents).toBe(l.grossCents);
		if (p.kind === 'items') {
			const charged = s.claims
				.filter((c) => c.paymentId === p.id)
				.reduce((a, c) => a + (c.chargedCents ?? 0), 0);
			if (p.status !== 'failed' && p.status !== 'canceled') expect(charged).toBe(p.amountCents);
		}
	}
}

function seedBill(
	items: fc.Arbitrary<{ unitPriceCents: number; qty: number; vatRateBps: number }[]>
) {
	return items.map((list) =>
		list.reduce((s, it, i) => addItem(s, { id: `i${i}`, name: `Item ${i}`, ...it }), emptyBill('b'))
	);
}

describe('split engine (property-based)', () => {
	it('keeps every money invariant over random bills and operation sequences', () => {
		fc.assert(
			fc.property(
				seedBill(fc.array(itemArb, { minLength: 1, maxLength: 8 })),
				fc.array(opArb, { minLength: 1, maxLength: 60 }),
				(bill, ops) => {
					let s = bill;
					let now = 0;
					checkInvariants(s);
					for (const op of ops) {
						now += 1;
						const before = s.status;
						try {
							s = apply(s, op, now);
						} catch (e) {
							// Rejections are fine; anything else is a bug.
							if (!(e instanceof LedgerError || e instanceof MoneyError)) throw e;
						}
						if (s.status !== before) expect(billMachine.can(before, s.status)).toBe(true);
						checkInvariants(s);
					}
					// Settle everything, then the rest can always be paid to exactly zero.
					for (const p of s.payments.filter((x) => x.status === 'pending'))
						s = settlePayment(s, p.id, 'succeeded');
					if (availableCents(s) > 0) {
						s = settlePayment(
							startAmountPayment(s, null, pid(), { kind: 'rest' }).state,
							`p${seq}`,
							'succeeded'
						);
					}
					checkInvariants(s, true);
					expect(openBalance(s)).toBe(0);
					if (s.payments.some((p) => p.status !== 'failed' && p.status !== 'canceled'))
						runsWithPayments++;
					if (s.status !== 'voided') expect(closeBill(s).status).toBe('closed');
				}
			),
			{ numRuns: 2500 }
		);
		// Guard against a vacuous pass where every payment is rejected.
		expect(runsWithPayments).toBeGreaterThan(2000);
	});

	it('the tip never changes the item balance', () => {
		fc.assert(
			fc.property(
				seedBill(fc.array(itemArb, { minLength: 1, maxLength: 6 })),
				fc.array(fc.tuple(fc.nat(9), fc.nat(3)), { minLength: 1, maxLength: 10 }),
				tipArb,
				tipArb,
				(bill, picks, tipA, tipB) => {
					let s = join(bill, 'g0');
					for (const [i, u] of picks) {
						const it = s.items[i % s.items.length];
						try {
							s = claim(s, 'g0', it.id, u % it.qty, false);
						} catch (e) {
							if (!(e instanceof LedgerError)) throw e;
						}
					}
					let a: ReturnType<typeof quoteItems>, b: ReturnType<typeof quoteItems>;
					try {
						a = quoteItems(s, 'g0', tipA);
						b = quoteItems(s, 'g0', tipB, true);
					} catch (e) {
						if (e instanceof LedgerError || e instanceof MoneyError) return;
						throw e;
					}
					expect(a.subtotalCents).toBe(b.subtotalCents);
					const sa = settlePayment(startItemPayment(s, 'g0', 'pa', tipA).state, 'pa', 'succeeded');
					const sb = settlePayment(
						startItemPayment(s, 'g0', 'pb', tipB, true).state,
						'pb',
						'succeeded'
					);
					expect(openBalance(sa)).toBe(openBalance(sb));
					expect(paidCents(sa)).toBe(paidCents(sb));
					expect(tipsCents(sa)).toBe(a.tipCents);
				}
			),
			{ numRuns: 2000 }
		);
	});

	it('an edit during payment never produces a negative or over-collected balance', () => {
		fc.assert(
			fc.property(
				seedBill(fc.array(itemArb, { minLength: 2, maxLength: 6 })),
				fc.integer({ min: 1, max: 30_000 }),
				fc.integer({ min: 0, max: 30_000 }),
				fc.integer({ min: 0, max: 20_000 }),
				(bill, pay, discount, price) => {
					let s = bill;
					try {
						s = startAmountPayment(s, null, 'pp', { kind: 'custom', cents: pay }).state;
					} catch (e) {
						if (!(e instanceof LedgerError)) throw e;
						return;
					}
					for (const edit of [
						(x: BillState) => setDiscount(x, discount),
						(x: BillState) => voidItem(x, 'i0'),
						(x: BillState) => updateItem(x, 'i1', { unitPriceCents: price })
					]) {
						try {
							s = edit(s);
						} catch (e) {
							if (!(e instanceof LedgerError || e instanceof MoneyError)) throw e;
						}
						checkInvariants(s);
					}
					s = settlePayment(s, 'pp', 'succeeded');
					checkInvariants(s);
				}
			),
			{ numRuns: 2000 }
		);
	});
});

describe('split engine (examples)', () => {
	const base = () =>
		[
			{ id: 'pizza', name: 'Pizza', unitPriceCents: 1500, qty: 1, vatRateBps: 1900 },
			{ id: 'beer', name: 'Beer', unitPriceCents: 450, qty: 3, vatRateBps: 1900 },
			{ id: 'water', name: 'Water', unitPriceCents: 300, qty: 1, vatRateBps: 700 }
		].reduce((s, it) => addItem(s, it), join(join(join(emptyBill('b'), 'anna'), 'ben'), 'cem'));

	it('splits a shared pizza with the remainder going to the earlier guest', () => {
		let s = claim(base(), 'anna', 'pizza', 0, true);
		s = claim(s, 'ben', 'pizza', 0, true);
		s = claim(s, 'cem', 'pizza', 0, true);
		expect(quoteItems(s, 'anna').subtotalCents).toBe(500);
		s = claim(s, 'anna', 'beer', 0, false);
		expect(quoteItems(s, 'anna').subtotalCents).toBe(950);
	});

	it('prevents two guests from claiming the same exclusive unit', () => {
		const s = claim(base(), 'anna', 'water', 0, false);
		expect(() => claim(s, 'ben', 'water', 0, false)).toThrow('unit_taken');
		expect(() => claim(s, 'ben', 'water', 0, true)).toThrow('unit_taken');
		const shared = claim(base(), 'anna', 'pizza', 0, true);
		expect(() => claim(shared, 'ben', 'pizza', 0, false)).toThrow('unit_taken');
	});

	it('a later joiner never makes an earlier payer over-pay', () => {
		let s = claim(base(), 'anna', 'pizza', 0, true);
		s = claim(s, 'ben', 'pizza', 0, true);
		s = settlePayment(startItemPayment(s, 'anna', 'p1').state, 'p1', 'succeeded');
		s = claim(s, 'cem', 'pizza', 0, true);
		expect(quoteItems(s, 'ben').subtotalCents).toBe(375);
		expect(quoteItems(s, 'cem').subtotalCents).toBe(375);
	});

	it('flags a success that arrives after the lock expired instead of counting it', () => {
		let s = claim(base(), 'anna', 'pizza', 0, false);
		s = startItemPayment(s, 'anna', 'p1', { kind: 'none' }, false, 0).state;
		s = expireLocks(s, 10_000, 1_000);
		s = claim(s, 'ben', 'pizza', 0, false);
		s = settlePayment(startItemPayment(s, 'ben', 'p2').state, 'p2', 'succeeded');
		s = settlePayment(s, 'p1', 'succeeded');
		expect(s.payments.find((p) => p.id === 'p1')?.lateSuccess).toBe(true);
		expect(paidCents(s)).toBe(1500);
	});

	it('keeps per-rate VAT exact when amount and item payments mix', () => {
		let s = [
			{ id: 'food', name: 'Food', unitPriceCents: 1000, qty: 1, vatRateBps: 700 },
			{ id: 'drink', name: 'Drink', unitPriceCents: 1000, qty: 1, vatRateBps: 1900 }
		].reduce((x, it) => addItem(x, it), join(join(emptyBill('b'), 'a'), 'b'));
		s = settlePayment(
			startAmountPayment(s, 'a', 'p1', { kind: 'custom', cents: 1000 }).state,
			'p1',
			'succeeded'
		);
		s = claim(s, 'b', 'drink', 0, false);
		s = settlePayment(startItemPayment(s, 'b', 'p2').state, 'p2', 'succeeded');
		expect(openBalance(s)).toBe(0);
		const per = new Map<number, number>();
		for (const p of s.payments)
			for (const l of p.vat) per.set(l.rateBps, (per.get(l.rateBps) ?? 0) + l.grossCents);
		expect(per.get(700)).toBe(1000);
		expect(per.get(1900)).toBe(1000);
	});

	it('releases items when a payment fails', () => {
		let s = claim(base(), 'anna', 'pizza', 0, false);
		s = startItemPayment(s, 'anna', 'p1').state;
		expect(() => claim(s, 'ben', 'pizza', 0, false)).toThrow('unit_taken');
		s = settlePayment(s, 'p1', 'failed');
		expect(claim(s, 'ben', 'pizza', 0, false).claims).toHaveLength(1);
	});

	it('refuses to void a paid item silently', () => {
		let s = claim(base(), 'anna', 'pizza', 0, false);
		s = settlePayment(startItemPayment(s, 'anna', 'p1').state, 'p1', 'succeeded');
		expect(() => voidItem(s, 'pizza')).toThrow('item_has_payments');
		const before = openBalance(s);
		s = refund(s, 'p1', 1500);
		// A refund comps the item: total and paid drop together, the open balance is unchanged.
		expect(openBalance(s)).toBe(before);
		expect(billTotal(s)).toBe(1650);
		expect(() => voidItem(s, 'pizza')).toThrow('item_has_payments');
	});

	it('splits evenly so the last payer pays exactly the rest', () => {
		let s = base(); // 1500 + 1350 + 300 = 3150
		const q1 = quoteAmount(s, { kind: 'even', ways: 4 });
		expect(q1.subtotalCents).toBe(788);
		s = settlePayment(
			startAmountPayment(s, 'anna', 'p1', { kind: 'even', ways: 4 }).state,
			'p1',
			'succeeded'
		);
		s = settlePayment(
			startAmountPayment(s, 'ben', 'p2', { kind: 'even', ways: 3 }).state,
			'p2',
			'succeeded'
		);
		s = settlePayment(
			startAmountPayment(s, 'cem', 'p3', { kind: 'even', ways: 2 }).state,
			'p3',
			'succeeded'
		);
		s = settlePayment(startAmountPayment(s, null, 'p4', { kind: 'rest' }).state, 'p4', 'succeeded');
		expect(openBalance(s)).toBe(0);
		expect(s.status).toBe('paid');
	});
});
