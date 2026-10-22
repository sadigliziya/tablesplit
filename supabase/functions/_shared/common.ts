// Request handlers for all Edge Functions, written against injected dependencies so the same code
// runs in production, in Deno tests (fakes + recorded Stripe fixtures) and in the local harness.
//
// Money rule: amounts are never taken from the client. create-payment sends only the table code,
// the guest token and the chosen split; the database computes amount, tip and fee.

import type { Rpc } from './rpc.ts';
import type { StripeClient } from './stripe.ts';

export interface Deps {
	rpc: Rpc;
	stripe: StripeClient | null;
	webhookSecrets: { platform?: string; connect?: string };
	appUrl: string;
	getUser: (jwt: string) => Promise<{ id: string; email?: string } | null>;
	nowSec?: () => number;
}

export type Handler = (req: Request, deps: Deps) => Promise<Response>;

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export const str = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;
export const intIn = (v: unknown, min: number, max: number) =>
	typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;

export class BadRequest extends Error {
	constructor() {
		super('bad_request');
	}
}

export async function readJson(req: Request): Promise<Obj> {
	const text = await req.text();
	if (text.length > 10_000) throw new BadRequest();
	try {
		const body = JSON.parse(text);
		if (!isObj(body)) throw new BadRequest();
		return body;
	} catch {
		throw new BadRequest();
	}
}

export function validMode(m: unknown): boolean {
	if (!isObj(m)) return false;
	switch (m.kind) {
		case 'items':
		case 'rest':
			return Object.keys(m).length === 1;
		case 'even':
			return intIn(m.ways, 1, 50);
		case 'custom':
			return intIn(m.cents, 1, 10_000_000);
		default:
			return false;
	}
}

export function validTip(t: unknown): boolean {
	if (!isObj(t)) return false;
	if (t.kind === 'none') return true;
	if (t.kind === 'percent') return intIn(t.bps, 0, 10_000);
	if (t.kind === 'amount') return intIn(t.cents, 0, 1_000_000);
	return false;
}

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function bearer(req: Request): string | null {
	const h = req.headers.get('Authorization') ?? '';
	return h.startsWith('Bearer ') ? h.slice(7) : null;
}

/** Cancels PaymentIntents whose lock expired, then releases their items (best effort). */
export async function sweepExpired(deps: Deps) {
	if (!deps.stripe) return;
	const rows = ((await deps.rpc('svc_expired_intents', { p_limit: 20 })) ?? []) as Obj[];
	for (const r of rows) {
		await deps
			.stripe({
				method: 'POST',
				path: `/v1/payment_intents/${r.payment_intent_id}/cancel`,
				account: (r.stripe_account_id as string) ?? null,
				idempotencyKey: `cancel-${r.payment_intent_id}`,
			})
			.catch(() => undefined);
		await deps.rpc('svc_expire_payment', { p_payment: r.payment_id });
	}
}
