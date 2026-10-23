import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as env from '$app/env/public';

let client: SupabaseClient | null = null;

/** Browser client with the publishable (anon) key only. Never a service key. */
export function supabase(): SupabaseClient {
	if (!client) {
		const url = env.PUBLIC_SUPABASE_URL;
		const key = env.PUBLIC_SUPABASE_ANON_KEY;
		if (!url || !key)
			throw new Error(
				'Supabase is not configured (PUBLIC_SUPABASE_URL / PUBLIC_SUPABASE_ANON_KEY)'
			);
		client = createClient(url, key, { auth: { persistSession: true, flowType: 'pkce' } });
	}
	return client;
}

export function functionsUrl(name: string): string {
	return `${env.PUBLIC_SUPABASE_URL}/functions/v1/${name}`;
}
