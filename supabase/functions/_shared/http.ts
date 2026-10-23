// CORS and JSON helpers. Allowed browser origins: production, Vercel previews of this project, localhost.

// Production, this project's previews (team slug pinned) and local dev servers. Auth is by bearer
// token, never cookies, so CORS is defence in depth only. (tablesplit.vercel.app is not ours.)
const ORIGIN_RE =
	/^https:\/\/tablesplit-app\.vercel\.app$|^https:\/\/tablesplit-[a-z0-9-]+-sadigliziyas-projects\.vercel\.app$|^http:\/\/localhost:(5173|4173)$/;

export function corsHeaders(req: Request): Record<string, string> {
	const origin = req.headers.get('Origin') ?? '';
	return {
		'Access-Control-Allow-Origin': ORIGIN_RE.test(origin) ? origin : 'https://tablesplit-app.vercel.app',
		'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
		'Access-Control-Allow-Methods': 'POST, OPTIONS',
		Vary: 'Origin',
	};
}

export function json(req: Request, body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json', ...corsHeaders(req) },
	});
}

/** Maps database error codes to user-safe errors; never leaks internals. */
export function errorResponse(req: Request, e: unknown): Response {
	const msg = e instanceof Error ? e.message : String(e);
	const code = /^[a-z_]+$/.test(msg.split(' ')[0]) ? msg.split(' ')[0] : 'internal_error';
	const known = [
		'nothing_to_pay',
		'invalid_session',
		'table_not_found',
		'bill_not_payable',
		'rate_limited',
		'amount_exceeds_open',
		'invalid_amount',
		'invalid_tip',
		'tip_too_large',
		'restaurant_not_ready',
		'forbidden',
		'not_authenticated',
		'refund_exceeds_payment',
		'payment_not_refundable',
		'invalid_mode',
		'claim_changed',
		'payment_not_found',
		'bad_request',
	];
	const status = code === 'rate_limited' ? 429 : code === 'forbidden' || code === 'not_authenticated' ? 403 : 400;
	if (!known.includes(code)) {
		console.error('internal error:', msg.slice(0, 200));
		return json(req, { error: 'internal_error' }, 500);
	}
	return json(req, { error: code }, status);
}
