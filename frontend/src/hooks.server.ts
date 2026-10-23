import type { Handle } from '@sveltejs/kit/hooks';

/** Security headers for server-rendered responses (vercel.json covers static and prerendered files). */
export const handle: Handle = async ({ event, resolve }) => {
	const res = await resolve(event);
	res.headers.set('Content-Security-Policy', "frame-ancestors 'self'");
	res.headers.set('X-Frame-Options', 'SAMEORIGIN');
	res.headers.set('X-Content-Type-Options', 'nosniff');
	res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	return res;
};
