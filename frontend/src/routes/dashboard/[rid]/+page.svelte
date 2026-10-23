<script lang="ts">
	import { onDestroy } from 'svelte';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { floor, type FloorTable } from '#lib/api/staff.js';
	import { errorKey } from '#lib/api/errors.js';
	import { current } from '#lib/dashboard/current.svelte.js';
	import { money, t, type MessageKey } from '#lib/i18n/index.svelte.js';
	import { supabase } from '#lib/supabase.js';
	import Money from '#lib/ui/Money.svelte';
	import Skeleton from '#lib/ui/Skeleton.svelte';

	const rid = $derived(page.params.rid ?? '');
	let tables = $state<FloorTable[] | null>(null);
	let live = $state(false);
	let channel: ReturnType<ReturnType<typeof supabase>['channel']> | null = null;
	let timer: ReturnType<typeof setTimeout> | null = null;

	async function load() {
		try {
			tables = await floor(rid);
		} catch (e) {
			toast.error(t(errorKey(e)));
		}
	}
	const schedule = () => {
		if (timer) clearTimeout(timer);
		timer = setTimeout(load, 150);
	};

	$effect(() => {
		void rid;
		load();
		const topic = current.membership?.restaurants.realtime_topic;
		if (topic) {
			channel = supabase()
				.channel(topic)
				.on('broadcast', { event: 'floor' }, schedule)
				.subscribe((s) => (live = s === 'SUBSCRIBED'));
		}
		const poll = setInterval(() => !live && load(), 5000);
		return () => {
			clearInterval(poll);
			if (channel) supabase().removeChannel(channel);
			channel = null;
		};
	});
	onDestroy(() => timer && clearTimeout(timer));

	type Tone = 'empty' | 'open' | 'partially_paid' | 'paid' | 'closed' | 'reopened';
	const tone = (tb: FloorTable): Tone => (tb.bill ? (tb.bill.status as Tone) : 'empty');
	const styles: Record<Tone, { cls: string; icon: string }> = {
		empty: { cls: 'border-line bg-raised', icon: '○' },
		open: { cls: 'border-open bg-open-bg', icon: '●' },
		reopened: { cls: 'border-open bg-open-bg', icon: '↺' },
		partially_paid: { cls: 'border-partial bg-partial-bg', icon: '◐' },
		paid: { cls: 'border-paid bg-paid-bg', icon: '✓' },
		closed: { cls: 'border-line bg-sunken', icon: '■' }
	};
</script>

<div
	class="mb-3 flex items-center gap-2 text-xs {live ? 'text-paid' : 'text-partial'}"
	aria-live="polite"
>
	<span class="size-2 rounded-full {live ? 'bg-paid' : 'bg-partial'}"></span>{live ? 'Live' : '…'}
</div>

{#if !tables}
	<Skeleton lines={4} />
{:else}
	<ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
		{#each tables as tb (tb.tableId)}
			{@const s = styles[tone(tb)]}
			<li>
				<a
					href="/dashboard/{rid}/table/{tb.tableId}"
					class="block min-h-32 rounded-lg border-2 p-3 transition-transform hover:-translate-y-0.5 {s.cls}"
				>
					<div class="flex items-start justify-between">
						<span class="text-lg font-semibold">{tb.label}</span>
						<span class="text-sm font-medium" aria-hidden="true">{s.icon}</span>
					</div>
					<p class="text-sm font-medium">
						{t(
							tone(tb) === 'empty' ? 'dash.status.empty' : (`dash.status.${tone(tb)}` as MessageKey)
						)}
					</p>
					{#if tb.bill}
						<p class="mt-1 text-sm">
							<Money cents={tb.bill.paidCents} /> / <Money cents={tb.bill.totalCents} />
						</p>
						{#if tb.bill.openCents > 0}<p class="text-xs text-muted">
								{t('dash.openAmount', { amount: money(tb.bill.openCents) })}
							</p>{/if}
						{#if tb.bill.payers.length}
							<p class="mt-1 truncate text-xs text-muted">
								{t('dash.paidBy', { names: tb.bill.payers.map((p) => p.name).join(', ') })}
							</p>
						{/if}
					{/if}
				</a>
			</li>
		{/each}
	</ul>
{/if}
