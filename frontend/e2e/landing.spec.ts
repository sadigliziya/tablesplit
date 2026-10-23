import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

test('landing: hero, demo phone, ROI with assumptions, legal pages, no horizontal overflow', async ({
	page
}) => {
	await page.goto('/?lang=de');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('zahlen am Tisch');
	await expect(page.locator('iframe')).toHaveCount(0); // demo starts on a tap only
	await page.getByRole('button', { name: /Live-Demo starten/ }).click();
	await expect(page.locator('iframe[src^="/demo?embed=1"]')).toHaveCount(1);
	const roi = page.getByLabel('Rechnungen pro Tag (Annahme)');
	await roi.fill('100');
	await expect(page.getByText(/etwa 30 Personalstunden/)).toBeVisible();
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);

	for (const [path, h] of [
		['/impressum', 'Impressum'],
		['/datenschutz', 'Datenschutzhinweise'],
		['/agb', 'Allgemeine Geschäftsbedingungen']
	]) {
		await page.goto(path);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(h);
		await expect(page.getByText(/PLATZHALTER-VORLAGE|PLACEHOLDER TEMPLATE/)).toBeVisible();
	}
});

test('waitlist: consent is required and a honeypot submission is accepted silently', async ({
	page
}) => {
	await page.goto('/?lang=en#pilot');
	const send = page.getByRole('button', { name: 'Send' });
	await page.getByLabel('Restaurant name').fill('Bot Bistro');
	await page.getByLabel('City').fill('Essen');
	await page.getByLabel('Email').fill('bot@example.invalid');
	await expect(send).toBeDisabled();
	await page.getByRole('checkbox').check();
	// bots fill every field; the database trigger drops these rows without an error
	await page.locator('input[tabindex="-1"]').fill('https://spam.invalid', { force: true });
	await send.click();
	await expect(page.getByRole('status')).toHaveText('Thank you! We will get in touch.');
});

test('design system page renders every component without overflow', async ({ page }) => {
	await page.goto('/design?lang=en');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('design system');
	await page.getByText('Dark', { exact: true }).click();
	await expect(page.locator('main[data-theme="dark"]')).toHaveCount(1);
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
});
