import { assertNonNegative, MoneyError, percentOf, type Bps, type Cents } from './money.js';

export type TipChoice =
	{ kind: 'none' } | { kind: 'percent'; bps: Bps } | { kind: 'amount'; cents: Cents };

/** Upper bound for a custom tip, to catch fat-finger input (tip <= max(subtotal, 50 €)). */
export function maxTip(subtotal: Cents): Cents {
	return Math.max(subtotal, 5_000);
}

/**
 * Tip on the guest's own subtotal. `roundUp` raises subtotal + tip to the next whole euro.
 * The tip is always a separate line; it never changes what is owed on the bill.
 */
export function computeTip(subtotal: Cents, choice: TipChoice, roundUp = false): Cents {
	assertNonNegative(subtotal, 'subtotal');
	let tip = 0;
	if (choice.kind === 'percent') {
		assertNonNegative(choice.bps, 'tip percentage');
		if (choice.bps > 10_000) throw new MoneyError('tip percentage too large');
		tip = percentOf(subtotal, choice.bps);
	} else if (choice.kind === 'amount') {
		tip = assertNonNegative(choice.cents, 'tip');
	}
	if (roundUp) {
		const total = subtotal + tip;
		tip += (100 - (total % 100)) % 100;
	}
	if (tip > maxTip(subtotal)) throw new MoneyError('tip exceeds the allowed maximum');
	return tip;
}
