<script lang="ts">
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import * as api from '#lib/api/staff.js';
	import { errorKey } from '#lib/api/errors.js';
	import { current, isOwner, loadMemberships } from '#lib/dashboard/current.svelte.js';
	import { buildQrSheet, downloadBytes } from '#lib/dashboard/qrsheet.js';
	import { publicOrigin } from '#lib/config/site.js';
	import { percent, t } from '#lib/i18n/index.svelte.js';
	import Banner from '#lib/ui/Banner.svelte';
	import Button from '#lib/ui/Button.svelte';

	const rid = $derived(page.params.rid ?? '');
	const r = $derived(current.membership?.restaurants);

	let name = $state('');
	let address = $state('');
	let accent = $state('#0F766E');
	let tips = $state('0, 5, 10');
	let vats = $state('7, 19');
	let defaultVat = $state('19');
	let prefix = $state('Tisch');
	let from = $state(1);
	let to = $state(10);
	let tables = $state<{ id: string; label: string; code: string }[]>([]);
	let memberEmail = $state('');
	let memberRole = $state<'staff' | 'owner'>('staff');
	let stripeState = $state<{ connected: boolean; chargesEnabled: boolean } | null>(null);
	let busy = $state(false);
	let initialised = '';

	$effect(() => {
		if (r && initialised !== r.id) {
			initialised = r.id;
			name = r.name;
			address = r.address ?? '';
			accent = r.accent_color;
			tips = r.tip_presets_bps.map((b) => percent(b, 'en')).join(', ');
			vats = r.vat_rates_bps.map((b) => percent(b, 'en')).join(', ');
			defaultVat = percent(r.default_vat_bps, 'en');
			api
				.tablesOf(r.id)
				.then((x) => (tables = x))
				.catch(() => undefined);
		}
	});

	/** "7, 19" → [700, 1900] (basis points, integers only). */
	function bpsList(s: string): number[] | null {
		const parts = s.split(/[,;\s]+/).filter(Boolean);
		const out = parts.map((p) => {
			const m = p.replace(',', '.').match(/^(\d{1,3})(?:\.(\d{1,2}))?$/);
			return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : NaN;
		});
		return out.length && out.every((x) => Number.isInteger(x) && x >= 0 && x <= 10000) ? out : null;
	}

	async function run(fn: () => Promise<unknown>, ok = true) {
		busy = true;
		try {
			await fn();
			if (ok) toast.success(t('dash.saved'));
		} catch (e) {
			toast.error(t(errorKey(e)));
		} finally {
			busy = false;
		}
	}

	function saveDetails(e: Event) {
		e.preventDefault();
		const tipList = bpsList(tips);
		const vatList = bpsList(vats);
		const def = bpsList(defaultVat)?.[0];
		if (!tipList || !vatList || def === undefined || !/^#[0-9a-fA-F]{6}$/.test(accent))
			return toast.error(t('error.generic'));
		run(async () => {
			await api.updateRestaurant(rid, {
				name,
				address,
				accentColor: accent,
				tipPresetsBps: tipList,
				vatRatesBps: vatList,
				defaultVatBps: def
			});
			await loadMemberships(rid);
		});
	}
	function createTables(e: Event) {
		e.preventDefault();
		run(async () => {
			await api.createTables(rid, prefix, from, to);
			tables = await api.tablesOf(rid);
		});
	}
	function qr() {
		run(
			async () =>
				downloadBytes(
					await buildQrSheet(r?.name ?? '', tables, publicOrigin(location.origin)),
					'qr-codes.pdf'
				),
			false
		);
	}
	function connect() {
		run(async () => {
			const { url } = await api.connectStart(rid);
			location.href = url;
		}, false);
	}
	function checkStripe() {
		run(async () => {
			stripeState = await api.connectStatus(rid);
			await loadMemberships(rid);
		}, false);
	}
	function mode(m: 'connect' | 'platform_only_test_mode') {
		run(async () => {
			await api.setPaymentMode(rid, m);
			await loadMemberships(rid);
		});
	}
	function addMember(e: Event) {
		e.preventDefault();
		run(async () => {
			await api.addMember(rid, memberEmail.trim(), memberRole);
			memberEmail = '';
		});
	}

	$effect(() => {
		if (page.url.searchParams.get('stripe') === 'return' && rid) checkStripe();
	});

	const input = 'mt-1 min-h-11 w-full rounded-md border border-line bg-surface px-3';
	const card = 'space-y-3 rounded-lg bg-raised p-5 shadow-[var(--shadow-card)]';
</script>

{#if !isOwner()}
	<Banner tone="error">{t('dash.forbidden')}</Banner>
{:else}
	<div class="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
		<form class={card} onsubmit={saveDetails}>
			<h2 class="text-lg font-semibold">{t('dash.setup.details')}</h2>
			<label class="block text-sm"
				>{t('dash.name')}<input class={input} required maxlength="120" bind:value={name} /></label
			>
			<label class="block text-sm"
				>{t('dash.address')}<input class={input} maxlength="300" bind:value={address} /></label
			>
			<label class="block text-sm"
				>{t('dash.accent')}<input
					class="{input} h-11 p-1"
					type="color"
					bind:value={accent}
				/></label
			>
			<label class="block text-sm"
				>{t('dash.tipPresets')}<input class={input} bind:value={tips} /></label
			>
			<label class="block text-sm"
				>{t('dash.vatRates')}<input class={input} bind:value={vats} /></label
			>
			<label class="block text-sm"
				>{t('dash.defaultVat')}<input class={input} bind:value={defaultVat} /></label
			>
			<Button type="submit" loading={busy}>{t('dash.save')}</Button>
		</form>

		<div class="space-y-4">
			<form class={card} onsubmit={createTables}>
				<h2 class="text-lg font-semibold">{t('dash.setup.tables')}</h2>
				<div class="grid grid-cols-3 gap-2">
					<label class="text-sm"
						>{t('dash.tables.prefix')}<input
							class={input}
							maxlength="30"
							bind:value={prefix}
						/></label
					>
					<label class="text-sm"
						>{t('dash.tables.from')}<input
							class={input}
							type="number"
							min="0"
							bind:value={from}
						/></label
					>
					<label class="text-sm"
						>{t('dash.tables.to')}<input
							class={input}
							type="number"
							min="0"
							bind:value={to}
						/></label
					>
				</div>
				<Button type="submit" variant="secondary" loading={busy}>{t('dash.tables.create')}</Button>
				<p class="text-sm text-muted">{t('dash.tables.count', { n: tables.length })}</p>
			</form>

			<section class={card}>
				<h2 class="text-lg font-semibold">{t('dash.setup.qr')}</h2>
				<p class="text-sm text-muted">{t('dash.qr.note')}</p>
				<Button variant="secondary" disabled={!tables.length} loading={busy} onclick={qr}
					>{t('dash.qr.download')}</Button
				>
			</section>

			<section class={card}>
				<h2 class="text-lg font-semibold">{t('dash.setup.payments')}</h2>
				<p class="text-sm text-muted">{t('dash.stripe.why')}</p>
				{#if r?.stripe_charges_enabled}
					<Banner tone="success">{t('dash.stripe.enabled')}</Banner>
				{:else if r?.stripe_account_id || stripeState?.connected}
					<Banner tone="warn">{t('dash.stripe.pending')}</Banner>
				{/if}
				<div class="flex flex-wrap gap-2">
					<Button loading={busy} onclick={connect}>{t('dash.stripe.connect')}</Button>
					<Button variant="secondary" disabled={busy} onclick={checkStripe}
						>{t('dash.stripe.status')}</Button
					>
				</div>
				{#if r?.payment_mode === 'platform_only_test_mode'}
					<Button variant="ghost" disabled={busy} onclick={() => mode('connect')}
						>{t('dash.stripe.useConnect')}</Button
					>
				{:else}
					<Button variant="ghost" disabled={busy} onclick={() => mode('platform_only_test_mode')}
						>{t('dash.stripe.useTest')}</Button
					>
				{/if}
			</section>

			<form class={card} onsubmit={addMember}>
				<h2 class="text-lg font-semibold">{t('dash.setup.team')}</h2>
				<div class="flex gap-2">
					<input
						class="{input} mt-0 flex-1"
						type="email"
						required
						aria-label={t('dash.team.add')}
						placeholder={t('dash.team.add')}
						bind:value={memberEmail}
					/>
					<select
						class="min-h-11 rounded-md border border-line bg-surface px-2"
						aria-label={t('dash.setup.team')}
						bind:value={memberRole}
					>
						<option value="staff">{t('dash.role.staff')}</option><option value="owner"
							>{t('dash.role.owner')}</option
						>
					</select>
				</div>
				<p class="text-xs text-muted">{t('dash.team.note')}</p>
				<Button type="submit" variant="secondary" loading={busy}>{t('dash.save')}</Button>
			</form>
		</div>
	</div>
{/if}
