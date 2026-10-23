// Calls Postgres RPCs through PostgREST. Service RPCs (svc_*) use the runtime's built-in service
// credentials (SUPABASE_SERVICE_ROLE_KEY is injected by the Edge Runtime, never stored anywhere
// else); staff RPCs are called with the end user's own JWT so RLS and membership checks apply.

export type Rpc = (fn: string, args: Record<string, unknown>, userJwt?: string) => Promise<unknown>;

export function createRpc(url: string, serviceKey: string, anonKey: string, fetchImpl: typeof fetch = fetch): Rpc {
	return async (fn, args, userJwt) => {
		const key = userJwt ? anonKey : serviceKey;
		const res = await fetchImpl(`${url}/rest/v1/rpc/${fn}`, {
			method: 'POST',
			headers: {
				apikey: key,
				// new-style sb_secret_ keys are not JWTs and go in `apikey` only
				...(userJwt || !serviceKey.startsWith('sb_') ? { Authorization: `Bearer ${userJwt ?? serviceKey}` } : {}),
				'Content-Type': 'application/json',
			},
			body: JSON.stringify(args),
		});
		const text = await res.text();
		const body = text ? JSON.parse(text) : null;
		if (!res.ok) throw new Error(String((body && (body.message ?? body.error)) || `rpc ${fn} failed`));
		return body;
	};
}
