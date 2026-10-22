/**
 * The split engine: a pure, immutable model of one bill. Every operation validates its input and
 * returns a new state or throws a `LedgerError` whose `code` matches the error codes raised by the
 * database RPCs. The database is the source of truth; this module mirrors it for instant UI
 * feedback and is the reference model for the property tests.
 *
 * Model
 * - Claimable unit = (itemId, unit index). A line with qty 3 has units 0, 1, 2.
 * - A unit's still-open gross amount is split equally (largest remainder, stable guest order) among
 *   its unpaid claimants. A paid or pending claim locks its share, so later joiners can never
 *   cause an over-payment.
 * - A bill-level discount scales item payments by total/grossTotal. No payment may exceed the
 *   available balance (total − paid − pending), which keeps item and amount modes consistent.
 * - Tips are separate and never change what is owed on the bill.
 */
import {
	add,
	allocate,
	assertNonNegative,
	mulDivRound,
	splitEvenly,
	type Bps,
	type Cents
} from './money.js';
import { computeTip, type TipChoice } from './tip.js';
import { deriveBillStatus, type BillStatus, type PaymentStatus } from './state.js';
import { vatBreakdown, type VatLine } from './vat.js';

export interface Item {
	id: string;
	name: string;
	unitPriceCents: Cents;
	qty: number;
	vatRateBps: Bps;
	voided: boolean;
}

export type ClaimStatus = 'claimed' | 'pending' | 'paid';

export interface Claim {
	itemId: string;
	unit: number;
	guestId: string;
	shared: boolean;
	status: ClaimStatus;
	paymentId?: string;
	/** Gross share of the unit locked when the payment started. */
	grossCents?: Cents;
	/** Amount actually charged for this claim (after discount scaling). */
	chargedCents?: Cents;
}

export type PaymentKind = 'items' | 'amount';
export type PaymentMethod = 'card' | 'cash' | 'terminal';

export interface Payment {
	id: string;
	guestId: string | null;
	kind: PaymentKind;
	method: PaymentMethod;
	amountCents: Cents;
	tipCents: Cents;
	refundedCents: Cents;
	refundedTipCents: Cents;
	status: PaymentStatus;
	createdAt: number;
	/** VAT attributed to this payment (gross per rate sums to amountCents). */
	vat: VatLine[];
	/** Provider reported success after we had released the lock: must be refunded in full. */
	lateSuccess?: boolean;
}

export interface RateAmount {
	rateBps: Bps;
	cents: Cents;
}

export interface BillState {
	id: string;
	status: BillStatus;
	items: Item[];
	discountCents: Cents;
	/** The discount split over VAT rates when it was set (fixed afterwards). */
	discountByRate: RateAmount[];
	/** Guests in join order — the stable order used for tie-breaking. */
	guests: string[];
	claims: Claim[];
	payments: Payment[];
}

export type LedgerErrorCode =
	| 'bill_not_payable'
	| 'bill_not_editable'
	| 'not_joined'
	| 'item_not_found'
	| 'item_voided'
	| 'unit_out_of_range'
	| 'unit_taken'
	| 'unit_paid'
	| 'already_claimed'
	| 'claim_not_found'
	| 'nothing_to_pay'
	| 'amount_exceeds_open'
	| 'invalid_amount'
	| 'payment_not_found'
	| 'payment_not_pending'
	| 'refund_exceeds_payment'
	| 'item_has_payments'
	| 'edit_would_overcollect'
	| 'open_balance_remaining'
	| 'too_large';

export class LedgerError extends Error {
	constructor(
		readonly code: LedgerErrorCode,
		message?: string
	) {
		super(message ?? code);
		this.name = 'LedgerError';
	}
}

const fail = (code: LedgerErrorCode, message?: string): never => {
	throw new LedgerError(code, message);
};

export function emptyBill(id: string): BillState {
	return {
		id,
		status: 'open',
		items: [],
		discountCents: 0,
		discountByRate: [],
		guests: [],
		claims: [],
		payments: []
	};
}

// ---------------------------------------------------------------- derived values

const LOCKING: readonly ClaimStatus[] = ['pending', 'paid'];
const isCounted = (p: Payment) =>
	p.status === 'succeeded' || p.status === 'partially_refunded' || p.status === 'refunded';
const isReserved = (p: Payment) => p.status === 'created' || p.status === 'pending';

