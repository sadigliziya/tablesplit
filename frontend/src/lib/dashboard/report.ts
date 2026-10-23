import type { ReportRow } from '#lib/api/staff.js';
import { csvAmount } from './money.js';

export interface DaySummary {
	day: string;
	payments: number;
	billCents: number;
	tipCents: number;
	feeCents: number;
	refundCents: number;
}

/** Per-day totals (Europe/Berlin calendar days). Bill amounts and tips are net of refunds. */
export function byDay(rows: ReportRow[]): DaySummary[] {
	const m = new Map<string, DaySummary>();
	for (const r of rows) {
		const d = m.get(r.local_date) ?? {
			day: r.local_date,
			payments: 0,
			billCents: 0,
			tipCents: 0,
			feeCents: 0,
			refundCents: 0
		};
		d.payments += 1;
		d.billCents += r.amount_cents - r.refunded_cents;
		d.tipCents += r.tip_cents - r.refunded_tip_cents;
		d.feeCents += r.fee_cents;
		d.refundCents += r.refunded_cents + r.refunded_tip_cents;
		m.set(r.local_date, d);
	}
	return [...m.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * CSV columns (documented in docs/ARCHITECTURE.md → "Reports CSV"):
 * date, time (UTC ISO), table, method, kind, status, bill_amount, tip, platform_fee, refunded_bill,
 * refunded_tip, then gross/net/vat per VAT rate present in the export ("vat_19_gross", …).
 * German format: ';' separator and 1.234,56 amounts (opens directly in German Excel).
 */
export function toCsv(rows: ReportRow[], german: boolean): string {
	const sep = german ? ';' : ',';
	const rates = [...new Set(rows.flatMap((r) => r.vat.map((v) => v.rateBps)))].sort(
		(a, b) => a - b
	);
	const rateName = (bps: number) =>
		bps % 100 === 0
			? String(bps / 100)
			: `${Math.floor(bps / 100)}_${String(bps % 100).padStart(2, '0')}`;
	const header = [
		'date',
		'time_utc',
		'table',
		'method',
		'kind',
		'status',
		'bill_amount',
		'tip',
		'platform_fee',
		'refunded_bill',
		'refunded_tip',
		...rates.flatMap((r) => [
			`vat_${rateName(r)}_gross`,
			`vat_${rateName(r)}_net`,
			`vat_${rateName(r)}_vat`
		])
	];
	/** Quote separators/newlines; neutralise spreadsheet formulas (CSV injection) with a leading '. */
	const esc = (v: string) => {
		const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
		return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
	};
	const lines = rows.map((r) => {
		const vat = rates.flatMap((rate) => {
			const l = r.vat.find((v) => v.rateBps === rate);
			return [l?.grossCents ?? 0, l?.netCents ?? 0, l?.vatCents ?? 0].map((c) =>
				csvAmount(c, german)
			);
		});
		return [
			r.local_date,
			new Date(r.created_at).toISOString(),
			esc(r.table_label),
			r.method,
			r.kind,
			r.status,
			...[r.amount_cents, r.tip_cents, r.fee_cents, r.refunded_cents, r.refunded_tip_cents].map(
				(c) => csvAmount(c, german)
			),
			...vat
		].join(sep);
	});
	return [header.join(sep), ...lines].join('\r\n') + '\r\n';
}
