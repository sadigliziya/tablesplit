import type { MessageKey } from '#lib/i18n/index.svelte.js';

/** Error code returned by an RPC / Edge Function (first word of the Postgres message). */
export class ApiError extends Error {
	constructor(readonly code: string) {
		super(code);
		this.name = 'ApiError';
	}
}

export function toApiError(e: unknown): ApiError {
	if (e instanceof ApiError) return e;
	const msg = (e as { message?: string })?.message ?? String(e);
	const code = msg.split(/[\s:]/)[0];
	if (/fetch|network|Failed to fetch/i.test(msg)) return new ApiError('network');
	return new ApiError(/^[a-z_]+$/.test(code) ? code : 'generic');
}

export function errorKey(e: unknown): MessageKey {
	const code = toApiError(e).code;
	const known = [
		'unit_taken',
		'unit_paid',
		'already_claimed',
		'bill_not_payable',
		'nothing_to_pay',
		'amount_exceeds_open',
		'rate_limited',
		'invalid_session',
		'restaurant_not_ready',
		'payments_not_configured',
		'network'
	];
	return (known.includes(code) ? `error.${code}` : 'error.generic') as MessageKey;
}