export function activeItems(s: BillState): Item[] {
	return s.items.filter((i) => !i.voided);
}

/** Upper bounds that keep every sum far below Number.MAX_SAFE_INTEGER. */
export const MAX_UNIT_PRICE_CENTS = 10_000_000;
export const MAX_QTY = 999;

export function grossTotal(s: BillState): Cents {
	return add(...activeItems(s).map((i) => i.unitPriceCents * i.qty));
}

/** Bill amount before refunds: gross − discount. */
export function baseTotal(s: BillState): Cents {
	return grossTotal(s) - s.discountCents;
}

export function refundedCents(s: BillState): Cents {
	return add(...s.payments.filter(isCounted).map((p) => p.refundedCents));
}

/** What the bill is worth now. A refund lowers the total and the payment alike. */
export function billTotal(s: BillState): Cents {
	return baseTotal(s) - refundedCents(s);
}

export function paidCents(s: BillState): Cents {
	return add(...s.payments.filter(isCounted).map((p) => p.amountCents - p.refundedCents));
}

export function reservedCents(s: BillState): Cents {
	return add(...s.payments.filter(isReserved).map((p) => p.amountCents));
}

function byRate(parts: { rateBps: Bps; cents: Cents }[]): Map<Bps, Cents> {
	const m = new Map<Bps, Cents>();
	for (const p of parts) m.set(p.rateBps, add(m.get(p.rateBps) ?? 0, p.cents));
	return m;
}

export function grossByRate(s: BillState): Map<Bps, Cents> {
	return byRate(
		activeItems(s).map((i) => ({ rateBps: i.vatRateBps, cents: i.unitPriceCents * i.qty }))
	);
}

/** Per-rate amount of the bill before refunds: gross − the discount fixed for that rate. */
export function baseByRate(s: BillState): Map<Bps, Cents> {
	const m = grossByRate(s);
	for (const d of s.discountByRate) m.set(d.rateBps, (m.get(d.rateBps) ?? 0) - d.cents);
	return m;
}

/** VAT already attributed to paid or pending payments, per rate. */
export function consumedByRate(s: BillState): Map<Bps, Cents> {
	return byRate(
		s.payments
			.filter((p) => isCounted(p) || isReserved(p))
			.flatMap((p) => p.vat.map((l) => ({ rateBps: l.rateBps, cents: l.grossCents })))
	);
}

export function remainingByRate(s: BillState): Map<Bps, Cents> {
	const m = baseByRate(s);
	for (const [r, c] of consumedByRate(s)) m.set(r, (m.get(r) ?? 0) - c);
	return m;
}

/**
 * Attributes a payment amount to VAT rates. Preferred cents (the rates of the items being paid)
 * are taken first, capped by what remains at that rate; the rest is allocated over the remaining
 * per-rate amounts. Because no rate ever receives more than it has left, the payments' VAT lines
 * add up to the bill's per-rate amounts exactly once the bill is fully paid.
 */
export function attributeVat(s: BillState, amount: Cents, preferred: Map<Bps, Cents>): VatLine[] {
	const remaining = remainingByRate(s);
	const rates = [...remaining.keys()].sort((a, b) => a - b);
	const rem = rates.map((r) => Math.max(0, remaining.get(r) ?? 0));
	let take = rates.map((r, i) => Math.max(0, Math.min(preferred.get(r) ?? 0, rem[i])));
	if (add(...take) > amount) take = allocate(amount, take);
	const leftover = amount - add(...take);
	const room = rem.map((c, i) => c - take[i]);
	const roomTotal = add(...room);
	const extra =
		leftover > 0 && roomTotal >= leftover ? allocate(leftover, room) : rates.map(() => 0);
	const parts = rates.map((r, i) => ({ rateBps: r, grossCents: take[i] + extra[i] }));
	const assigned = add(...parts.map((x) => x.grossCents));
	// Unreachable while amount <= available; keeps the sum exact for an empty bill regardless.
	if (assigned < amount) parts.push({ rateBps: rates[0] ?? 0, grossCents: amount - assigned });
	return vatBreakdown(parts);
}

/** What is still owed on the bill (ignores pending payments). */
export function openBalance(s: BillState): Cents {
	return billTotal(s) - paidCents(s);
}

/** What a new payment may cover right now (excludes pending payments). */
export function availableCents(s: BillState): Cents {
	return billTotal(s) - paidCents(s) - reservedCents(s);
}

