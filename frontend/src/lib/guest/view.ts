/**
 * View helpers for the guest bill. The server's quote is authoritative; these mirror the split
 * engine (src/lib/core) for instant feedback after an optimistic tap.
 */
import { splitEvenly } from '#lib/core/money.js';
import type { BillJson, ClaimJson, GuestJson, ItemJson, UnitJson } from './types.js';

export interface UnitRow {
	key: string;
	item: ItemJson;
	unit: UnitJson;
	label: string;
	activeClaims: ClaimJson[];
	mine: ClaimJson | undefined;
	state: 'free' | 'mine' | 'shared' | 'taken' | 'paying' | 'paid';
	/** Current guest's share of this unit in cents (0 if not claimed). */
	myShareCents: number;
}

export function guestOrder(bill: BillJson): Map<string, number> {
	return new Map(bill.guests.map((g, i) => [g.id, i]));
}

/** Equal split of the unit's open amount among its unpaid claimants (stable guest order). */
export function shareFor(unit: UnitJson, guestId: string, order: Map<string, number>): number {
	const unpaid = unit.claims
		.filter((c) => c.status === 'claimed')
		.sort((a, b) => (order.get(a.guestId) ?? 1e9) - (order.get(b.guestId) ?? 1e9));
	const idx = unpaid.findIndex((c) => c.guestId === guestId);
	if (idx < 0 || unit.openCents <= 0) return 0;
	return splitEvenly(unit.openCents, unpaid.length)[idx];
}

export function rows(bill: BillJson, meId: string | null): UnitRow[] {
	const order = guestOrder(bill);
	return bill.items.flatMap((item) =>
		item.units.map((unit) => {
			const mine = meId ? unit.claims.find((c) => c.guestId === meId) : undefined;
			const others = unit.claims.filter((c) => c.guestId !== meId);
			let state: UnitRow['state'] = 'free';
			if (unit.openCents <= 0) state = 'paid';
			else if (mine?.status === 'pending' || others.some((c) => c.status === 'pending'))
				state = mine ? 'paying' : 'paying';
			else if (mine) state = 'mine';
			else if (others.some((c) => !c.shared)) state = 'taken';
			else if (others.length) state = 'shared';
			return {
				key: `${item.id}:${unit.unit}`,
				item,
				unit,
				label: item.qty > 1 ? `${item.name} · ${unit.unit + 1}/${item.qty}` : item.name,
				activeClaims: unit.claims,
				mine,
				state,
				myShareCents: mine && meId && mine.status === 'claimed' ? shareFor(unit, meId, order) : 0
			};
		})
	);
}

/** Optimistic "You pay" for the items mode (server quote replaces it after each response). */
export function myItemsTotal(bill: BillJson, meId: string | null): number {
	if (!meId) return 0;
	return Math.min(
		rows(bill, meId).reduce((a, r) => a + r.myShareCents, 0),
		bill.availableCents
	);
}

/** Applies a claim/release locally before the server answers. */
export function optimistic(
	bill: BillJson,
	meId: string,
	itemId: string,
	unit: number,
	action: 'claim' | 'share' | 'release'
): BillJson {
	const next: BillJson = JSON.parse(JSON.stringify(bill)); // plain data (works on reactive proxies)
	const u = next.items.find((i) => i.id === itemId)?.units.find((x) => x.unit === unit);
	if (!u) return bill;
	if (action === 'release')
		u.claims = u.claims.filter((c) => !(c.guestId === meId && c.status === 'claimed'));
	else if (!u.claims.some((c) => c.guestId === meId))
		u.claims.push({ guestId: meId, shared: action === 'share', status: 'claimed', cents: null });
	return next;
}

export function claimants(bill: BillJson, claims: ClaimJson[]): GuestJson[] {
	const byId = new Map(bill.guests.map((g) => [g.id, g]));
	return claims.map((c) => byId.get(c.guestId)).filter((g): g is GuestJson => !!g);
}

/** Items added/removed between two versions of the bill (for the "staff changed the bill" notice). */
export function itemChanges(before: BillJson | null, after: BillJson | null) {
	if (!before || !after) return { added: [] as string[], removed: [] as string[] };
	const a = new Map(before.items.map((i) => [i.id, i.name]));
	const b = new Map(after.items.map((i) => [i.id, i.name]));
	return {
		added: [...b].filter(([id]) => !a.has(id)).map(([, n]) => n),
		removed: [...a].filter(([id]) => !b.has(id)).map(([, n]) => n)
	};
}
