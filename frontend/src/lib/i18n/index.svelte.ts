import { de } from './de.js';
import { en, type MessageKey, type Messages } from './en.js';
import { tr } from './tr.js';

export const LOCALES = ['de', 'en', 'tr'] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_NAMES: Record<Locale, string> = { de: 'Deutsch', en: 'English', tr: 'Türkçe' };
const DICTS: Record<Locale, Messages> = { de, en, tr };
const TAGS: Record<Locale, string> = { de: 'de-DE', en: 'en-IE', tr: 'tr-TR' };
const STORAGE_KEY = 'ts.locale';

export const i18n = $state<{ locale: Locale }>({ locale: 'de' });

export function isLocale(v: unknown): v is Locale {
	return typeof v === 'string' && (LOCALES as readonly string[]).includes(v);
}

/** ?lang= → saved choice → browser languages → German. */
export function detectLocale(url?: URL): Locale {
	const q = url?.searchParams.get('lang');
	if (isLocale(q)) return q;
	try {
		const saved = localStorage.getItem(STORAGE_KEY);
		if (isLocale(saved)) return saved;
	} catch {
		/* storage unavailable */
	}
	if (typeof navigator !== 'undefined') {
		for (const l of navigator.languages ?? [navigator.language]) {
			const base = l.slice(0, 2).toLowerCase();
			if (isLocale(base)) return base;
		}
	}
	return 'de';
}

export function setLocale(l: Locale) {
	i18n.locale = l;
	try {
		localStorage.setItem(STORAGE_KEY, l);
	} catch {
		/* ignore */
	}
	if (typeof document !== 'undefined') document.documentElement.lang = l;
}

export function t(key: MessageKey, params: Record<string, string | number> = {}): string {
	const msg = DICTS[i18n.locale][key] ?? en[key] ?? key;
	return msg.replace(/\{(\w+)\}/g, (_, k) => (k in params ? String(params[k]) : `{${k}}`));
}

/** Formats integer cents for display only (never used for calculations). */
export function money(cents: number, locale: Locale = i18n.locale): string {
	return new Intl.NumberFormat(TAGS[locale], { style: 'currency', currency: 'EUR' }).format(
		cents / 100
	);
}

export function percent(bps: number, locale: Locale = i18n.locale): string {
	return new Intl.NumberFormat(TAGS[locale], { maximumFractionDigits: 2 }).format(bps / 100);
}

export type { MessageKey };
