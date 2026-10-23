import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { add, allocate, MoneyError, mulDivRound, percentOf, splitEvenly } from './money.js';
import { computeTip } from './tip.js';
import { vatBreakdown, vatBreakdownForAmount, vatIncluded } from './vat.js';

describe('money', () => {
	it('rejects floats', () => {
		expect(() => add(1, 0.5)).toThrow(MoneyError);
	});

	it('rounds half up', () => {
		expect(mulDivRound(1, 1, 2)).toBe(1);
		expect(mulDivRound(1, 1, 3)).toBe(0);
		expect(percentOf(1250, 1000)).toBe(125);
		expect(percentOf(1255, 1000)).toBe(126); // 125.5 → 126
	});

	it('allocates with largest remainder and stable ties', () => {
		expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
		expect(allocate(10, [0, 0])).toEqual([5, 5]);
		expect(allocate(7, [2, 1])).toEqual([5, 2]); // 4.67 / 2.33
		expect(splitEvenly(1000, 3)).toEqual([334, 333, 333]);
	});

	it('allocation sums exactly and equal splits differ by at most one cent', () => {
		fc.assert(
			fc.property(
				fc.integer({ min: 0, max: 10_000_000 }),
				fc.array(fc.integer({ min: 0, max: 100_000 }), { minLength: 1, maxLength: 30 }),
				(total, weights) => {
					const parts = allocate(total, weights);
					expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
					expect(parts.every((p) => Number.isInteger(p) && p >= 0)).toBe(true);
				}
			),
			{ numRuns: 3000 }
		);
		fc.assert(
			fc.property(
				fc.integer({ min: 0, max: 10_000_000 }),
				fc.integer({ min: 1, max: 50 }),
				(t, n) => {
					const parts = splitEvenly(t, n);
					expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
				}
			),
			{ numRuns: 3000 }
		);
	});
});

describe('vat', () => {
	it('computes included VAT', () => {
		expect(vatIncluded(1190, 1900)).toBe(190);
		expect(vatIncluded(1070, 700)).toBe(70);
	});

	it('breakdown always sums exactly', () => {
		const part = fc.record({
			grossCents: fc.integer({ min: 0, max: 1_000_000 }),
			rateBps: fc.constantFrom(0, 700, 1000, 1900, 2000, 2500)
		});
		fc.assert(
			fc.property(
				fc.array(part, { maxLength: 20 }),
				fc.integer({ min: 0, max: 1_000_000 }),
				(parts, amount) => {
					const lines = vatBreakdown(parts);
					const gross = parts.reduce((a, p) => a + p.grossCents, 0);
					expect(lines.reduce((a, l) => a + l.grossCents, 0)).toBe(gross);
					for (const l of lines) {
						expect(l.netCents + l.vatCents).toBe(l.grossCents);
						expect(l.vatCents).toBeGreaterThanOrEqual(0);
					}
					const forAmount = vatBreakdownForAmount(amount, parts);
					expect(forAmount.reduce((a, l) => a + l.grossCents, 0)).toBe(amount);
				}
			),
			{ numRuns: 3000 }
		);
	});
});

describe('tip', () => {
	it('computes percent, custom and round-up tips', () => {
		expect(computeTip(2345, { kind: 'percent', bps: 1000 })).toBe(235); // 234.5 → 235
		expect(computeTip(2345, { kind: 'none' }, true)).toBe(55);
		expect(computeTip(2345, { kind: 'percent', bps: 1000 }, true)).toBe(255); // 25.80 → 26.00
		expect(computeTip(2400, { kind: 'none' }, true)).toBe(0);
		expect(computeTip(1000, { kind: 'amount', cents: 150 })).toBe(150);
		expect(() => computeTip(1000, { kind: 'amount', cents: 999_999 })).toThrow(MoneyError);
	});
});