export function tipsCents(s: BillState): Cents {
	return s.payments.filter(isCounted).reduce((a, p) => a + p.tipCents - p.refundedTipCents, 0);
}

const guestRank = (s: BillState, guestId: string) => {
	const i = s.guests.indexOf(guestId);
	return i === -1 ? Number.MAX_SAFE_INTEGER : i;
};

export interface UnitView {
	itemId: string;
	unit: number;
	priceCents: Cents;
	vatRateBps: Bps;
	coveredCents: Cents;
	openCents: Cents;
	claims: Claim[];
	/** Share of the open amount per unpaid claimant, in stable guest order. */
	shares: { guestId: string; cents: Cents }[];
}

export function unitView(s: BillState, item: Item, unit: number): UnitView {
	const claims = s.claims.filter((c) => c.itemId === item.id && c.unit === unit);
	const covered = claims
		.filter((c) => LOCKING.includes(c.status))
		.reduce((a, c) => a + (c.grossCents ?? 0), 0);
	const open = item.unitPriceCents - covered;
	const unpaid = claims
		.filter((c) => c.status === 'claimed')
		.sort((a, b) => guestRank(s, a.guestId) - guestRank(s, b.guestId));
	const parts = unpaid.length
		? allocate(
				open,
				unpaid.map(() => 1)
			)
		: [];
	return {
		itemId: item.id,
		unit,
		priceCents: item.unitPriceCents,
		vatRateBps: item.vatRateBps,
		coveredCents: covered,
		openCents: open,
		claims,
		shares: unpaid.map((c, i) => ({ guestId: c.guestId, cents: parts[i] }))
	};
}

export function allUnits(s: BillState): UnitView[] {
	return activeItems(s).flatMap((item) =>
		Array.from({ length: item.qty }, (_, u) => unitView(s, item, u))
	);
}

function withStatus(s: BillState): BillState {
	return { ...s, status: deriveBillStatus(s.status, billTotal(s), paidCents(s)) };
}

function assertPayable(s: BillState) {
	if (s.status === 'closed' || s.status === 'voided' || s.status === 'paid')
		fail('bill_not_payable');
}

function assertEditable(s: BillState) {
	if (s.status === 'closed' || s.status === 'voided') fail('bill_not_editable');
}

/** Rejects a new state whose total would be smaller than what is paid or being paid. */
function assertNotOvercollected(s: BillState): BillState {
	if (billTotal(s) < paidCents(s) + reservedCents(s)) fail('edit_would_overcollect');
	for (const [, c] of baseByRate(s)) if (c < 0) fail('edit_would_overcollect');
	for (const [, c] of remainingByRate(s)) if (c < 0) fail('edit_would_overcollect');
	return withStatus(s);
}

// ---------------------------------------------------------------- guests and claims

export function join(s: BillState, guestId: string): BillState {
	if (s.guests.includes(guestId)) return s;
	return { ...s, guests: [...s.guests, guestId] };
}

export function claim(
	s: BillState,
	guestId: string,
	itemId: string,
	unit: number,
	shared: boolean
): BillState {
	assertPayable(s);
	if (!s.guests.includes(guestId)) fail('not_joined');
	const item = s.items.find((i) => i.id === itemId) ?? fail('item_not_found');
	if (item.voided) fail('item_voided');
	if (!Number.isInteger(unit) || unit < 0 || unit >= item.qty) fail('unit_out_of_range');
	const view = unitView(s, item, unit);
	if (view.claims.some((c) => c.guestId === guestId)) fail('already_claimed');
	if (view.claims.some((c) => !c.shared)) fail('unit_taken');
	if (!shared && view.claims.length > 0) fail('unit_taken');
	if (view.openCents <= 0) fail('unit_paid');
	return { ...s, claims: [...s.claims, { itemId, unit, guestId, shared, status: 'claimed' }] };
}

export function unclaim(s: BillState, guestId: string, itemId: string, unit: number): BillState {
	const idx = s.claims.findIndex(
		(c) => c.itemId === itemId && c.unit === unit && c.guestId === guestId && c.status === 'claimed'
	);
	if (idx === -1) fail('claim_not_found');
	return { ...s, claims: s.claims.filter((_, i) => i !== idx) };
}

// ---------------------------------------------------------------- quotes

