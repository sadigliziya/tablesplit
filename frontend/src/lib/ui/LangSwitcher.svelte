<script lang="ts">
	import { i18n, LOCALE_NAMES, LOCALES, setLocale, t } from '#lib/i18n/index.svelte.js';
</script>

<label class="inline-flex items-center gap-1 text-sm text-muted">
	<span class="sr-only">{t('lang.label')}</span>
	<select
		class="min-h-11 rounded-md border border-line bg-raised px-2 text-ink"
		value={i18n.locale}
		onchange={(e) =>
			setLocale((e.currentTarget as HTMLSelectElement).value as (typeof LOCALES)[number])}
	>
		{#each LOCALES as l (l)}
			<option value={l}>{LOCALE_NAMES[l]}</option>
		{/each}
	</select>
</label>
