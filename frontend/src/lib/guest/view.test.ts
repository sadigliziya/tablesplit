import { describe, expect, it } from 'vitest';
import type { BillJson } from './types.js';
import { itemChanges, myItemsTotal, optimistic, rows } from './view.js';

const bill = (): BillJson => ({
	id: 'b',
	topic: 't',
	status: 'open',
	version: 1,
	discountCents: 0,
	grossCents: 2000,
	totalCents: 2000,
	paidCents: 0,
	reservedCents: 0,
	openCents: 2000,
	availableCents: 2000,
	myItemsQuote: null,
	myPayments: [],
	guests: [
		{ id: 'a', name: 'Anna', color: 0, kind: 'guest' },
		{ id: 'b', name: 'Ben', color: 1, kind: 'guest' },
		{ id: 'c', name: 'Cem', color: 2, kind: 'guest' }
	],
	items: [
		{
			id: 'p',
			name: 'Pizza',
			unitPriceCents: 1000,
			qty: 1,
			vatRateBps: 1900,
			units: [{ unit: 0, openCents: 1000, coveredCents: 0, claims: [] }]
		},
		{
			id: 'w',
			name: 'Wine',
			unitPriceCents: 1000,
			qty: 1,
			vatRateBps: 1900,
			units: [{ unit: 0, openCents: 1000, coveredCents: 0, claims: [] }]
		}
	]
});

describe('guest view mirror', () => {
	it('splits a shared unit equally with the remainder to the earlier guest', () => {
		let b = optimistic(bill(), 'a', 'p', 0, 'share');
		b = optimistic(b, 'b', 'p', 0, 'share');
		b = optimistic(b, 'c', 'p', 0, 'share');
		expect(myItemsTotal(b, 'a')).toBe(334);
		expect(myItemsTotal(b, 'c')).toBe(333);
		expect(rows(b, 'a')[0].state).toBe('mine');
		expect(rows(b, 'b')[1].state).toBe('free');
	});

	it('marks exclusive claims of others as taken and releases optimistically', () => {
		let b = optimistic(bill(), 'b', 'w', 0, 'claim');
		expect(rows(b, 'a')[1].state).toBe('taken');
		b = optimistic(b, 'b', 'w', 0, 'release');
		expect(rows(b, 'a')[1].state).toBe('free');
	});

	it('reports staff edits', () => {
		const after = bill();
		after.items = [after.items[0], { ...after.items[1], id: 'x', name: 'Soup' }];
		expect(itemChanges(bill(), after)).toEqual({ added: ['Soup'], removed: ['Wine'] });
	});
});
