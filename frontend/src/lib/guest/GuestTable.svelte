<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import { claimItem, demoStep, getTableBill, joinTable, releaseClaim } from '#lib/api/guest.js';
	import { errorKey, toApiError } from '#lib/api/errors.js';
	import { BRAND_NAME } from '#lib/config/brand.js';
	import { computeTip } from '#lib/core/tip.js';
	import { money, percent, t } from '#lib/i18n/index.svelte.js';
	import { supabase } from '#lib/supabase.js';
	import Banner from '#lib/ui/Banner.svelte';
	import Button from '#lib/ui/Button.svelte';
	import ClaimDots from '#lib/ui/ClaimDots.svelte';
	import LangSwitcher from '#lib/ui/LangSwitcher.svelte';
	import Money from '#lib/ui/Money.svelte';
	import Skeleton from '#lib/ui/Skeleton.svelte';
	import PaySheet from './PaySheet.svelte';
	import { clearToken, loadToken, saveToken } from './session.js';
	import type { BillJson, TableView, TipJson } from './types.js';
	import { claimants, itemChanges, myItemsTotal, optimistic, rows, type UnitRow } from './view.js';
	import { parseEuros } from '#lib/dashboard/money.js';

	let {
		code,
		embedded = false,
		simulate = false
	}: { code: string; embedded?: boolean; simulate?: boolean } = $props();

	let view = $state<TableView | null>(null);
	let bill = $state<BillJson | null>(null);
	let loadError = $state<string | null>(null);
	let token = $state<string | null>(null);
	let name = $state('');
	let joining = $state(false);
	let live = $state(false);
	let online = $state(true);
	let sheetOpen = $state(false);
	let notice = $state<string[]>([]);
	let paid = $state<{ amountCents: number; tipCents: number } | null>(null);
	const pending = new SvelteSet<string>();
	let tipKind = $state<'none' | number | 'custom'>(1000);
	let customTip = $state('');
	let roundUp = $state(false);
	let simulating = $state(false);
	onMount(() => (simulating = simulate));

	const me = $derived(view?.me ?? null);
	const unitRows = $derived(bill ? rows(bill, me?.id ?? null) : []);
	const itemsCents = $derived(
		bill && !pending.size && bill.myItemsQuote
			? bill.myItemsQuote.subtotalCents
			: bill
				? myItemsTotal(bill, me?.id ?? null)
				: 0
	);
	const tip = $derived<TipJson>(
		tipKind === 'none'
			? { kind: 'none' }
			: tipKind === 'custom'
				? { kind: 'amount', cents: parseEuros(customTip) ?? 0 }
				: { kind: 'percent', bps: tipKind }
	);
	const tipCents = $derived.by(() => {
		try {
			return computeTip(itemsCents, tip, roundUp);
		} catch {
			return 0;
		}
	});
	// tenant-controlled value goes into a style attribute: accept only #rrggbb
	const accent = $derived(
		/^#[0-9a-fA-F]{6}$/.test(view?.restaurant.accentColor ?? '')
			? view!.restaurant.accentColor
			: '#0F766E'
	);
	const confirmed = $derived(
		!!bill?.myPayments.some((p) => p.status === 'succeeded' || p.status === 'partially_refunded')
	);
	const presets = $derived(view?.restaurant.tipPresetsBps ?? [0, 500, 1000]);
	const isOpen = $derived(!!bill && ['open', 'partially_paid', 'reopened'].includes(bill.status));
	const testMode = $derived(true); // this MVP only runs Stripe in test mode (ADR-002, COMPLIANCE.md)

	let channel: ReturnType<ReturnType<typeof supabase>['channel']> | null = null;
	let poll: ReturnType<typeof setInterval> | null = null;
	let simTimer: ReturnType<typeof setInterval> | null = null;
	let refreshTimer: ReturnType<typeof setTimeout> | null = null;

	/** Server bills arrive out of order (parallel taps, realtime refetches): never go back in version. */
	let appliedVersion = 0;
	function apply(next: BillJson | null) {
		if (next && bill && next.id === bill.id && next.version < appliedVersion) return;
		appliedVersion = next?.version ?? 0;
		bill = next;
	}

	async function refresh() {
		try {
			const next = await getTableBill(code, token);
			if (next.error) {
				loadError = t('guest.notFound');
				return;
			}
			if (token && !next.me && next.bill) {
				// session expired or a new bill started on this table
				clearToken(code);
				token = null;
			}
			const changes = itemChanges(bill, next.bill);
			const hadInterest = !!bill && (sheetOpen || unitRows.some((r) => r.mine));
			if (
				hadInterest &&
				bill?.id === next.bill?.id &&
				(changes.added.length || changes.removed.length)
			) {
				notice = [
					t('guest.changed'),
					...changes.removed.map((n) => t('guest.changed.removed', { name: n })),
					...changes.added.map((n) => t('guest.changed.added', { name: n }))
				];
			}
			view = next;
			if (!pending.size) apply(next.bill);
			loadError = null;
			subscribe();
		} catch (e) {
			if (!view) loadError = t(errorKey(e));
		}
	}

	function scheduleRefresh() {
		if (refreshTimer) clearTimeout(refreshTimer);
		refreshTimer = setTimeout(refresh, 120);
	}

	function subscribe() {
		const topic = view?.bill?.topic;
		if (!topic || channel?.topic === `realtime:${topic}`) return;
		if (channel) supabase().removeChannel(channel);
		live = false;
		channel = supabase()
			.channel(topic)
			.on('broadcast', { event: 'bill' }, scheduleRefresh)
			.subscribe((status) => (live = status === 'SUBSCRIBED'));
	}

	onMount(() => {
		token = loadToken(code);
		online = navigator.onLine;
		const on = () => ((online = true), refresh());
		const off = () => (online = false);
		addEventListener('online', on);
		addEventListener('offline', off);
		refresh();
		// fallback when Realtime is not connected: poll the RPC every 2 s (ADR-009)
		poll = setInterval(() => {
			if (!live && online && document.visibilityState === 'visible') refresh();
		}, 2000);
		const u = new URL(location.href);
		const redirect = u.searchParams.get('redirect_status');
		// drop Stripe's redirect parameters (they include the PaymentIntent client secret) right away
		if (u.search) history.replaceState(null, '', location.pathname);
		if (redirect === 'succeeded' || redirect === 'processing')
			paid = { amountCents: 0, tipCents: 0 };
		else if (redirect === 'failed') toast.error(t('guest.failed'));
		return () => {
			removeEventListener('online', on);
			removeEventListener('offline', off);
		};
	});

	onDestroy(() => {
		if (channel) supabase().removeChannel(channel);
		if (poll) clearInterval(poll);
		if (simTimer) clearInterval(simTimer);
		if (refreshTimer) clearTimeout(refreshTimer);
	});

	$effect(() => {
		if (simulating && view?.restaurant.isDemo && !simTimer) {
			simTimer = setInterval(async () => {
				try {
					const r = await demoStep(code);
					if (r.action === 'done') stopSim();
				} catch {
					stopSim();
				}
			}, 1600);
		}
	});
	function stopSim() {
		simulating = false;
		if (simTimer) clearInterval(simTimer);
		simTimer = null;
	}

	async function join(withName: boolean) {
		joining = true;
		try {
			const r = await joinTable(code, withName ? name : '');
			token = r.guestToken;
			saveToken(code, r.guestToken);
			await refresh();
		} catch (e) {
			toast.error(t(errorKey(e)));
		} finally {
			joining = false;
		}
	}

	async function act(row: UnitRow, action: 'claim' | 'share' | 'release') {
		if (!token || !me || !bill || pending.has(row.key)) return;
		navigator.vibrate?.(10);
		pending.add(row.key);
		const before = bill;
		bill = optimistic(bill, me.id, row.item.id, row.unit.unit, action);
		try {
			const fn =
				action === 'release'
					? releaseClaim(code, token, row.item.id, row.unit.unit)
					: claimItem(code, token, row.item.id, row.unit.unit, action === 'share');
			const next = await fn;
			pending.delete(row.key);
			apply(next);
			// once the last in-flight tap settles, reconcile with the server's latest state
			if (!pending.size) scheduleRefresh();
		} catch (e) {
			pending.delete(row.key);
			// never restore an older snapshot over a parallel tap's result: re-read the server state
			if (!pending.size && appliedVersion === before.version) bill = before;
			if (toApiError(e).code === 'invalid_session') {
				clearToken(code);
				token = null;
			}
			toast.error(t(errorKey(e)));
			scheduleRefresh();
		}
	}

	function tap(row: UnitRow) {
		if (row.state === 'mine') return act(row, 'release');
		if (row.state === 'free') return act(row, 'claim');
		if (row.state === 'shared') return act(row, 'share');
		if (row.state === 'taken') toast(t('error.unit_taken'));
	}

	function rowStatus(row: UnitRow): string {
		const names = bill
			? claimants(
					bill,
					row.activeClaims.filter((c) => c.guestId !== me?.id)
				)
			: [];
		switch (row.state) {
			case 'paid':
				return t('guest.paidItem');
			case 'paying':
				return t('guest.paying');
			case 'taken':
				return t('guest.takenBy', { name: names[0]?.name ?? '' });
			case 'shared':
			case 'mine':
				return row.activeClaims.length > 1
					? t('guest.sharedBy', { n: row.activeClaims.length })
					: '';
			default:
				return '';
		}
	}
