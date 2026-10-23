<script lang="ts">
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { errorKey } from '#lib/api/errors.js';
	import { current, loadMemberships } from '#lib/dashboard/current.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Banner from '#lib/ui/Banner.svelte';
	import Skeleton from '#lib/ui/Skeleton.svelte';

	let { children } = $props();
	const rid = $derived(page.params.rid ?? '');
	$effect(() => {
		loadMemberships(rid).catch((e) => toast.error(t(errorKey(e))));
	});
	const tabs = $derived(
		[
			{ href: `/dashboard/${rid}`, label: t('dash.nav.floor'), owner: false },
			{ href: `/dashboard/${rid}/setup`, label: t('dash.nav.setup'), owner: true },
			{ href: `/dashboard/${rid}/reports`, label: t('dash.nav.reports'), owner: true }
		].filter((x) => !x.owner || current.membership?.role === 'owner')
	);
	const r = $derived(current.membership?.restaurants);
</script>

{#if !current.loaded}
	<Skeleton lines={3} />
{:else if !current.membership || !r}
	<Banner tone="error">{t('dash.notFound')}</Banner>
{:else}
	<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
		<h1 class="text-2xl font-semibold">{r.name}</h1>
		<nav class="flex gap-1 rounded-lg bg-sunken p-1" aria-label={r.name}>
			{#each tabs as tab (tab.href)}
				<a
					href={tab.href}
					aria-current={page.url.pathname === tab.href ? 'page' : undefined}
					class="min-h-10 rounded-md px-3 py-2 text-sm font-medium aria-[current=page]:bg-raised aria-[current=page]:shadow-sm"
					>{tab.label}</a
				>
			{/each}
		</nav>
	</div>
	{#if r.payment_mode === 'platform_only_test_mode'}
		<div class="mb-4"><Banner tone="demo">{t('dash.platformTest')}</Banner></div>
	{:else if r.payment_mode === 'connect' && !r.stripe_charges_enabled}
		<div class="mb-4"><Banner tone="warn">{t('dash.notConnected')}</Banner></div>
	{/if}
	{@render children()}
{/if}
