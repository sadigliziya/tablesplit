// Stripe webhook signature verification (scheme v1: HMAC-SHA256 over "<t>.<payload>").

const enc = new TextEncoder();

async function hmacHex(secret: string, data: string): Promise<string> {
	const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
		'sign',
	]);
	const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
	return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

/** Returns true if `header` carries a valid v1 signature for `payload` within `toleranceSec`. */
export async function verifyStripeSignature(
	payload: string,
	header: string | null,
	secret: string,
	nowSec = Math.floor(Date.now() / 1000),
	toleranceSec = 300,
): Promise<boolean> {
	if (!header || !secret) return false;
	const parts = header.split(',').map((p) => p.trim().split('='));
	const t = Number(parts.find(([k]) => k === 't')?.[1]);
	const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
	if (!Number.isFinite(t) || sigs.length === 0) return false;
	if (Math.abs(nowSec - t) > toleranceSec) return false;
	const expected = await hmacHex(secret, `${t}.${payload}`);
	return sigs.some((s) => timingSafeEqual(s, expected));
}

/** Builds a signature header (used by tests and the local integration harness). */
export async function signPayload(payload: string, secret: string, t = Math.floor(Date.now() / 1000)) {
	return `t=${t},v1=${await hmacHex(secret, `${t}.${payload}`)}`;
}
