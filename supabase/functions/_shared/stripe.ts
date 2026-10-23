// Minimal Stripe REST client (fetch-based, no SDK). v1 = form-encoded, v2 = JSON.
// The secret key only ever lives in this server-side runtime.

export const STRIPE_V2_VERSION = '2026-09-30.endive';

export class StripeError extends Error {
	constructor(
		readonly status: number,
		readonly code: string | undefined,
		message: string,
	) {
		super(message);
		this.name = 'StripeError';
	}
}

export interface StripeRequest {
	method: 'GET' | 'POST';
	path: string;
	params?: Record<string, unknown>;
	account?: string | null;
	idempotencyKey?: string;
}

export type StripeClient = (req: StripeRequest) => Promise<Record<string, unknown>>;

/** Flattens nested params into Stripe's form encoding: a[b][0]=c. */
export function formEncode(params: Record<string, unknown>, prefix = ''): string[] {
	const out: string[] = [];
	for (const [k, v] of Object.entries(params)) {
		if (v === undefined || v === null) continue;
		const key = prefix ? `${prefix}[${k}]` : k;
		if (Array.isArray(v)) v.forEach((x, i) => out.push(...formEncode({ [i]: x }, key)));
		else if (typeof v === 'object') out.push(...formEncode(v as Record<string, unknown>, key));
		else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
	}
	return out;
}

export function createStripeClient(secretKey: string, fetchImpl: typeof fetch = fetch): StripeClient {
	if (!secretKey.startsWith('sk_test_')) {
		// This MVP runs in Stripe test mode only (see docs/COMPLIANCE.md).
		throw new Error('Refusing to start: only Stripe test-mode keys are allowed');
	}
	return async ({ method, path, params, account, idempotencyKey }) => {
		const v2 = path.startsWith('/v2/');
		const headers: Record<string, string> = { Authorization: `Bearer ${secretKey}` };
		if (account) headers['Stripe-Account'] = account;
		if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
		let url = `https://api.stripe.com${path}`;
		let body: string | undefined;
		if (v2) {
			headers['Stripe-Version'] = STRIPE_V2_VERSION;
			if (method === 'POST') {
				headers['Content-Type'] = 'application/json';
				body = JSON.stringify(params ?? {});
			} else if (params) url += '?' + formEncode(params).join('&');
		} else if (method === 'POST') {
			headers['Content-Type'] = 'application/x-www-form-urlencoded';
			body = formEncode(params ?? {}).join('&');
		} else if (params) url += '?' + formEncode(params).join('&');
		const res = await fetchImpl(url, { method, headers, body });
		const json = (await res.json()) as Record<string, unknown>;
		if (!res.ok) {
			const err = (json.error ?? {}) as Record<string, string>;
			throw new StripeError(res.status, err.code, err.message ?? `Stripe error ${res.status}`);
		}
		return json;
	};
}
