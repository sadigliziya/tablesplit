import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { csvAmount, parseEuros } from './money.js';

describe('dashboard money input/output', () => {
	it('parses euro input into cents', () => {
		expect(parseEuros('12,50')).toBe(1250);
		expect(parseEuros('12.5')).toBe(1250);
		expect(parseEuros('12')).toBe(1200);
		expect(parseEuros('0,07')).toBe(7);
		expect(parseEuros('12,505')).toBeNull();
		expect(parseEuros('-3')).toBeNull();
		expect(parseEuros('abc')).toBeNull();
	});
	it('formats CSV amounts exactly (round-trips through the parser)', () => {
		expect(csvAmount(123456, true)).toBe('1.234,56');
		expect(csvAmount(123456, false)).toBe('1234.56');
		expect(csvAmount(-5, true)).toBe('-0,05');
		fc.assert(
			fc.property(fc.integer({ min: 0, max: 99_999_999 }), (c) => {
				expect(parseEuros(csvAmount(c, false))).toBe(c);
			})
		);
	});
});
