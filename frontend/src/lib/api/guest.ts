import { functionsUrl, supabase } from '#lib/supabase.js';
import * as env from '$app/env/public';
import { ApiError, toApiError } from './errors.js';
import type { BillJson, PayMode, QuoteJson, TableView, TipJson } from '#lib/guest/types.js';

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
	try {
		const { data, error } = await supabase().rpc(fn, args);
		if (error) throw new ApiError(toApiError(error).code);
		return data as T;
	} catch (e) {
		throw toApiError(e);
	}
}

export const getTableBill = (code: string, token: string | null) =>
	rpc<TableView>('get_table_bill', { p_code: code, p_guest_token: token });
export const joinTable = (code: string, name: string) =>
	rpc<{ guestToken: string; guestId: string; name: string; color: number }>('join_table', {
		p_code: code,
		p_display_name: name
	});
export const claimItem = (
	code: string,
	token: string,
	itemId: string,
	unit: number,
	shared: boolean
) =>
	rpc<BillJson>('claim_item', {
		p_code: code,
		p_guest_token: token,
		p_item_id: itemId,
		p_unit: unit,
		p_shared: shared
	});
export const releaseClaim = (code: string, token: string, itemId: string, unit: number) =>
	rpc<BillJson>('release_claim', {
		p_code: code,
		p_guest_token: token,
		p_item_id: itemId,
		p_unit: unit
	});
export const quotePayment = (
	code: string,
	token: string,
	mode: PayMode,
	tip: TipJson,
	roundUp: boolean
) =>
	rpc<QuoteJson>('quote_payment', {
		p_code: code,
		p_guest_token: token,
		p_mode: mode,
		p_tip: tip,
		p_round_up: roundUp
	});
export const startDemo = () => rpc<{ code: string }>('start_demo', {});
export const demoStep = (code: string) =>
	rpc<{ action: string; name?: string }>('demo_simulate_step', { p_code: code });

export interface CreatedPayment {
	paymentId: string;
	clientSecret: string;
	amountCents: number;
	tipCents: number;
	totalCents: number;
	stripeAccount: string | null;
}

/** Only ids and the chosen split are sent; the server computes every amount. */
export async function createPayment(body: {
	code: string;
	guestToken: string;
	mode: PayMode;
	tip: TipJson;
	roundUp: boolean;
	receiptEmail?: string;
}): Promise<CreatedPayment> {
	let res: Response;
	try {
		res = await fetch(functionsUrl('create-payment'), {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', apikey: env.PUBLIC_SUPABASE_ANON_KEY ?? '' },
			body: JSON.stringify(body)
		});
	} catch {
		throw new ApiError('network');
	}
	const out = await res.json().catch(() => ({}));
	if (!res.ok) throw new ApiError(typeof out.error === 'string' ? out.error : 'generic');
	return out as CreatedPayment;
}
