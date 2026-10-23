<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { createRestaurant } from '#lib/api/staff.js';
	import { errorKey } from '#lib/api/errors.js';
	import { current, loadMemberships } from '#lib/dashboard/current.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Skeleton from '#lib/ui/Skeleton.svelte';

	let name = $state('');
	let address = $state('');
	let busy = $state(false);

	onMount(() => loadMemberships().catch((e) => toast.error(t(errorKey(e)))));

	async function create(e: Event) {
		e.preventDefault();
		busy = true;
		try {
			const id = await createRestaurant(name.trim(), address.trim());
			await goto(`/dashboard/${id}/setup`);
		} catch (err) {
			toast.error(t(errorKey(err)));
		} finally {
			busy = false;
		}
	}
</script>

<div class="grid gap-6 md:grid-cols-2">
	<section>
		<h1 class="mb-3 text-xl font-semibold">{t('dash.restaurants')}</h1>
		{#if !current.loaded}
			<Skeleton lines={2} />
		{:else if current.list.length === 0}
			<p class="text-muted">{t('dash.noRestaurants')}</p>
		{:else}
			<ul class="space-y-2">
				{#each current.list as m (m.restaurant_id)}
					<li>
						<a
							class="flex items-center justify-between rounded-lg bg-raised p-4 shadow-[var(--shadow-card)] hover:bg-sunken"
							href="/dashboard/{m.restaurant_id}"
						>
							<span class="font-medium">{m.restaurants.name}</span>
							<span class="text-sm text-muted"
								>{t(m.role === 'owner' ? 'dash.role.owner' : 'dash.role.staff')}</span
							>
						</a>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
	<section class="rounded-lg bg-raised p-5 shadow-[var(--shadow-card)]">
		<h2 class="mb-3 text-lg font-semibold">{t('dash.create')}</h2>
		<form class="space-y-3" onsubmit={create}>
			<label class="block text-sm"
				>{t('dash.name')}<input
					required
					maxlength="120"
					class="mt-1 min-h-11 w-full rounded-md border border-line bg-surface px-3"
					bind:value={name}
				/></label
			>
			<label class="block text-sm"
				>{t('dash.address')}<input
					maxlength="300"
					class="mt-1 min-h-11 w-full rounded-md border border-line bg-surface px-3"
					bind:value={address}
				/></label
			>
			<Button type="submit" loading={busy}>{t('dash.create')}</Button>
		</form>
	</section>
</div>
