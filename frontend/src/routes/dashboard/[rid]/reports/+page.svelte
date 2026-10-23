<script lang="ts">
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { reportPayments, type ReportRow } from '#lib/api/staff.js';
	import { errorKey } from '#lib/api/errors.js';
	import { isOwner } from '#lib/dashboard/current.svelte.js';
	import { downloadBytes } from '#lib/dashboard/qrsheet.js';
	import { byDay, toCsv } from '#lib/dashboard/report.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Banner from '#lib/ui/Banner.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Money from '#lib/ui/Money.svelte';

	const rid = $derived(page.params.rid ?? '');
	// Calendar days in Europe/Berlin, matching the server's grouping (en-CA formats as YYYY-MM-DD).
	const berlinDay = (ms: number) =>
		new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(ms);
	const today = berlinDay(Date.now());
	let from = $state(berlinDay(Date.now() - 6 * 864e5));
	let to = $state(today);
	let german = $state(true);
	let rows = $state<ReportRow[] | null>(null);
	let busy = $state(false);
	const days = $derived(rows ? byDay(rows) : []);
	const sum = (k: 'billCents' | 'tipCents' | 'feeCents' | 'refundCents') =>
		days.reduce((a, d) => a + d[k], 0);

	async function load() {
		busy = true;
		try {
			rows = await reportPayments(rid, from, to);
		} catch (e) {
			toast.error(t(errorKey(e)));
		} finally {
			busy = false;
		}
	}
	$effect(() => {
		if (rid && isOwner()) load();
	});
	const exportCsv = () =>
		rows &&
		downloadBytes(
			new TextEncoder().encode('﻿' + toCsv(rows, german)),
			`payments_${from}_${to}.csv`,
			'text/csv'
		);
</script>

{#if !isOwner()}
	<Banner tone="error">{t('dash.forbidden')}</Banner>
{:else}
	<div class="mb-4 flex flex-wrap items-end gap-3">
		<label class="text-sm"
			>{t('dash.reports.from')}<input
				type="date"
				class="mt-1 block min-h-11 rounded-md border border-line bg-surface px-2"
				bind:value={from}
			/></label
		>
		<label class="text-sm"
			>{t('dash.reports.to')}<input
				type="date"
				class="mt-1 block min-h-11 rounded-md border border-line bg-surface px-2"
				bind:value={to}
			/></label
		>
		<Button loading={busy} onclick={load}>{t('dash.reports.load')}</Button>
		<label class="flex min-h-11 items-center gap-2 text-sm"
			><input type="checkbox" bind:checked={german} class="size-4" />{t(
				'dash.reports.german'
			)}</label
		>
		<Button variant="secondary" disabled={!rows?.length} onclick={exportCsv}
			>{t('dash.reports.csv')}</Button
		>
	</div>
	{#if rows && !rows.length}
		<p class="text-muted">{t('dash.reports.empty')}</p>
	{:else if rows}
		<div class="overflow-x-auto rounded-lg bg-raised shadow-[var(--shadow-card)]">
			<table class="tabular w-full text-sm">
				<caption class="sr-only">{t('dash.reports.byDay')}</caption>
				<thead class="text-left text-muted">
					<tr
						><th class="p-3">{t('dash.reports.day')}</th><th class="p-3"
							>{t('dash.reports.payments')}</th
						><th class="p-3 text-right">{t('dash.reports.revenue')}</th><th class="p-3 text-right"
							>{t('dash.reports.tips')}</th
						><th class="p-3 text-right">{t('dash.reports.fees')}</th><th class="p-3 text-right"
							>{t('dash.reports.refunds')}</th
						></tr
					>
				</thead>
				<tbody class="divide-y divide-line">
					{#each days as d (d.day)}
						<tr
							><td class="p-3">{d.day}</td><td class="p-3">{d.payments}</td><td
								class="p-3 text-right"><Money cents={d.billCents} /></td
							><td class="p-3 text-right"><Money cents={d.tipCents} /></td><td
								class="p-3 text-right"><Money cents={d.feeCents} /></td
							><td class="p-3 text-right"><Money cents={d.refundCents} /></td></tr
						>
					{/each}
				</tbody>
				<tfoot class="font-semibold"
					><tr
						><td class="p-3" colspan="2">Σ</td><td class="p-3 text-right"
							><Money cents={sum('billCents')} /></td
						><td class="p-3 text-right"><Money cents={sum('tipCents')} /></td><td
							class="p-3 text-right"><Money cents={sum('feeCents')} /></td
						><td class="p-3 text-right"><Money cents={sum('refundCents')} /></td></tr
					></tfoot
				>
			</table>
		</div>
		<p class="mt-3 text-xs text-muted">{t('dash.reports.note')}</p>
	{/if}
{/if}
