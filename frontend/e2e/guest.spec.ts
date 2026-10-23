import { expect, test } from '@playwright/test';

// Runs against `pnpm preview` (local build + hosted Supabase) or E2E_BASE_URL (live).

test.use({ viewport: { width: 375, height: 812 } });

test('an invalid table code explains what to do', async ({ page }) => {
	await page.goto('/t/not-a-real-code?lang=en');
	await expect(page.getByText(/table code is not valid/i)).toBeVisible();
});

test('demo: join, claim and share items, the pay bar follows; language switch works', async ({
	page
}) => {
	await page.goto('/demo?lang=en');
	await page.getByPlaceholder(/Your name/).fill('E2E');
	await page.getByRole('button', { name: /^Join$/ }).click();
	await expect(page.getByText(/You are E2E/)).toBeVisible();
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
	await page
		.getByRole('button', { name: /^Pizza Margherita/ })
		.first()
		.click();
	await expect(page.getByRole('button', { name: /^Pizza Margherita/ }).first()).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await page.getByRole('button', { name: /No tip/ }).click();
	await expect(page.getByText('You pay').locator('..')).toContainText('12.50');
	// share the dessert: alone it costs the full price
	await page.getByRole('button', { name: /Share: Tiramisù/ }).click();
	await expect(page.getByText('You pay').locator('..')).toContainText('20.40');
	await page.waitForLoadState('networkidle');
	// tap again to release
	await page
		.getByRole('button', { name: /^Pizza Margherita/ })
		.first()
		.click();
	await expect(page.getByText('You pay').locator('..')).toContainText('7.90');
	// open the sheet and see the server-checked summary
	await page
		.getByRole('button', { name: /Pay €|€.*Pay|Pay/ })
		.last()
		.click();
	await expect(page.getByRole('dialog')).toContainText('Your share');
	await page.keyboard.press('Escape');
	await page.getByLabel('Language').selectOption('de');
	await expect(page.getByText('Du zahlst')).toBeVisible();
});

test('demo: simulated friends join and claim in real time', async ({ page }) => {
	await page.goto('/demo?lang=en');
	await page
		.getByRole('button', { name: /Join without|^Join$/ })
		.first()
		.click();
	await page.getByRole('button', { name: /Simulate friends/ }).click();
	await expect(page.getByText(/Taken by|shared by/).first()).toBeVisible({ timeout: 30_000 });
});
