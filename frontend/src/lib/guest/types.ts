/** Shapes returned by the guest RPCs (see app.bill_json in supabase/migrations). */
export type ClaimStatus = 'claimed' | 'pending' | 'paid';

export interface ClaimJson {
	guestId: string;
	shared: boolean;
	status: ClaimStatus;
	cents: number | null;
}

export interface UnitJson {
	unit: number;
	openCents: number;
	coveredCents: number;
	claims: ClaimJson[];
}

export interface ItemJson {
	id: string;
	name: string;
	unitPriceCents: number;
	qty: number;
	vatRateBps: number;
	units: UnitJson[];
}

export interface GuestJson {
	id: string;
	name: string;
	color: number;
	kind: 'guest' | 'staff' | 'demo';
}

export interface QuoteJson {
	subtotalCents: number;
	tipCents: number;
	totalCents: number;
	vat: { rateBps: number; grossCents: number; vatCents: number; netCents: number }[];
}

export interface BillJson {
	id: string;
	topic: string;
	status: 'open' | 'partially_paid' | 'paid' | 'closed' | 'reopened' | 'voided';
	version: number;
	discountCents: number;
	grossCents: number;
	totalCents: number;
	paidCents: number;
	reservedCents: number;
	openCents: number;
	availableCents: number;
	myItemsQuote: QuoteJson | null;
	guests: GuestJson[];
	items: ItemJson[];
	myPayments: { id: string; status: string; amountCents: number; tipCents: number; kind: string }[];
}

export interface TableView {
	error?: 'table_not_found';
	restaurant: {
		name: string;
		logoUrl: string | null;
		accentColor: string;
		tipPresetsBps: number[];
		paymentMode: 'connect' | 'platform_only_test_mode' | 'demo';
		isDemo: boolean;
		acceptsCards: boolean;
	};
	table: { label: string };
	bill: BillJson | null;
	me: { id: string; name: string; color: number } | null;
}

export type PayMode =
	| { kind: 'items' }
	| { kind: 'even'; ways: number }
	| { kind: 'custom'; cents: number }
	| { kind: 'rest' };
export type TipJson =
	{ kind: 'none' } | { kind: 'percent'; bps: number } | { kind: 'amount'; cents: number };