export interface Quote {
	subtotalCents: Cents;
	tipCents: Cents;
	totalCents: Cents;
	vat: VatLine[];
	/** Per-claim gross share and charged amount (items mode only). */
	lines: { itemId: string; unit: number; grossCents: Cents; chargedCents: Cents }[];
}

export type AmountMode =
	{ kind: 'even'; ways: number } | { kind: 'custom'; cents: Cents } | { kind: 'rest' };

export function quoteItems(
	s: BillState,
	guestId: string,
	tip: TipChoice = { kind: 'none' },
	roundUp = false
): Quote {
	assertPayable(s);
	const units = allUnits(s);
	const mine = units.flatMap((u) =>
		u.shares.filter((sh) => sh.guestId === guestId).map((sh) => ({ u, cents: sh.cents }))
	);
	const gross = mine.reduce((a, m) => a + m.cents, 0);
	if (gross <= 0) fail('nothing_to_pay');
	// Discount scaling is cumulative (telescoping): charge = scale(covered + mine) − scale(covered).
	// Once every unit is covered the charges sum to exactly the bill total, without a special case.
	const covered = units.reduce((a, u) => a + u.coveredCents, 0);
	const scale = (g: Cents) => mulDivRound(g, baseTotal(s), Math.max(1, grossTotal(s)));
	const charge = s.discountCents === 0 ? gross : scale(covered + gross) - scale(covered);
	const amount = Math.min(charge, availableCents(s));
	if (amount <= 0) fail('nothing_to_pay');
	const charged = allocate(
		amount,
		mine.map((m) => m.cents)
	);
	const lines = mine.map((m, i) => ({
		itemId: m.u.itemId,
		unit: m.u.unit,
		grossCents: m.cents,
		chargedCents: charged[i]
	}));
	const vat = attributeVat(
		s,
		amount,
		byRate(lines.map((l, i) => ({ cents: l.chargedCents, rateBps: mine[i].u.vatRateBps })))
	);
	const tipCents = computeTip(amount, tip, roundUp);
	return { subtotalCents: amount, tipCents, totalCents: amount + tipCents, vat, lines };
}

export function quoteAmount(
	s: BillState,
	mode: AmountMode,
	tip: TipChoice = { kind: 'none' },
	roundUp = false
): Quote {
	assertPayable(s);
	const available = availableCents(s);
	if (available <= 0) fail('nothing_to_pay');
	let amount: Cents;
	if (mode.kind === 'even') {
		if (!Number.isInteger(mode.ways) || mode.ways < 1 || mode.ways > 50) fail('invalid_amount');
		amount = splitEvenly(available, mode.ways)[0];
	} else if (mode.kind === 'custom') {
		if (!Number.isSafeInteger(mode.cents) || mode.cents < 1) fail('invalid_amount');
		if (mode.cents > available) fail('amount_exceeds_open');
		amount = mode.cents;
	} else {
		amount = available;
	}
	const vat = attributeVat(s, amount, new Map());
	const tipCents = computeTip(amount, tip, roundUp);
	return { subtotalCents: amount, tipCents, totalCents: amount + tipCents, vat, lines: [] };
}

// ---------------------------------------------------------------- payments

function newPayment(
	id: string,
	guestId: string | null,
	kind: PaymentKind,
	method: PaymentMethod,
	q: Quote,
	status: PaymentStatus,
	now: number
): Payment {
	return {
		id,
		guestId,
		kind,
		method,
		amountCents: q.subtotalCents,
		tipCents: q.tipCents,
		refundedCents: 0,
		refundedTipCents: 0,
		status,
		createdAt: now,
		vat: q.vat
	};
}

/** Locks the guest's claimed units (pending) and reserves the amount. */
export function startItemPayment(
	s: BillState,
	guestId: string,
	paymentId: string,
	tip: TipChoice = { kind: 'none' },
	roundUp = false,
	now = 0
): { state: BillState; quote: Quote } {
	if (s.payments.some((p) => p.id === paymentId)) fail('invalid_amount', 'duplicate payment id');
	const q = quoteItems(s, guestId, tip, roundUp);
	const claims = s.claims.map((c) => {
		if (c.guestId !== guestId || c.status !== 'claimed') return c;
		const line = q.lines.find((l) => l.itemId === c.itemId && l.unit === c.unit);
		if (!line) return c;
		return {
			...c,
			status: 'pending' as const,
			paymentId,
			grossCents: line.grossCents,
			chargedCents: line.chargedCents
		};
	});
	const payment = newPayment(paymentId, guestId, 'items', 'card', q, 'pending', now);
	return { state: { ...s, claims, payments: [...s.payments, payment] }, quote: q };
}

