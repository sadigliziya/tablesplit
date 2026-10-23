/**
 * POS integration boundary (docs/ARCHITECTURE.md → "POS adapters"). Tablesplit reads the open bill
 * for a table from a POS and reports payments back. Amounts are integer cents throughout.
 *
 * - StandaloneAdapter: the bill lives in Tablesplit itself (the dashboard bill editor).
 * - MockPosAdapter: a simulated POS that changes bills over time, for tests and demos.
 * - A real adapter (a POS with a partner API) implements the same three methods; see ARCHITECTURE.md.
 */

export interface PosItem {
	/** The POS's own line id. */
	ref: string;
	name: string;
	unitPriceCents: number;
	qty: number;
	vatRateBps: number;
}

export interface PosBill {
	ref: string;
	tableRef: string;
	items: PosItem[];
	discountCents: number;
	paidCents: number;
	status: 'open' | 'closed';
	/** Increases on every change, so consumers can drop stale updates. */
	version: number;
}

export interface PosPayment {
	/** Tablesplit payment id, so a POS can de-duplicate retries. */
	paymentRef: string;
	method: 'card' | 'cash' | 'terminal';
	amountCents: number;
	tipCents: number;
}

export interface PosAdapter {
	readonly kind: string;
	getOpenBill(tableRef: string): Promise<PosBill | null>;
	/** Calls `cb` whenever the table's bill changes; returns an unsubscribe function. */
	onBillChanged(tableRef: string, cb: (bill: PosBill | null) => void): () => void;
	/** Reports payments made through Tablesplit so the POS (and its TSE) can book them. */
	markPaid(billRef: string, payments: PosPayment[]): Promise<void>;
}

export function billTotalCents(b: Pick<PosBill, 'items' | 'discountCents'>): number {
	assertCents(b.discountCents, 'discountCents');
	const gross = b.items.reduce((s, i) => {
		assertCents(i.unitPriceCents, 'unitPriceCents');
		if (!Number.isSafeInteger(i.qty) || i.qty < 1)
			throw new Error('qty must be a positive integer');
		return s + i.unitPriceCents * i.qty;
	}, 0);
	if (b.discountCents > gross) throw new Error('discount exceeds bill');
	return gross - b.discountCents;
}

export function assertCents(n: number, what: string) {
	if (!Number.isSafeInteger(n) || n < 0)
		throw new Error(`${what} must be a non-negative integer (cents)`);
}
