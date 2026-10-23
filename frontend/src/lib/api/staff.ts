import { functionsUrl, supabase } from '#lib/supabase.js';
import * as env from '$app/env/public';
import { ApiError, toApiError } from './errors.js';

/** Staff/owner RPCs run under the signed-in user's JWT; membership is checked in the database. */
async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
	try {
		const { data, error } = await supabase().rpc(fn, args);
		if (error) throw new ApiError(toApiError(error).code);
		return data as T;
	} catch (e) {
		throw toApiError(e);
	}
}

export interface Restaurant {
	id: string;
	name: string;
	address: string | null;
	logo_url: string | null;
	accent_color: string;
	tip_presets_bps: number[];
	vat_rates_bps: number[];
	default_vat_bps: number;
	payment_mode: 'connect' | 'platform_only_test_mode' | 'demo';
	stripe_account_id: string | null;
	stripe_charges_enabled: boolean;
	realtime_topic: string;
	platform_fee_bps: number;
}
export interface Membership {
	restaurant_id: string;
	role: 'owner' | 'staff';
	restaurants: Restaurant;
}
export interface FloorTable {
	tableId: string;
	label: string;
	code: string;
	bill: null | {
		id: string;
		status: string;
		version: number;
		totalCents: number;
		paidCents: number;
		openCents: number;
		reservedCents: number;
		payers: { name: string; amountCents: number; method: string }[];
	};
}
export interface BillItemRow {
	id: string;
	name: string;
	unit_price_cents: number;
	qty: number;
	vat_rate_bps: number;
	voided: boolean;
	position: number;
}
export interface PaymentRow {
	id: string;
	kind: string;
	method: string;
	status: string;
	amount_cents: number;
	tip_cents: number;
	refunded_cents: number;
	refunded_tip_cents: number;
	created_at: string;
	guest_id: string | null;
}
export interface ReportRow {
	payment_id: string;
	created_at: string;
	local_date: string;
	table_label: string;
	method: string;
	kind: string;
	status: string;
	amount_cents: number;
	tip_cents: number;
	fee_cents: number;
	refunded_cents: number;
	refunded_tip_cents: number;
	vat: { rateBps: number; grossCents: number; vatCents: number; netCents: number }[];
}

export async function memberships(): Promise<Membership[]> {
	const { data, error } = await supabase()
		.from('restaurant_members')
		.select('restaurant_id, role, restaurants(*)')
		.order('created_at');
	if (error) throw toApiError(error);
	return (data ?? []) as unknown as Membership[];
}

export const createRestaurant = (name: string, address: string) =>
	rpc<string>('create_restaurant', { p_name: name, p_address: address || null });
export const updateRestaurant = (id: string, patch: Record<string, unknown>) =>
	rpc<void>('update_restaurant', { p_restaurant: id, p_patch: patch });
export const createTables = (rid: string, prefix: string, from: number, to: number) =>
	rpc<{ id: string; label: string; code: string }[]>('create_tables', {
		p_restaurant: rid,
		p_prefix: prefix,
		p_from: from,
		p_to: to
	});
export const addMember = (rid: string, email: string, role: 'owner' | 'staff') =>
	rpc<void>('add_member', { p_restaurant: rid, p_email: email, p_role: role });
export const floor = (rid: string) => rpc<FloorTable[]>('dashboard_floor', { p_restaurant: rid });
export const openBill = (tableId: string) => rpc<string>('open_bill', { p_table: tableId });
export const addItem = (
	bill: string,
	name: string,
	priceCents: number,
	qty: number,
	vatBps: number
) =>
	rpc<string>('add_bill_item', {
		p_bill: bill,
		p_name: name,
		p_unit_price_cents: priceCents,
		p_qty: qty,
		p_vat_rate_bps: vatBps
	});
export const updateItem = (item: string, patch: Record<string, unknown>) =>
	rpc<void>('update_bill_item', { p_item: item, p_patch: patch });
