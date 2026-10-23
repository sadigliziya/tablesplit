import * as staff from '#lib/api/staff.js';
import { supabase } from '#lib/supabase.js';
import type { PosAdapter, PosBill, PosPayment } from './adapter.js';

/**
 * The bill lives in Tablesplit's own database and is edited in the dashboard. Card payments are
 * already recorded by the Stripe webhook, so `markPaid` only books cash/terminal amounts.
 * Staff must still book every payment in their TSE-secured POS (docs/COMPLIANCE.md).
 */
export class StandaloneAdapter implements PosAdapter {
	readonly kind = 'standalone';

	constructor(
		private restaurantId: string,
		private realtimeTopic: string
	) {}

	async getOpenBill(tableRef: string): Promise<PosBill | null> {
		const table = (await staff.floor(this.restaurantId)).find((t) => t.tableId === tableRef);
		if (!table?.bill || table.bill.status === 'closed') return null;
		const d = await staff.billDetail(table.bill.id);
		return {
			ref: d.bill.id,
			tableRef,
			items: d.items
				.filter((i) => !i.voided)
				.map((i) => ({
					ref: i.id,
					name: i.name,
					unitPriceCents: i.unit_price_cents,
					qty: i.qty,
					vatRateBps: i.vat_rate_bps
				})),
			discountCents: d.bill.discount_cents,
			paidCents: table.bill.paidCents,
			status: 'open',
			version: d.bill.version
		};
	}

	onBillChanged(tableRef: string, cb: (bill: PosBill | null) => void): () => void {
		const refresh = () => this.getOpenBill(tableRef).then(cb, () => undefined);
		const ch = supabase()
			.channel(this.realtimeTopic)
			.on('broadcast', { event: 'floor' }, (m) =>
				m.payload?.tableId === tableRef ? refresh() : undefined
			)
			.subscribe();
		return () => void supabase().removeChannel(ch);
	}

	async markPaid(billRef: string, payments: PosPayment[]): Promise<void> {
		for (const p of payments) {
			if (p.method === 'card') continue;
			await staff.recordCash(billRef, p.amountCents, p.method);
		}
	}
}