</script>

<div class="mx-auto flex min-h-dvh max-w-md flex-col" style="--brand:{accent}">
	<header class="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
		<div class="min-w-0">
			<p class="truncate text-xs tracking-wide text-muted uppercase">
				{view?.restaurant.name ?? BRAND_NAME}
			</p>
			<h1 class="truncate text-xl font-semibold">
				{view ? t('guest.table', { label: view.table.label }) : ' '}
			</h1>
		</div>
		<div class="flex items-center gap-2">
			{#if bill}
				<span
					class="inline-flex items-center gap-1 text-xs {live ? 'text-paid' : 'text-partial'}"
					aria-live="polite"
				>
					<span class="size-2 rounded-full {live ? 'bg-paid' : 'bg-partial'}"></span>{live
						? t('guest.live')
						: ''}
				</span>
			{/if}
			{#if !embedded}<LangSwitcher />{/if}
		</div>
	</header>

	<main class="flex-1 space-y-3 px-4 pb-48">
		{#if !online}<Banner tone="warn">{t('guest.offline')}</Banner>{:else if bill && !live}<Banner
				tone="info">{t('guest.reconnecting')}</Banner
			>{/if}
		{#if view?.restaurant.isDemo}<Banner tone="demo">{t('guest.demoBanner')}</Banner>{/if}
		{#each notice as n, i (i)}<Banner tone="warn">{n}</Banner>{/each}

		{#if loadError}
			<Banner tone="error">{loadError}</Banner>
		{:else if !view}
			<p class="sr-only" role="status">{t('guest.loading')}</p>
			<Skeleton lines={5} />
		{:else if paid}
			<section
				class="rounded-lg bg-raised p-6 text-center shadow-[var(--shadow-card)]"
				aria-live="polite"
			>
				<div
					class="mx-auto mb-3 flex size-16 items-center justify-center rounded-full text-3xl text-white {confirmed
						? 'success bg-paid'
						: 'bg-partial'}"
					aria-hidden="true"
				>
					{#if confirmed}✓{:else}<span
							class="size-6 animate-spin rounded-full border-2 border-white border-t-transparent"
						></span>{/if}
				</div>
				{#if confirmed}
					<h2 class="text-2xl font-semibold">{t('guest.success.title')}</h2>
					<p class="mt-2 text-muted">{t('guest.success.body')}</p>
				{:else}
					<h2 class="text-2xl font-semibold">{t('guest.success.pendingTitle')}</h2>
					<p class="mt-2 text-muted">{t('guest.success.confirming')}</p>
				{/if}
				<Button
					class="mt-5"
					variant="secondary"
					onclick={() => ((paid = null), history.replaceState(null, '', location.pathname))}
				>
					{t('guest.success.back')}
				</Button>
			</section>
		{:else if !bill}
			<Banner tone="info">{t('guest.noBill')}</Banner>
		{:else if bill.status === 'closed' || bill.status === 'voided'}
			<Banner tone="success">{t('guest.closed')}</Banner>
		{:else}
			{#if !me && isOpen}
				<section class="rounded-lg bg-raised p-4 shadow-[var(--shadow-card)]">
					<h2 class="text-lg font-semibold">{t('guest.join.title')}</h2>
					<p class="mt-1 text-sm text-muted">{t('guest.join.body')}</p>
					<form class="mt-3 flex gap-2" onsubmit={(e) => (e.preventDefault(), join(true))}>
						<input
							class="min-h-12 min-w-0 flex-1 rounded-md border border-line bg-surface px-3"
							maxlength="40"
							autocomplete="given-name"
							aria-label={t('guest.join.placeholder')}
							placeholder={t('guest.join.placeholder')}
							bind:value={name}
						/>
						<Button type="submit" loading={joining}>{t('guest.join.cta')}</Button>
					</form>
				</section>
			{:else if me}
				<p class="text-sm text-muted">
					{t('guest.youAre', { name: me.name })} · {t('guest.tapToClaim')}
				</p>
			{/if}
			{#if bill.status === 'paid'}<Banner tone="success">{t('guest.paidInFull')}</Banner>{/if}

			<ul
				class="divide-y divide-line overflow-hidden rounded-lg bg-raised shadow-[var(--shadow-card)]"
				aria-label={t('guest.items')}
			>
				{#each unitRows as row (row.key)}
					{@const interactive =
						!!me && isOpen && ['free', 'mine', 'shared', 'taken'].includes(row.state)}
					<li class="flex items-stretch {row.state === 'mine' ? 'bg-paid-bg/60' : ''}">
						<button
							class="flex min-h-16 min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left disabled:cursor-default"
							disabled={!interactive}
							aria-pressed={row.state === 'mine'}
							onclick={() => tap(row)}
						>
							<span
								class="flex size-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-200 {row.state ===
								'mine'
									? 'border-paid bg-paid text-white'
									: row.state === 'paid'
										? 'border-paid text-paid'
										: 'border-line'}"
								aria-hidden="true">{row.state === 'mine' || row.state === 'paid' ? '✓' : ''}</span
							>
							<span class="min-w-0 flex-1">
								<span
									class="block truncate font-medium {row.state === 'paid'
										? 'text-muted line-through'
										: ''}">{row.label}</span
								>
								<span class="flex items-center gap-2 text-xs text-muted">
									{#if bill}<ClaimDots
											claimants={claimants(bill, row.activeClaims)}
											meId={me?.id ?? null}
										/>{/if}
									<span>{rowStatus(row)}</span>
								</span>
							</span>
							<span class="shrink-0 text-right">
								<Money cents={row.unit.openCents + row.unit.coveredCents} class="font-medium" />
								{#if row.myShareCents && row.myShareCents !== row.item.unitPriceCents}
									<span class="block text-xs text-paid"><Money cents={row.myShareCents} /></span>
								{/if}
							</span>
						</button>
						{#if interactive && (row.state === 'free' || row.state === 'shared')}
							<button
								class="min-h-16 w-16 shrink-0 border-l border-line text-center text-xs font-medium text-brand"
								onclick={() => act(row, 'share')}
								aria-label="{t('guest.share')}: {row.label}">{t('guest.share')}</button
							>
						{/if}
					</li>
				{/each}
			</ul>

			<dl class="space-y-1 rounded-lg bg-raised p-4 text-sm shadow-[var(--shadow-card)]">
				<div class="flex justify-between">
					<dt class="text-muted">{t('guest.subtotal')}</dt>
					<dd><Money cents={bill.totalCents} /></dd>
				</div>
				{#if bill.discountCents}<div class="flex justify-between">
						<dt class="text-muted">{t('guest.discount')}</dt>
						<dd>−<Money cents={bill.discountCents} /></dd>
					</div>{/if}
				<div class="flex justify-between">
					<dt class="text-muted">{t('guest.paidSoFar')}</dt>
					<dd><Money cents={bill.paidCents} /></dd>
				</div>
				<div class="flex justify-between font-semibold">
					<dt>{t('guest.open')}</dt>
					<dd><Money cents={bill.openCents} /></dd>
				</div>
			</dl>
			{#if bill.items[0]}<p class="px-4 pt-1 text-xs text-muted">
					{t('guest.vat', { rate: percent(bill.items[0].vatRateBps) })}
				</p>{/if}

			{#if view.restaurant.isDemo && !embedded}
				<Button
					variant="secondary"
					full
					onclick={() => (simulating ? stopSim() : (simulating = true))}
				>
					{simulating ? t('demo.stop') : t('demo.simulate')}
				</Button>
			{/if}
		{/if}
	</main>

	{#if bill && me && isOpen && !paid}
		<div
			class="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-raised/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur"
		>
			<div class="mx-auto max-w-md space-y-2">
				<div
					class="flex items-center gap-1 overflow-x-auto"
					role="group"
					aria-label={t('guest.tip.title')}
				>
					<span class="mr-1 text-xs text-muted">{t('guest.tip.title')}</span>
					{#each presets as bps (bps)}
						<button
							class="min-h-9 shrink-0 rounded-full border px-3 text-sm whitespace-nowrap {tipKind ===
							(bps === 0 ? 'none' : bps)
								? 'border-brand bg-brand text-brand-ink'
								: 'border-line'}"
							aria-pressed={tipKind === (bps === 0 ? 'none' : bps)}
							onclick={() => (tipKind = bps === 0 ? 'none' : bps)}
							>{bps === 0 ? t('guest.tip.none') : `${percent(bps)} %`}</button
						>
					{/each}
					<button
						class="min-h-9 shrink-0 rounded-full border px-3 text-sm whitespace-nowrap {tipKind ===
						'custom'
							? 'border-brand bg-brand text-brand-ink'
							: 'border-line'}"
						aria-pressed={tipKind === 'custom'}
						onclick={() => (tipKind = 'custom')}>{t('guest.tip.custom')}</button
					>
					{#if tipKind === 'custom'}
						<input
							class="tabular min-h-9 w-20 rounded-md border border-line bg-surface px-2 text-sm"
							inputmode="decimal"
							placeholder="0,00 €"
							aria-label={t('guest.tip.custom')}
							bind:value={customTip}
						/>
					{/if}
					<label class="ml-1 inline-flex min-h-9 items-center gap-1 text-xs whitespace-nowrap">
						<input type="checkbox" bind:checked={roundUp} class="size-4" />{t('guest.tip.roundUp')}
					</label>
				</div>
				<div class="flex items-center justify-between gap-3">
					<div>
						<p class="text-xs text-muted">{t('guest.youPay')}</p>
						<p class="text-2xl font-semibold" aria-live="polite">
							<Money cents={itemsCents + tipCents} />
						</p>
					</div>
					<Button size="lg" onclick={() => (sheetOpen = true)}>
						{itemsCents > 0
							? t('guest.pay', { amount: money(itemsCents + tipCents) })
							: t('guest.payOther')}
					</Button>
				</div>
			</div>
		</div>
		{#if token}
			<PaySheet
				bind:open={sheetOpen}
				{code}
				{token}
				{bill}
				{itemsCents}
				{tip}
				{roundUp}
				{testMode}
				{accent}
				onpaid={(p) => ((paid = p), refresh())}
				onfailed={() => (toast.error(t('guest.failed')), refresh())}
			/>
		{/if}
	{/if}
</div>

<style>
	.success {
		animation: pop 420ms var(--ease-out);
	}
	@keyframes pop {
		0% {
			transform: scale(0.4);
			opacity: 0;
		}
		70% {
			transform: scale(1.08);
		}
	}
</style>