export const voidItem = (item: string) => rpc<void>('void_bill_item', { p_item: item });
export const setDiscount = (bill: string, cents: number) =>
	rpc<void>('set_bill_discount', { p_bill: bill, p_discount_cents: cents });
export const closeBill = (bill: string) => rpc<void>('close_bill', { p_bill: bill });
export const reopenBill = (bill: string) => rpc<void>('reopen_bill', { p_bill: bill });
export const recordCash = (bill: string, cents: number, method: 'cash' | 'terminal') =>
	rpc<string>('record_external_payment', { p_bill: bill, p_amount_cents: cents, p_method: method });
export const recordCashItems = (
	bill: string,
	units: { itemId: string; unit: number }[],
	method: 'cash' | 'terminal'
) =>
	rpc<string>('record_external_item_payment', { p_bill: bill, p_units: units, p_method: method });
export const cancelPending = (payment: string) =>
	rpc<void>('cancel_pending_payment', { p_payment: payment });
export const reportPayments = (rid: string, from: string, to: string) =>
	rpc<ReportRow[]>('report_payments', { p_restaurant: rid, p_from: from, p_to: to });

export async function tablesOf(rid: string) {
	const { data, error } = await supabase()
		.from('tables')
		.select('id, label, code, active')
		.eq('restaurant_id', rid)
		.eq('active', true)
		.order('label');
	if (error) throw toApiError(error);
	return data as { id: string; label: string; code: string; active: boolean }[];
}

export async function billDetail(billId: string) {
	const sb = supabase();
	const [b, items, pays] = await Promise.all([
		sb
			.from('bills')
			.select('id, status, discount_cents, version, table_id, opened_at')
			.eq('id', billId)
			.single(),
		sb
			.from('bill_items')
			.select('id, name, unit_price_cents, qty, vat_rate_bps, voided, position')
			.eq('bill_id', billId)
			.order('position'),
		sb
			.from('payments')
			.select(
				'id, kind, method, status, amount_cents, tip_cents, refunded_cents, refunded_tip_cents, created_at, guest_id'
			)
			.eq('bill_id', billId)
			.order('created_at')
	]);
	for (const r of [b, items, pays]) if (r.error) throw toApiError(r.error);
	return {
		bill: b.data as {
			id: string;
			status: string;
			discount_cents: number;
			version: number;
			table_id: string;
			opened_at: string;
		},
		items: (items.data ?? []) as BillItemRow[],
		payments: (pays.data ?? []) as PaymentRow[]
	};
}

async function callFunction<T>(name: string, body: unknown): Promise<T> {
	const { data } = await supabase().auth.getSession();
	const jwt = data.session?.access_token;
	if (!jwt) throw new ApiError('not_authenticated');
	let res: Response;
	try {
		res = await fetch(functionsUrl(name), {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				apikey: env.PUBLIC_SUPABASE_ANON_KEY,
				Authorization: `Bearer ${jwt}`
			},
			body: JSON.stringify(body)
		});
	} catch {
		throw new ApiError('network');
	}
	const out = await res.json().catch(() => ({}));
	if (!res.ok) throw new ApiError(typeof out.error === 'string' ? out.error : 'generic');
	return out as T;
}

/** Owner refunds go through the `refund` Edge Function (Stripe) — amounts are validated in the DB. */
export const refundPayment = (
	paymentId: string,
	amountCents: number,
	tipCents: number,
	reason: string
) =>
	callFunction<{ refundId: string; status: string }>('refund', {
		paymentId,
		amountCents,
		tipCents,
		reason: reason || undefined
	});
export const connectStart = (restaurantId: string) =>
	callFunction<{ url: string }>('connect-onboarding', { restaurantId, action: 'start' });
export const connectStatus = (restaurantId: string) =>
	callFunction<{ connected: boolean; chargesEnabled: boolean }>('connect-onboarding', {
		restaurantId,
		action: 'status'
	});
export const setPaymentMode = (restaurantId: string, mode: 'connect' | 'platform_only_test_mode') =>
	callFunction<{ paymentMode: string }>('connect-onboarding', {
		restaurantId,
		action: 'set_mode',
		mode
	});