export function startAmountPayment(
	s: BillState,
	guestId: string | null,
	paymentId: string,
	mode: AmountMode,
	tip: TipChoice = { kind: 'none' },
	roundUp = false,
	now = 0
): { state: BillState; quote: Quote } {
	if (s.payments.some((p) => p.id === paymentId)) fail('invalid_amount', 'duplicate payment id');
	const q = quoteAmount(s, mode, tip, roundUp);
	const payment = newPayment(paymentId, guestId, 'amount', 'card', q, 'pending', now);
	return { state: { ...s, payments: [...s.payments, payment] }, quote: q };
}

/** Webhook outcome. Success marks claims paid; failure/cancel releases the units. Idempotent. */
export function settlePayment(
	s: BillState,
	paymentId: string,
	outcome: 'succeeded' | 'failed' | 'canceled'
): BillState {
	const p = s.payments.find((x) => x.id === paymentId) ?? fail('payment_not_found');
	if (p.status === outcome) return s; // replayed event
	if (p.status !== 'pending' && p.status !== 'created') {
		// Success after we released the lock (expiry/cancel): the ledger does not count it and the
		// caller must refund it in full. Any other late or out-of-order event is ignored.
		if (outcome === 'succeeded' && (p.status === 'failed' || p.status === 'canceled'))
			return {
				...s,
				payments: s.payments.map((x) => (x.id === paymentId ? { ...x, lateSuccess: true } : x))
			};
		return s;
	}
	const payments = s.payments.map((x) => (x.id === paymentId ? { ...x, status: outcome } : x));
	const claims =
		outcome === 'succeeded'
			? s.claims.map((c) => (c.paymentId === paymentId ? { ...c, status: 'paid' as const } : c))
			: s.claims.filter((c) => c.paymentId !== paymentId);
	return withStatus({ ...s, payments, claims });
}

/** Releases pending payments older than the lock TTL (lazy expiry). */
export function expireLocks(s: BillState, now: number, ttlMs: number): BillState {
	return s.payments
		.filter((p) => isReserved(p) && now - p.createdAt >= ttlMs)
		.reduce((acc, p) => settlePayment(acc, p.id, 'canceled'), s);
}

/** Staff records a cash/terminal payment for an amount. */
export function recordExternalPayment(
	s: BillState,
	paymentId: string,
	cents: Cents,
	method: Exclude<PaymentMethod, 'card'>,
	now = 0
): BillState {
	const { state } = startAmountPayment(
		s,
		null,
		paymentId,
		{ kind: 'custom', cents },
		{ kind: 'none' },
		false,
		now
	);
	const payments = state.payments.map((p) => (p.id === paymentId ? { ...p, method } : p));
	return settlePayment({ ...state, payments }, paymentId, 'succeeded');
}

/** Staff marks specific units as paid by cash/terminal (they must be completely open). */
export function recordExternalItemPayment(
	s: BillState,
	paymentId: string,
	units: { itemId: string; unit: number }[],
	method: Exclude<PaymentMethod, 'card'>,
	now = 0
): BillState {
	const staffGuest = `staff:${paymentId}`;
	let st = join(s, staffGuest);
	for (const u of units) {
		const item = st.items.find((i) => i.id === u.itemId) ?? fail('item_not_found');
		if (unitView(st, item, u.unit).claims.length > 0) fail('unit_taken');
		st = claim(st, staffGuest, u.itemId, u.unit, false);
	}
	const { state } = startItemPayment(st, staffGuest, paymentId, { kind: 'none' }, false, now);
	const payments = state.payments.map((p) => (p.id === paymentId ? { ...p, method } : p));
	return settlePayment({ ...state, payments }, paymentId, 'succeeded');
}

