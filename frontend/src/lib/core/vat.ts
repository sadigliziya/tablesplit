import { allocate, assertNonNegative, mulDivRound, type Bps, type Cents } from './money.js';

/** Prices are gross (VAT included), as is usual for B2C hospitality in the EU. */
export interface VatLine {
	rateBps: Bps;
	grossCents: Cents;
	vatCents: Cents;
	netCents: Cents;
}

/** VAT contained in a gross amount: gross * rate / (1 + rate), rounded half-up. */
export function vatIncluded(grossCents: Cents, rateBps: Bps): Cents {
	assertNonNegative(rateBps, 'VAT rate');
	return mulDivRound(grossCents, rateBps, 10_000 + rateBps);
}

/**
 * Groups gross amounts by VAT rate and splits each group into net + VAT. VAT is rounded once per
 * rate group. By construction, gross = net + vat per line and the gross column sums to the input.
 */
export function vatBreakdown(parts: readonly { grossCents: Cents; rateBps: Bps }[]): VatLine[] {
	const byRate = new Map<Bps, Cents>();
	for (const p of parts) {
		assertNonNegative(p.grossCents, 'gross');
		byRate.set(p.rateBps, (byRate.get(p.rateBps) ?? 0) + p.grossCents);
	}
	return [...byRate.entries()]
		.sort(([a], [b]) => a - b)
		.filter(([, gross]) => gross > 0)
		.map(([rateBps, grossCents]) => {
			const vatCents = vatIncluded(grossCents, rateBps);
			return { rateBps, grossCents, vatCents, netCents: grossCents - vatCents };
		});
}

/**
 * Breakdown for an amount that is not tied to specific items (even split, custom amount, pay the
 * rest): the amount is allocated across rates in proportion to the open composition of the bill.
 */
export function vatBreakdownForAmount(
	amountCents: Cents,
	composition: readonly { grossCents: Cents; rateBps: Bps }[]
): VatLine[] {
	const groups = vatBreakdown(composition);
	if (groups.length === 0)
		return amountCents === 0 ? [] : vatBreakdown([{ grossCents: amountCents, rateBps: 0 }]);
	const shares = allocate(
		amountCents,
		groups.map((g) => g.grossCents)
	);
	return vatBreakdown(groups.map((g, i) => ({ rateBps: g.rateBps, grossCents: shares[i] })));
}
