import { defineEnvVars } from '@sveltejs/kit/env';

/**
 * Environment variables (SvelteKit 3 explicit env). Only publishable values exist here: the Stripe
 * secret key and any Supabase service key are never part of the frontend (see docs/SECURITY.md).
 */
const optional = (value: string | undefined) => value ?? '';

export const variables = defineEnvVars({
	PUBLIC_SUPABASE_URL: {
		public: true,
		schema: (v) => {
			if (v && !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(v) && !v.startsWith('http://localhost'))
				throw new Error('invalid Supabase URL');
			return optional(v);
		},
		description: 'Supabase project URL'
	},
	PUBLIC_SUPABASE_ANON_KEY: {
		public: true,
		schema: optional,
		description: 'Supabase publishable (anon) key — safe for browsers, protected by RLS'
	},
	PUBLIC_STRIPE_PUBLISHABLE_KEY: {
		public: true,
		schema: (v) => {
			// This MVP runs Stripe in test mode only.
			if (v && !v.startsWith('pk_test_'))
				throw new Error('only Stripe test-mode publishable keys are allowed');
			return optional(v);
		},
		description: 'Stripe publishable key (test mode)'
	}
});