export function refund(
	s: BillState,
	paymentId: string,
	amountCents: Cents,
	tipCents: Cents = 0
): BillState {
	assertNonNegative(amountCents, 'refund');
	assertNonNegative(tipCents, 'tip refund');
	const p = s.payments.find((x) => x.id === paymentId) ?? fail('payment_not_found');
	if (p.status !== 'succeeded' && p.status !== 'partially_refunded') fail('payment_not_pending');
	if (amountCents + tipCents <= 0) fail('invalid_amount');
	if (p.refundedCents + amountCents > p.amountCents || p.refundedTipCents + tipCents > p.tipCents)
		fail('refund_exceeds_payment');
	const refundedCents = p.refundedCents + amountCents;
	const refundedTipCents = p.refundedTipCents + tipCents;
	const full = refundedCents === p.amountCents && refundedTipCents === p.tipCents;
	const status: PaymentStatus = full ? 'refunded' : 'partially_refunded';
	const payments = s.payments.map((x) =>
		x.id === paymentId ? { ...x, refundedCents, refundedTipCents, status } : x
	);
	// A refund on a paid bill re-opens the balance; a closed bill stays closed (post-hoc correction).
	return withStatus({ ...s, payments });
}

// ---------------------------------------------------------------- staff edits

function assertItemFields(i: Pick<Item, 'unitPriceCents' | 'qty' | 'vatRateBps'>) {
	assertNonNegative(i.unitPriceCents, 'price');
	assertNonNegative(i.vatRateBps, 'VAT rate');
	if (i.unitPriceCents > MAX_UNIT_PRICE_CENTS || i.vatRateBps > 10_000) fail('too_large');
	if (!Number.isInteger(i.qty) || i.qty < 1 || i.qty > MAX_QTY) fail('invalid_amount');
}

export function addItem(s: BillState, item: Omit<Item, 'voided'>): BillState {
	assertEditable(s);
	assertItemFields(item);
	if (s.items.some((i) => i.id === item.id)) fail('invalid_amount', 'duplicate item id');
	const status: BillStatus = s.status === 'paid' ? 'partially_paid' : s.status;
	return assertNotOvercollected({ ...s, status, items: [...s.items, { ...item, voided: false }] });
}

/** Items with pending or paid claims cannot be voided. */
export function voidItem(s: BillState, itemId: string): BillState {
	assertEditable(s);
	const item = s.items.find((i) => i.id === itemId) ?? fail('item_not_found');
	if (item.voided) return s;
	// Paid items are never voided silently: the dashboard refunds them instead (which lowers the total).
	if (s.claims.some((c) => c.itemId === itemId && LOCKING.includes(c.status)))
		fail('item_has_payments');
	const items = s.items.map((i) => (i.id === itemId ? { ...i, voided: true } : i));
	const claims = s.claims.filter((c) => c.itemId !== itemId || c.status !== 'claimed');
	return assertNotOvercollected({ ...s, items, claims });
}

/** Changing price or quantity is only allowed while nobody has claimed the item. */
export function updateItem(
	s: BillState,
	itemId: string,
	patch: Partial<Pick<Item, 'name' | 'unitPriceCents' | 'qty' | 'vatRateBps'>>
): BillState {
	assertEditable(s);
	const item = s.items.find((i) => i.id === itemId) ?? fail('item_not_found');
	if (item.voided) fail('item_voided');
	if (s.claims.some((c) => c.itemId === itemId)) fail('item_has_payments');
	const next = { ...item, ...patch };
	assertItemFields(next);
	const items = s.items.map((i) => (i.id === itemId ? next : i));
	return assertNotOvercollected({ ...s, items });
}

export function setDiscount(s: BillState, cents: Cents): BillState {
	assertEditable(s);
	assertNonNegative(cents, 'discount');
	if (cents > grossTotal(s)) fail('invalid_amount');
	const gross = [...grossByRate(s)].sort(([a], [b]) => a - b);
	const parts = gross.length
		? allocate(
				cents,
				gross.map(([, c]) => c)
			)
		: [];
	const discountByRate = gross.map(([rateBps], i) => ({ rateBps, cents: parts[i] }));
	return assertNotOvercollected({ ...s, discountCents: cents, discountByRate });
}

export function closeBill(s: BillState): BillState {
	if (s.status === 'closed') return s;
	if (s.status === 'voided') fail('bill_not_editable');
	if (openBalance(s) !== 0 || reservedCents(s) !== 0) fail('open_balance_remaining');
	return { ...s, status: 'closed' };
}

export function reopenBill(s: BillState): BillState {
	if (s.status !== 'closed') fail('bill_not_editable');
	return { ...s, status: 'reopened' };
}
