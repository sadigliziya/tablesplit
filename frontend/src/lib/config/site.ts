/** Production origin. Printed QR codes must outlive preview deployments, so they always use this. */
export const SITE_URL = 'https://tablesplit-app.vercel.app';

/** Origin for permanent links: production on any *.vercel.app deployment, else the current origin (dev). */
export function publicOrigin(origin: string): string {
	return /\.vercel\.app$/.test(new URL(origin).hostname) ? SITE_URL : origin;
}
