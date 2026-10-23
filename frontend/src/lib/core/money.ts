/**
 * Money primitives. All amounts are integer cents (`Cents`). Percentages are integer basis points
 * (1 % = 100 bps). Every multiply/divide goes through `mulDivRound`, which uses BigInt and a single
 * rounding rule (half-up, amounts are never negative), so the client and the database round alike.
 */
export type Cents = number;
export type Bps = number;

export class MoneyError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'MoneyError';
	}
}

export function assertCents(value: number, label = 'amount'): Cents {
	if (!Number.isSafeInteger(value))
		throw new MoneyError(`${label} must be an integer number of cents`);
	return value;
}

export function assertNonNegative(value: number, label = 'amount'): Cents {
	assertCents(value, label);
	if (value < 0) throw new MoneyError(`${label} must not be negative`);
	return value;
}

export function add(...values: Cents[]): Cents {
	let total = 0;
	for (const v of values) total = assertCents(total + assertCents(v));
	return total;
}

export function sub(a: Cents, b: Cents): Cents {
	return assertCents(assertCents(a) - assertCents(b));
}

export function sum(values: readonly Cents[]): Cents {
	return add(...values);
}

/** round_half_up(a * b / c) for a, b >= 0 and c > 0. */
export function mulDivRound(a: number, b: number, c: number): Cents {
	assertNonNegative(a, 'a');
	assertNonNegative(b, 'b');
	assertCents(c, 'c');
	if (c <= 0) throw new MoneyError('divisor must be positive');
	const num = 2n * BigInt(a) * BigInt(b) + BigInt(c);
	return Number(num / (2n * BigInt(c)));
}

/** Percentage of an amount, in basis points, rounded half-up. */
export function percentOf(amount: Cents, bps: Bps): Cents {
	return mulDivRound(amount, bps, 10_000);
}

/**
 * Largest-remainder allocation: splits `total` into parts proportional to `weights` so that the
 * parts sum to exactly `total`. Leftover cents go to the largest fractional remainders; ties go
 * to the lower index, so callers control tie-breaking by ordering `weights` (stable guest order).
 * If all weights are zero the split is equal.
 */
export function allocate(total: Cents, weights: readonly number[]): Cents[] {
	assertNonNegative(total, 'total');
	if (weights.length === 0) {
		if (total === 0) return [];
		throw new MoneyError('cannot allocate a non-zero amount to nobody');
	}
	for (const w of weights) assertNonNegative(w, 'weight');
	let ws = weights.map((w) => BigInt(w));
	let W = ws.reduce((a, b) => a + b, 0n);
	if (W === 0n) {
		ws = weights.map(() => 1n);
		W = BigInt(weights.length);
	}
	const T = BigInt(total);
	const base = ws.map((w) => (T * w) / W);
	const rem = ws.map((w) => (T * w) % W);
	let left = Number(T - base.reduce((a, b) => a + b, 0n));
	const order = ws
		.map((_, i) => i)
		.sort((i, j) => (rem[j] > rem[i] ? 1 : rem[j] < rem[i] ? -1 : i - j));
	const out = base.map((b) => Number(b));
	for (const i of order) {
		if (left === 0) break;
		out[i] += 1;
		left -= 1;
	}
	return out;
}

/** Equal split into `n` parts that differ by at most one cent; larger parts come first. */
export function splitEvenly(total: Cents, n: number): Cents[] {
	if (!Number.isSafeInteger(n) || n < 1) throw new MoneyError('n must be a positive integer');
	return allocate(total, new Array(n).fill(1));
}
