import { expect, test } from '@playwright/test';

// Dashboard flow with a seeded test owner (E2E_OWNER_EMAIL / E2E_OWNER_PASSWORD). The session is
// obtained from the Auth API and injected into storage, because email codes can't be read here.
const email = process.env.E2E_OWNER_EMAIL;
const password = process.env.E2E_OWNER_PASSWORD;
const supabaseUrl = process.env.E2E_SUPABASE_URL ?? 'https://gdtedzqasbozphazzpbj.supabase.co';
const anonKey = process.env.E2E_SUPABASE_ANON_KEY ?? '';

test.skip(
	!email || !password || !anonKey,
	'needs E2E_OWNER_EMAIL, E2E_OWNER_PASSWORD, E2E_SUPABASE_ANON_KEY'
);

test('owner onboards a restaurant, runs a bill to closed and sees it in reports', async ({
	page,
	request
}) => {
	test.setTimeout(120_000);
	const res = await request.post(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
		headers: { apikey: anonKey, 'Content-Type': 'application/json' },
		data: { email, password }
	});
	expect(res.ok()).toBeTruthy();
	const session = await res.json();
	const ref = new URL(supabaseUrl).hostname.split('.')[0];
	await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [
		`sb-${ref}-auth-token`,
		JSON.stringify(session)
	] as const);

	await page.goto('/dashboard?lang=en');
	const name = `E2E Bistro ${Date.now().toString(36)}`;
	await page.getByLabel('Restaurant name').fill(name);
	await page.getByRole('button', { name: 'Create a restaurant' }).click();
	// create_restaurant allows 10 per user per day: more runs than that in one day fail here.
	await expect(page).toHaveURL(/\/setup$/);

	// tables + QR sheet + platform test mode (no connected account in this environment)
	await page.getByLabel('From').fill('1');
	await page.getByLabel('To').fill('2');
	await page.getByRole('button', { name: 'Create tables' }).click();
	await expect(page.getByText('2 tables')).toBeVisible();
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: /Download QR sheet/ }).click();
	expect((await download).suggestedFilename()).toBe('qr-codes.pdf');

	// floor → bill editor
	await page.getByRole('link', { name: 'Floor' }).click();
	await page.getByRole('link', { name: /Tisch 1/ }).click();
	await page.getByRole('button', { name: 'Open a bill' }).click();
	await expect(page.getByText('Book every app payment in your POS')).toBeVisible();
	await page.waitForLoadState('networkidle');
	await page.getByLabel('Item').fill('Schnitzel');
	await page.getByLabel('Price (€)').fill('14,90');
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page.getByText('1 × Schnitzel')).toBeVisible();
	// 375 px rule: no horizontal scrolling on phones
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);
	await page.getByRole('button', { name: 'Whole open amount' }).click();
	await expect(page.getByText(/^Paid$/).first()).toBeVisible();
	await page.getByRole('button', { name: 'Close bill' }).click();
	await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible();

	await page.getByRole('link', { name: /Back/ }).click();
	await expect(page.getByRole('link', { name: /Tisch 1/ })).toContainText('Closed');

	await page.getByRole('link', { name: 'Reports' }).click();
	await expect(page.getByRole('table')).toContainText('€14.90');
	const csv = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export CSV' }).click();
	expect((await csv).suggestedFilename()).toMatch(/^payments_.*\.csv$/);
});
