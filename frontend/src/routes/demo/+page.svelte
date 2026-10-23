<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { startDemo } from '#lib/api/guest.js';
	import { errorKey } from '#lib/api/errors.js';
	import { BRAND_NAME } from '#lib/config/brand.js';
	import GuestTable from '#lib/guest/GuestTable.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import Banner from '#lib/ui/Banner.svelte';
	import Skeleton from '#lib/ui/Skeleton.svelte';

	// Each visitor gets an isolated demo table that expires after 2 hours (reused within the tab).
	let code = $state<string | null>(null);
	let error = $state<string | null>(null);
	const embed = page.url.searchParams.get('embed') === '1';

	onMount(async () => {
		try {
			const saved = sessionStorage.getItem('ts.demo');
			code = saved ?? (await startDemo()).code;
			sessionStorage.setItem('ts.demo', code);
		} catch (e) {
			error = t(errorKey(e));
		}
	});
</script>

<svelte:head>
	<title>{t('demo.title')} · {BRAND_NAME}</title>
	<meta name="description" content={t('land.hero.phoneNote')} />
</svelte:head>

{#if code}
	<GuestTable
		{code}
		embedded={embed}
		simulate={embed || page.url.searchParams.get('simulate') === '1'}
	/>
{:else if error}
	<div class="mx-auto max-w-md p-4"><Banner tone="error">{error}</Banner></div>
{:else}
	<div class="mx-auto max-w-md space-y-3 p-4">
		<p class="text-muted" role="status">{t('demo.starting')}</p>
		<Skeleton lines={5} />
	</div>
{/if}
