<script lang="ts">
	import { BRAND_NAME } from '#lib/config/brand.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Banner from '#lib/ui/Banner.svelte';

	let { children } = $props();
</script>

<svelte:head><meta name="description" content={t('legal.placeholder')} /></svelte:head>

<main class="mx-auto max-w-3xl px-4 py-8 sm:px-6">
	<a href="/" class="font-display text-xl font-semibold tracking-tight">{BRAND_NAME}</a>
	<div class="mt-6"><Banner tone="warn">{t('legal.placeholder')}</Banner></div>
	<article
		lang="de"
		class="mt-6 space-y-4 leading-relaxed [&_h1]:font-display [&_h1]:text-3xl [&_h1]:font-semibold [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc"
	>
		{@render children()}
	</article>
	<nav class="mt-10 flex flex-wrap gap-x-5 text-sm text-muted" aria-label={t('land.footer.legal')}>
		<a class="inline-flex min-h-11 items-center" href="/impressum">{t('land.footer.imprint')}</a>
		<a class="inline-flex min-h-11 items-center" href="/datenschutz">{t('land.footer.privacy')}</a>
		<a class="inline-flex min-h-11 items-center" href="/agb">{t('land.footer.terms')}</a>
	</nav>
</main>
