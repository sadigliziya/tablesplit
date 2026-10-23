import type { Session } from '@supabase/supabase-js';
import { supabase } from '#lib/supabase.js';
import { current } from './current.svelte.js';

/** Dashboard session (Supabase Auth, email one-time code). */
export const auth = $state<{ ready: boolean; session: Session | null }>({
	ready: false,
	session: null
});

let started = false;
export function startAuth() {
	if (started) return;
	started = true;
	const sb = supabase();
	sb.auth.getSession().then(({ data }) => {
		auth.session = data.session;
		auth.ready = true;
	});
	sb.auth.onAuthStateChange((_event, session) => {
		// Another user (or none) on a shared device: drop the previous user's restaurants and role.
		if (session?.user.id !== auth.session?.user.id) {
			current.list = [];
			current.membership = null;
			current.loaded = false;
		}
		auth.session = session;
		auth.ready = true;
	});
}

export async function sendCode(email: string) {
	const { error } = await supabase().auth.signInWithOtp({
		email,
		options: { shouldCreateUser: true, emailRedirectTo: `${location.origin}/dashboard` }
	});
	if (error) throw error;
}

export async function verifyCode(email: string, token: string) {
	const { error } = await supabase().auth.verifyOtp({ email, token, type: 'email' });
	if (error) throw error;
}

export async function signOut() {
	current.list = [];
	current.membership = null;
	current.loaded = false;
	// 'local' clears this device even when the server call fails (offline, expired token).
	await supabase()
		.auth.signOut({ scope: 'local' })
		.catch(() => undefined);
	auth.session = null;
}
