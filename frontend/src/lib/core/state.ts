/**
 * State machines for bills, payments and claimable item units. The database enforces the same
 * transitions in triggers (see supabase/migrations); these tables are the mirror for the UI and tests.
 */

export type BillStatus = 'open' | 'partially_paid' | 'paid' | 'closed' | 'reopened' | 'voided';
export type PaymentStatus =
	'created' | 'pending' | 'succeeded' | 'failed' | 'canceled' | 'refunded' | 'partially_refunded';
export type UnitStatus = 'unclaimed' | 'claimed' | 'pending_payment' | 'paid' | 'voided';

export class TransitionError extends Error {
	constructor(
		readonly machine: string,
		readonly from: string,
		readonly to: string
	) {
		super(`${machine}: illegal transition ${from} → ${to}`);
		this.name = 'TransitionError';
	}
}

type Table<S extends string> = Record<S, readonly S[]>;

export const BILL_TRANSITIONS: Table<BillStatus> = {
	open: ['partially_paid', 'paid', 'closed', 'voided'],
	reopened: ['partially_paid', 'paid', 'closed', 'voided'],
	partially_paid: ['open', 'reopened', 'paid', 'closed'],
	paid: ['open', 'partially_paid', 'closed'],
	closed: ['reopened'],
	voided: []
};

export const PAYMENT_TRANSITIONS: Table<PaymentStatus> = {
	created: ['pending', 'succeeded', 'failed', 'canceled'],
	pending: ['succeeded', 'failed', 'canceled'],
	succeeded: ['partially_refunded', 'refunded'],
	partially_refunded: ['partially_refunded', 'refunded'],
	failed: [],
	canceled: [],
	refunded: []
};

export const UNIT_TRANSITIONS: Table<UnitStatus> = {
	unclaimed: ['claimed', 'voided'],
	claimed: ['unclaimed', 'pending_payment', 'voided'],
	// failure, cancellation or lock expiry releases the unit again
	pending_payment: ['paid', 'unclaimed'],
	// a fully refunded unit may be voided by staff
	paid: ['voided'],
	voided: []
};

function makeMachine<S extends string>(name: string, table: Table<S>) {
	return {
		can(from: S, to: S): boolean {
			return table[from].includes(to);
		},
		next(from: S, to: S): S {
			if (!table[from].includes(to)) throw new TransitionError(name, from, to);
			return to;
		},
		isTerminal(s: S): boolean {
			return table[s].length === 0;
		}
	};
}

export const billMachine = makeMachine('bill', BILL_TRANSITIONS);
export const paymentMachine = makeMachine('payment', PAYMENT_TRANSITIONS);
export const unitMachine = makeMachine('unit', UNIT_TRANSITIONS);

/** Bill status follows from money: closed/voided are explicit staff actions. */
export function deriveBillStatus(
	current: BillStatus,
	totalCents: number,
	paidCents: number
): BillStatus {
	if (current === 'closed' || current === 'voided') return current;
	if (paidCents <= 0) return current === 'reopened' ? 'reopened' : 'open';
	if (paidCents >= totalCents) return 'paid';
	return 'partially_paid';
}

/** A pending lock older than its TTL is treated as released (lazy expiry). */
export function isLockExpired(lockedAt: number, ttlMs: number, now: number): boolean {
	return now - lockedAt >= ttlMs;
}
