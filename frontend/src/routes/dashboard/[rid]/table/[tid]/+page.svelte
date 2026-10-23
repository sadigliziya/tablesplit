<script lang="ts">
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import * as api from '#lib/api/staff.js';
	import { errorKey } from '#lib/api/errors.js';
	import { current, isOwner } from '#lib/dashboard/current.svelte.js';
	import { csvAmount, parseEuros } from '#lib/dashboard/money.js';
	import { tableUrl } from '#lib/dashboard/qrsheet.js';
	import { publicOrigin } from '#lib/config/site.js';
	import { money, percent, t, type MessageKey } from '#lib/i18n/index.svelte.js';
	import { supabase } from '#lib/supabase.js';
	import Banner from '#lib/ui/Banner.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Money from '#lib/ui/Money.svelte';
	import Skeleton from '#lib/ui/Skeleton.svelte';

	const rid = $derived(page.params.rid ?? '');
	const tid = $derived(page.params.tid ?? '');
	const r = $derived(current.membership?.restaurants);

	let entry = $state<api.FloorTable | null>(null);
	let detail = $state<Awaited<ReturnType<typeof api.billDetail>> | null>(null);
	let locked = $state<string[]>([]);
	let busy = $state(false);
	let loaded = $state(false);

	// forms
	let name = $state('');
	let price = $state('');
	let qty = $state(1);
	let vat = $state(1900);
	let vatSet = false; // default VAT only on first load, so live updates don't reset the form
	let discount = $state('');
	let cash = $state('');
	let method = $state<'cash' | 'terminal'>('cash');
	let refundFor = $state<string | null>(null);
	let refundAmount = $state('');
	let refundTip = $state('');
	let refundReason = $state('');

	async function load() {
		try {
			const tables = await api.floor(rid);
			entry = tables.find((x) => x.tableId === tid) ?? null;
			if (entry?.bill) {
				detail = await api.billDetail(entry.bill.id);
				const { data } = await supabase()
					.from('claims')
					.select('item_id')
					.eq('bill_id', entry.bill.id)
					.in('status', ['pending', 'paid'])
					.is('released_at', null);
				locked = (data ?? []).map((c: { item_id: string }) => c.item_id);
				discount = detail.bill.discount_cents ? csvAmount(detail.bill.discount_cents, false) : '';
			} else detail = null;
			if (r && !vatSet) {
				vat = r.default_vat_bps;
				vatSet = true;
			}
		} catch (e) {
			toast.error(t(errorKey(e)));
		} finally {
			loaded = true;
		}
	}

	$effect(() => {
		void tid;
		load();
		const topic = r?.realtime_topic;
		if (!topic) return;
		const ch = supabase()
			.channel(topic)
			.on('broadcast', { event: 'floor' }, (m) => (m.payload?.tableId === tid ? load() : undefined))
			.subscribe();
		return () => {
			supabase().removeChannel(ch);
		};
	});

	async function run(fn: () => Promise<unknown>, ok?: MessageKey) {
		busy = true;
		try {
			await fn();
			if (ok) toast.success(t(ok));
			await load();
		} catch (e) {
			toast.error(t(errorKey(e)));
		} finally {
			busy = false;
		}
	}

	const bill = $derived(
		entry?.bill &&
			['open', 'partially_paid', 'paid', 'reopened', 'closed'].includes(entry.bill.status)
			? entry.bill
			: null
	);
	const editable = $derived(!!bill && bill.status !== 'closed');

	function addItem(e: Event) {
		e.preventDefault();
		const cents = parseEuros(price);
		if (!bill || cents === null || !name.trim()) return toast.error(t('error.generic'));
		run(async () => {
			await api.addItem(bill.id, name.trim(), cents, qty, vat);
			name = '';
			price = '';
			qty = 1;
		});
	}
	function applyDiscount() {
		const cents = discount.trim() === '' ? 0 : parseEuros(discount);
		if (!bill || cents === null) return toast.error(t('error.generic'));
		run(() => api.setDiscount(bill.id, cents), 'dash.saved');
	}
	function recordCash(whole: boolean) {
		const cents = whole ? (bill?.openCents ?? 0) - (bill?.reservedCents ?? 0) : parseEuros(cash);
		if (!bill || !cents || cents <= 0) return toast.error(t('error.generic'));
		run(async () => {
			await api.recordCash(bill.id, cents, method);
			cash = '';
		}, 'dash.saved');
	}
	function refund(p: api.PaymentRow) {
		const amount = parseEuros(refundAmount || '0');
		const tip = parseEuros(refundTip || '0');
		if (amount === null || tip === null || amount + tip <= 0)
			return toast.error(t('error.generic'));
		run(async () => {
			const out = await api.refundPayment(p.id, amount, tip, refundReason);
			if (out.status === 'failed') throw new Error('generic');
			refundFor = null;
			refundAmount = refundTip = refundReason = '';
		}, 'dash.saved');
	}
	function copyLink() {
		if (!entry) return;
		navigator.clipboard?.writeText(tableUrl(publicOrigin(location.origin), entry.code));
		toast.success(tableUrl(publicOrigin(location.origin), entry.code));
	}
