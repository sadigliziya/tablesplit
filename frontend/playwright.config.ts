import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: 'e2e',
	timeout: 30_000,
	use: {
		baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:4173',
		...devices['iPhone 13'],
		browserName: 'chromium',
		launchOptions: process.env.PW_CHROMIUM_PATH
			? { executablePath: process.env.PW_CHROMIUM_PATH }
			: undefined
	},
	webServer: process.env.E2E_BASE_URL
		? undefined
		: { command: 'pnpm build && pnpm preview --port 4173', port: 4173, timeout: 180_000 }
});
