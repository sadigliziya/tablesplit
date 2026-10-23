import { describe, expect, it } from 'vitest';
import { billTotalCents, type PosBill } from './adapter.js';
import { MockPosAdapter } from './mock.js';

describe('MockPosAdapter', () => {
	it('opens bills, notifies listeners and closes when fully paid', async () => {
		const pos = new MockPosAdapter(() => 0);
		const seen: (PosBill | null)[] = [];
		const off = pos.onBillChanged('T1', (b) => seen.push(b));
		pos.order('T1', 0); // 12.50
		pos.tick(['T1']); // + another pizza (rand = 0)
		const bill = (await pos.getOpenBill('T1'))!;
		expect(billTotalCents(bill)).toBe(2500);
		expect(seen.map((b) => b?.version)).toEqual([1, 2]);

		await pos.markPaid(bill.ref, [
			{ paymentRef: 'p1', method: 'card', amountCents: 1000, tipCents: 100 }
		]);
		await pos.markPaid(bill.ref, [
			{ paymentRef: 'p1', method: 'card', amountCents: 1000, tipCents: 100 }
		]); // retry
		expect((await pos.getOpenBill('T1'))!.paidCents).toBe(1000);
		await expect(
			pos.markPaid(bill.ref, [{ paymentRef: 'p2', method: 'cash', amountCents: 1501, tipCents: 0 }])
		).rejects.toThrow('amount_exceeds_open');
		await expect(
			pos.markPaid(bill.ref, [{ paymentRef: 'p3', method: 'cash', amountCents: 0.5, tipCents: 0 }])
		).rejects.toThrow(/integer/);
		await pos.markPaid(bill.ref, [
			{ paymentRef: 'p4', method: 'cash', amountCents: 1500, tipCents: 0 }
		]);
		expect(await pos.getOpenBill('T1')).toBeNull();
		expect(seen.at(-1)).toBeNull();
		off();
		pos.order('T1', 1);
		expect(seen.at(-1)).toBeNull(); // unsubscribed
		expect((await pos.getOpenBill('T1'))!.ref).not.toBe(bill.ref); // a new bill after closing
	});
});
