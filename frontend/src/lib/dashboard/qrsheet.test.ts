import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { SITE_URL, publicOrigin } from '#lib/config/site.js';
import { buildQrSheet, tableUrl } from './qrsheet.js';

describe('QR sheet', () => {
	it('puts four tables on each A4 page with permanent URLs', async () => {
		const tables = Array.from({ length: 5 }, (_, i) => ({
			label: `Tisch ${i + 1}`,
			code: `code${i}`
		}));
		const bytes = await buildQrSheet('Café Müller', tables, 'https://tablesplit-app.vercel.app/');
		const pdf = await PDFDocument.load(bytes);
		expect(pdf.getPageCount()).toBe(2);
		const { width, height } = pdf.getPage(0).getSize();
		expect(Math.round(width)).toBe(595);
		expect(Math.round(height)).toBe(842);
		expect(tableUrl('https://tablesplit-app.vercel.app/', 'abc')).toBe(
			'https://tablesplit-app.vercel.app/t/abc'
		);
	});
	it('renders Turkish names instead of failing on letters Helvetica lacks', async () => {
		const bytes = await buildQrSheet(
			'Kebapçı Şükrü Ağa',
			[{ label: 'Masa ı 1 ✓', code: 'x' }],
			'https://tablesplit-app.vercel.app'
		);
		expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
	});
	it('prints production URLs from preview deployments', () => {
		expect(publicOrigin('https://tablesplit-git-x-sadigliziyas-projects.vercel.app')).toBe(
			SITE_URL
		);
		expect(publicOrigin('http://localhost:5173')).toBe('http://localhost:5173');
	});
});