</script>

<a href="/dashboard/{rid}" class="text-sm text-muted">← {t('dash.back')}</a>

{#if !loaded}
	<Skeleton lines={4} />
{:else if !entry}
	<Banner tone="error">{t('dash.notFound')}</Banner>
{:else}
	<div class="mt-2 mb-4 flex flex-wrap items-center justify-between gap-2">
		<h2 class="text-xl font-semibold">{entry.label}</h2>
		<Button variant="secondary" onclick={copyLink}>{t('dash.copyLink')}</Button>
	</div>

	{#if !bill}
		<Button loading={busy} onclick={() => run(() => api.openBill(tid))}>{t('dash.openBill')}</Button
		>
	{:else}
		<div class="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
			<section class="space-y-4">
				<div class="rounded-lg bg-raised shadow-[var(--shadow-card)]">
					<ul class="divide-y divide-line">
						{#each detail?.items.filter((i) => !i.voided) ?? [] as item (item.id)}
							<li class="flex items-center gap-3 px-4 py-3">
								<span class="min-w-0 flex-1">
									<span class="block truncate font-medium">{item.qty} × {item.name}</span>
									<span class="text-xs text-muted"
										>{money(item.unit_price_cents)} · {t('guest.vat', {
											rate: percent(item.vat_rate_bps)
										})}</span
									>
								</span>
								<Money cents={item.unit_price_cents * item.qty} class="font-medium" />
								{#if editable}
									{#if locked.includes(item.id)}
										<span class="text-xs text-muted">{t('dash.paidLocked')}</span>
									{:else}
										<Button
											variant="ghost"
											disabled={busy}
											onclick={() => run(() => api.voidItem(item.id))}>{t('dash.void')}</Button
										>
									{/if}
								{/if}
							</li>
						{/each}
					</ul>
					{#if editable}
						<form
							class="grid grid-cols-3 gap-2 border-t border-line p-3 sm:grid-cols-[1fr_6rem_4rem_6rem_auto]"
							onsubmit={addItem}
						>
							<input
								aria-label={t('dash.item.name')}
								placeholder={t('dash.item.name')}
								required
								maxlength="120"
								class="col-span-3 min-w-0 sm:col-span-1 min-h-11 rounded-md border border-line bg-surface px-3"
								bind:value={name}
							/>
							<input
								aria-label={t('dash.item.price')}
								placeholder="0,00"
								inputmode="decimal"
								required
								class="min-w-0 tabular min-h-11 rounded-md border border-line bg-surface px-3"
								bind:value={price}
							/>
							<input
								aria-label={t('dash.item.qty')}
								type="number"
								min="1"
								max="999"
								class="min-w-0 min-h-11 rounded-md border border-line bg-surface px-2"
								bind:value={qty}
							/>
							<select
								aria-label={t('dash.item.vat')}
								class="min-w-0 min-h-11 rounded-md border border-line bg-surface px-2"
								bind:value={vat}
							>
								{#each r?.vat_rates_bps ?? [700, 1900] as rate (rate)}<option value={rate}
										>{percent(rate)} %</option
									>{/each}
							</select>
							<Button type="submit" class="col-span-3 sm:col-span-1" loading={busy}
								>{t('dash.addItem')}</Button
							>
						</form>
					{/if}
				</div>
				<p class="text-xs text-muted">{t('dash.bookInPos')}</p>
			</section>

			<aside class="space-y-4">
				<dl class="space-y-1 rounded-lg bg-raised p-4 shadow-[var(--shadow-card)]">
					<div class="flex justify-between">
						<dt>{t('dash.total')}</dt>
						<dd><Money cents={bill.totalCents} /></dd>
					</div>
					<div class="flex justify-between">
						<dt>{t('dash.paid')}</dt>
						<dd><Money cents={bill.paidCents} /></dd>
					</div>
					<div class="flex justify-between text-lg font-semibold">
						<dt>{t('dash.open')}</dt>
						<dd><Money cents={bill.openCents} /></dd>
					</div>
					<p class="pt-1 text-sm">{t(`dash.status.${bill.status}` as MessageKey)}</p>
				</dl>

				{#if editable}
					<div class="space-y-2 rounded-lg bg-raised p-4 shadow-[var(--shadow-card)]">
						<label class="block text-sm"
							>{t('dash.discount')}
							<div class="mt-1 flex gap-2">
								<input
									inputmode="decimal"
									class="tabular min-h-11 min-w-0 flex-1 rounded-md border border-line bg-surface px-3"
									bind:value={discount}
								/><Button variant="secondary" disabled={busy} onclick={applyDiscount}
									>{t('dash.applyDiscount')}</Button
								>
							</div>
						</label>
					</div>
					<div class="space-y-2 rounded-lg bg-raised p-4 shadow-[var(--shadow-card)]">
						<p class="text-sm font-medium">{t('dash.cash')}</p>
						<div class="flex gap-2">
							<select
								aria-label={t('dash.cash')}
								class="min-h-11 rounded-md border border-line bg-surface px-2"
								bind:value={method}
							>
								<option value="cash">{t('dash.cash.cash')}</option><option value="terminal"
									>{t('dash.cash.terminal')}</option
								>
							</select>
							<input
								aria-label={t('dash.cash.amount')}
								placeholder="0,00"
								inputmode="decimal"
								class="tabular min-h-11 min-w-0 flex-1 rounded-md border border-line bg-surface px-3"
								bind:value={cash}
							/>
							<Button variant="secondary" disabled={busy} onclick={() => recordCash(false)}
								>{t('dash.cash.record')}</Button
							>
						</div>
						<Button
							variant="ghost"
							full
							disabled={busy || bill.openCents <= 0}
							onclick={() => recordCash(true)}>{t('dash.cash.rest')}</Button
						>
					</div>
					<Button
						full
						variant="secondary"
						disabled={busy || bill.openCents !== 0 || bill.reservedCents !== 0}
						onclick={() => run(() => api.closeBill(bill.id))}>{t('dash.close')}</Button
					>
				{:else}
					<Button
						full
						variant="secondary"
						disabled={busy}
						onclick={() => run(() => api.reopenBill(bill.id))}>{t('dash.reopen')}</Button
					>
				{/if}

				<section class="rounded-lg bg-raised p-4 shadow-[var(--shadow-card)]">
					<h3 class="mb-2 font-medium">{t('dash.payments')}</h3>
					<ul class="space-y-2 text-sm">
						{#each detail?.payments ?? [] as p (p.id)}
							<li class="rounded-md bg-surface p-2">
								<div class="flex justify-between gap-2">
									<span>{p.method} · {p.status}</span>
									<span
										><Money cents={p.amount_cents} />{#if p.tip_cents}
											+ <Money cents={p.tip_cents} />{/if}</span
									>
								</div>
								{#if p.refunded_cents || p.refunded_tip_cents}<p class="text-xs text-muted">
										−<Money cents={p.refunded_cents + p.refunded_tip_cents} />
									</p>{/if}
								{#if p.status === 'pending' || p.status === 'created'}
									<Button
										variant="ghost"
										disabled={busy}
										onclick={() => run(() => api.cancelPending(p.id))}
										>{t('dash.cancelPending')}</Button
									>
								{/if}
								{#if isOwner() && (p.status === 'succeeded' || p.status === 'partially_refunded')}
									{#if refundFor === p.id}
										<div class="mt-2 space-y-2">
											<input
												aria-label={t('dash.refund.amount')}
												placeholder={t('dash.refund.amount')}
												inputmode="decimal"
												class="tabular min-h-11 w-full rounded-md border border-line px-3"
												bind:value={refundAmount}
											/>
											<input
												aria-label={t('dash.refund.tip')}
												placeholder={t('dash.refund.tip')}
												inputmode="decimal"
												class="tabular min-h-11 w-full rounded-md border border-line px-3"
												bind:value={refundTip}
											/>
											<input
												aria-label={t('dash.refund.reason')}
												placeholder={t('dash.refund.reason')}
												maxlength="200"
												class="min-h-11 w-full rounded-md border border-line px-3"
												bind:value={refundReason}
											/>
											<Button variant="danger" full loading={busy} onclick={() => refund(p)}>
												{t('dash.refund.confirm', {
													amount: money(
														(parseEuros(refundAmount || '0') ?? 0) +
															(parseEuros(refundTip || '0') ?? 0)
													)
												})}
											</Button>
										</div>
									{:else}
										<Button
											variant="ghost"
											onclick={() => (
												(refundFor = p.id),
												(refundAmount = csvAmount(p.amount_cents - p.refunded_cents, false))
											)}>{t('dash.refund')}</Button
										>
									{/if}
								{/if}
							</li>
						{/each}
					</ul>
				</section>
			</aside>
		</div>
	{/if}
{/if}
