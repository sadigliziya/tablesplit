/** Parses a euro amount typed by staff ("12,50", "12.5", "12") into integer cents, or null. */
export function parseEuros(input: string): number | null {
	const m = input
		.trim()
		.replace(/\s|€/g, '')
		.replace(',', '.')
		.match(/^(\d{1,6})(?:\.(\d{1,2}))?$/);
	if (!m) return null;
	return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

/** Formats cents for CSV export without floating point (de: "1.234,56", en: "1234.56"). */
export function csvAmount(cents: number, german: boolean): string {
	const neg = cents < 0;
	const abs = Math.abs(cents);
	const euros = Math.floor(abs / 100).toString();
	const c = (abs % 100).toString().padStart(2, '0');
	const grouped = german ? euros.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : euros;
	return `${neg ? '-' : ''}${grouped}${german ? ',' : '.'}${c}`;
}
