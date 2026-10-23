// Production wiring: builds Deps from the Edge Runtime environment and serves a handler.
import { corsHeaders, json } from './http.ts';
import type { Deps, Handler } from './common.ts';
import { createRpc } from './rpc.ts';
import { createStripeClient } from './stripe.ts';

export function depsFromEnv(): Deps {
	const env = (k: string) => Deno.env.get(k) ?? '';
	const url = env('SUPABASE_URL');
	const anon = env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY');
	const stripeKey = env('STRIPE_SECRET_KEY');
	return {
		rpc: createRpc(url, env('SUPABASE_SERVICE_ROLE_KEY') || env('SUPABASE_SECRET_KEY'), anon),
		// test-mode keys only; without a key the payment endpoints answer 503 instead of crashing
		stripe: stripeKey.startsWith('sk_test_') ? createStripeClient(stripeKey) : null,
		webhookSecrets: { platform: env('STRIPE_WEBHOOK_SECRET_PLATFORM'), connect: env('STRIPE_WEBHOOK_SECRET_CONNECT') },
		appUrl: env('APP_URL') || 'https://tablesplit-app.vercel.app',
		getUser: async (jwt) => {
			const res = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${jwt}` } });
			if (!res.ok) return null;
			const u = await res.json();
			return typeof u?.id === 'string' ? { id: u.id, email: u.email } : null;
		},
	};
}

export function serve(handler: Handler) {
	const deps = depsFromEnv();
	Deno.serve((req) => {
		if (req.method === 'OPTIONS') return Promise.resolve(new Response('ok', { headers: corsHeaders(req) }));
		if (req.method !== 'POST') return Promise.resolve(json(req, { error: 'method_not_allowed' }, 405));
		return handler(req, deps);
	});
}
