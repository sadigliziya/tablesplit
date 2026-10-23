import {
	assertCents,
	billTotalCents,
	type PosAdapter,
	type PosBill,
	type PosPayment
} from './adapter.js';

const MENU = [
	{ name: 'Pizza Margherita', unitPriceCents: 1250, vatRateBps: 1900 },
	{ name: 'Spaghetti Carbonara', unitPriceCents: 1450, vatRateBps: 1900 },
	{ name: 'Tiramisù', unitPriceCents: 790, vatRateBps: 1900 },
	{ name: 'Aperol Spritz', unitPriceCents: 750, vatRateBps: 1900 },
	{ name: 'Acqua Minerale', unitPriceCents: 590, vatRateBps: 1900 }
];

/**
 * A simulated POS: tables get bills, waiters add items over time (`tick`), payments reported via
 * `markPaid` are booked and the bill closes when fully paid. Deterministic with an injected `rand`.
 */
export class MockPosAdapter implements PosAdapter {
	readonly kind = 'mock';
	private bills = new Map<string, PosBill>();
	private listeners = new Map<string, Set<(b: PosBill | null) => void>>();
	private booked = new Set<string>();
	private seq = 0;

	constructor(private rand: () => number = Math.random) {}

	async getOpenBill(tableRef: string): Promise<PosBill | null> {
		const b = this.bills.get(tableRef);
		return b && b.status === 'open' ? structuredClone(b) : null;
	}

	onBillChanged(tableRef: string, cb: (bill: PosBill | null) => void): () => void {
		const set = this.listeners.get(tableRef) ?? new Set();
		set.add(cb);
		this.listeners.set(tableRef, set);
		return () => set.delete(cb);
	}

	async markPaid(billRef: string, payments: PosPayment[]): Promise<void> {
		for (const p of payments) {
			assertCents(p.amountCents, 'amountCents');
			assertCents(p.tipCents, 'tipCents');
		}
		// retries (also after the bill closed) and duplicates within one batch are no-ops
		const refs = new Set<string>();
		const fresh = payments.filter(
			(p) => !this.booked.has(p.paymentRef) && !refs.has(p.paymentRef) && refs.add(p.paymentRef)
		);
		if (!fresh.length) return;
		const b = [...this.bills.values()].find((x) => x.ref === billRef);
		if (!b || b.status !== 'open') throw new Error('bill_not_open');
		const amount = fresh.reduce((s, p) => s + p.amountCents, 0);
		if (b.paidCents + amount > billTotalCents(b)) throw new Error('amount_exceeds_open');
		fresh.forEach((p) => this.booked.add(p.paymentRef));
		b.paidCents += amount;
		if (b.paidCents === billTotalCents(b)) b.status = 'closed';
		this.change(b);
	}

	/** Opens a bill on a table (or adds to it), like a waiter typing an order into the POS. */
	order(tableRef: string, menuIndex: number, qty = 1): PosBill {
		let b = this.bills.get(tableRef);
		if (!b || b.status !== 'open') {
			b = {
				ref: `bill-${++this.seq}`,
				tableRef,
				items: [],
				discountCents: 0,
				paidCents: 0,
				status: 'open',
				version: 0
			};
			this.bills.set(tableRef, b);
		}
		const m = MENU[menuIndex % MENU.length];
		b.items.push({ ref: `line-${++this.seq}`, qty, ...m });
		this.change(b);
		return structuredClone(b);
	}

	/** One simulated step: a random open table gets another random item. */
	tick(tables: string[]) {
		const t = tables[Math.floor(this.rand() * tables.length)];
		this.order(t, Math.floor(this.rand() * MENU.length));
	}

	private change(b: PosBill) {
		b.version += 1;
		const snapshot = b.status === 'open' ? structuredClone(b) : null;
		this.listeners.get(b.tableRef)?.forEach((cb) => cb(snapshot));
	}
}
