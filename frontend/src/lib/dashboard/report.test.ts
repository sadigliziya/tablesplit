import { describe, expect, it } from 'vitest';
import type { ReportRow } from '#lib/api/staff.js';
import { byDay, toCsv } from './report.js';

const row = (o: Partial<ReportRow>): ReportRow => ({
	payment_id: 'p',
	created_at: '2026-10-22T18:30:00Z',
	local_date: '2026-10-22',
	table_label: 'Tisch 1',
	method: 'card',
	kind: 'items',
	status: 'succeeded',
	amount_cents: 1234,
	tip_cents: 100,
	fee_cents: 12,
	refunded_cents: 0,
	refunded_tip_cents: 0,
	vat: [{ rateBps: 1900, grossCents: 1234, vatCents: 197, netCents: 1037 }],
	...o
});

describe('reports', () => {
	it('sums per day net of refunds', () => {
		const d = byDay([
			row({}),
			row({ amount_cents: 1000, refunded_cents: 400, tip_cents: 50, refunded_tip_cents: 50 }),
			row({ local_date: '2026-10-23' })
		]);
		expect(d).toHaveLength(2);
		expect(d[0]).toMatchObject({
			payments: 2,
			billCents: 1234 + 600,
			tipCents: 100,
			refundCents: 450
		});
	});
	it('exports CSV in German and English number formats', () => {
		const de = toCsv([row({ table_label: 'Tisch; 1' })], true).split('\r\n');
		expect(de[0]).toContain('vat_19_gross');
		expect(de[1]).toContain('"Tisch; 1"');
		expect(de[1]).toContain(';12,34;1,00;0,12;');
		expect(toCsv([row({})], false).split('\r\n')[1]).toContain(',12.34,1.00,0.12,');
	});
	it('neutralises spreadsheet formulas in labels', () => {
		const label = '=HYPERLINK("http://x","y")';
		const line = toCsv([row({ table_label: label })], false).split('\r\n')[1];
		expect(line).toContain(`"'=HYPERLINK(""http://x"",""y"")"`);
		for (const p of ['+1', '-1', '@x', '\tx', '\rx']) {
			const cell = toCsv([row({ table_label: p })], true)
				.split('\r\n')
				.slice(1)
				.join('\r\n');
			expect(cell).toContain(`'${p}`);
		}
	});
});
