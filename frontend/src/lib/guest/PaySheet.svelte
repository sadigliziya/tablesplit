<script lang="ts">
	// `pure` loads Stripe.js only when a guest actually opens the payment form, not on page load
	import { loadStripe } from '@stripe/stripe-js/pure';
	import type { PaymentIntentResult, Stripe, StripeElements } from '@stripe/stripe-js';
	import * as env from '$app/env/public';
	import { createPayment, quotePayment } from '#lib/api/guest.js';
	import { errorKey, toApiError } from '#lib/api/errors.js';
	import { computeTip } from '#lib/core/tip.js';
	import { splitEvenly } from '#lib/core/money.js';
	import { money, t } from '#lib/i18n/index.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Banner from '#lib/ui/Banner.svelte';
	import Money from '#lib/ui/Money.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import type { BillJson, PayMode, TipJson } from './types.js';

	interface Props {
		open: boolean;
		code: string;
		token: string;
		bill: BillJson;
		itemsCents: number;
		tip: TipJson;
		roundUp: boolean;
		testMode: boolean;
		accent: string;
		onpaid: (p: { amountCents: number; tipCents: number }) => void;
		onfailed: () => void;
	}
	let {
		open = $bindable(),
		code,
		token,
		bill,
		itemsCents,
		tip,
		roundUp,
		testMode,
		accent,
		onpaid,
		onfailed
	}: Props = $props();

	type Kind = PayMode['kind'];
	let kind = $state<Kind>('items');
	let ways = $state(2);
	let customEuros = $state('');
	let email = $state('');
	let step = $state<'choose' | 'card'>('choose');
	let busy = $state(false);
	let error = $state<string | null>(null);
	let serverTotal = $state<{ amountCents: number; tipCents: number; totalCents: number } | null>(
		null
	);
	let stripe: Stripe | null = null;
	let elements: StripeElements | null = null;
	let mountEl: HTMLDivElement | undefined = $state();

	const customCents = $derived.by(() => {
		const m = customEuros
			.trim()
			.replace(',', '.')
			.match(/^(\d{1,6})(?:\.(\d{1,2}))?$/);
		return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : 0;
	});
	const subtotal = $derived.by(() => {
		if (kind === 'items') return itemsCents;
		if (kind === 'even')
			return bill.availableCents > 0 ? splitEvenly(bill.availableCents, ways)[0] : 0;
		if (kind === 'custom') return Math.min(customCents, bill.availableCents);
		return bill.availableCents;
	});
	const tipCents = $derived.by(() => {
		try {
			return computeTip(subtotal, tip, roundUp);
		} catch {
			return 0;
		}
	});
	const mode = $derived<PayMode>(
		kind === 'even' ? { kind, ways } : kind === 'custom' ? { kind, cents: customCents } : { kind }
	);
	const emailOk = $derived(email === '' || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email));

	$effect(() => {
		if (!open) {
			step = 'choose';
			error = null;
			serverTotal = null;
			elements = null;
		}
	});

	async function toCard() {
		busy = true;
		error = null;
		try {
			// confirm the split with the server first (it rejects anything that is no longer open)
			await quotePayment(code, token, mode, tip, roundUp);
			const p = await createPayment({
				code,
				guestToken: token,
				mode,
				tip,
				roundUp,
				receiptEmail: email || undefined
			});
			serverTotal = { amountCents: p.amountCents, tipCents: p.tipCents, totalCents: p.totalCents };
			stripe = await loadStripe(
				env.PUBLIC_STRIPE_PUBLISHABLE_KEY ?? '',
				p.stripeAccount ? { stripeAccount: p.stripeAccount } : undefined
			);
			if (!stripe) throw new Error('generic');
			elements = stripe.elements({
				clientSecret: p.clientSecret,
				appearance: {
					theme: 'stripe',
					variables: {
						colorPrimary: accent,
						borderRadius: '12px',
						fontFamily: 'system-ui, sans-serif'
					}
				}
			});
			step = 'card';
			queueMicrotask(() => elements?.create('payment', { layout: 'tabs' }).mount(mountEl!));
		} catch (e) {
			const code = toApiError(e).code;
			error =
				code === 'payments_not_configured' || code === 'restaurant_not_ready'
					? t('guest.notReady')
					: t(errorKey(e));
		} finally {
			busy = false;
		}
	}

	async function confirm() {
		if (!stripe || !elements) return;
		busy = true;
		error = null;
		let result: PaymentIntentResult;
		try {
			result = await stripe.confirmPayment({
				elements,
				confirmParams: { return_url: `${location.origin}/t/${code}` },
				redirect: 'if_required'
			});
		} catch {
			error = t('error.network');
			return;
		} finally {
			busy = false;
		}
		const { error: err, paymentIntent } = result;
		if (err) {
			error =
				err.type === 'card_error' || err.type === 'validation_error'
					? (err.message ?? t('guest.failed'))
					: t('guest.failed');
			if (err.type === 'card_error') onfailed();
			return;
		}
		if (
			paymentIntent &&
			['succeeded', 'processing', 'requires_capture'].includes(paymentIntent.status)
		) {
			open = false;
			onpaid({
				amountCents: serverTotal?.amountCents ?? subtotal,
				tipCents: serverTotal?.tipCents ?? tipCents
			});
		}
	}
</script>

<Sheet bind:open title={t('guest.sheet.title')}>
	{#if step === 'choose'}
		<div class="space-y-4">
			<Segmented
				label={t('guest.sheet.title')}
				bind:value={kind}
				options={[
					{ value: 'items', label: t('guest.mode.items') },
					{ value: 'even', label: t('guest.mode.even') },
					{ value: 'custom', label: t('guest.mode.custom') },
					{ value: 'rest', label: t('guest.mode.rest') }
				]}
			/>
			{#if kind === 'even'}
				<label class="block text-sm">
					<span class="text-muted">{t('guest.even.ways')}</span>
					<div class="mt-1 flex items-center gap-3">
						<Button
							variant="secondary"
							aria-label={t('guest.fewer')}
							onclick={() => (ways = Math.max(2, ways - 1))}>−</Button
						>
						<span class="tabular w-8 text-center text-xl font-semibold" aria-live="polite"
							>{ways}</span
						>
						<Button
							variant="secondary"
							aria-label={t('guest.more')}
							onclick={() => (ways = Math.min(50, ways + 1))}>+</Button
						>
					</div>
				</label>
			{:else if kind === 'custom'}
				<label class="block text-sm">
					<span class="text-muted">{t('guest.custom.label')}</span>
					<input
						class="tabular mt-1 min-h-12 w-full rounded-md border border-line bg-surface px-3 text-lg"
						inputmode="decimal"
						autocomplete="off"
						bind:value={customEuros}
						placeholder="0,00"
					/>
				</label>
			{/if}

			<dl class="space-y-1 rounded-md bg-surface p-3 text-sm">
				<div class="flex justify-between">
					<dt class="text-muted">{t('guest.summary.items')}</dt>
					<dd><Money cents={subtotal} /></dd>
				</div>
				<div class="flex justify-between">
					<dt class="text-muted">{t('guest.summary.tip')}</dt>
					<dd><Money cents={tipCents} /></dd>
				</div>
				<div class="flex justify-between border-t border-line pt-1 text-base font-semibold">
					<dt>{t('guest.summary.total')}</dt>
					<dd><Money cents={subtotal + tipCents} /></dd>
				</div>
			</dl>
			<p class="text-xs text-muted">{t('guest.tip.note')}</p>

			<label class="block text-sm">
				<span class="text-muted">{t('guest.email.label')}</span>
				<input
					type="email"
					autocomplete="email"
					class="mt-1 min-h-12 w-full rounded-md border border-line bg-surface px-3"
					bind:value={email}
					aria-invalid={!emailOk}
				/>
				<span class="text-xs text-muted">{t('guest.email.note')}</span>
			</label>
			{#if error}<Banner tone="error">{error}</Banner>{/if}
			<Button size="lg" full loading={busy} disabled={subtotal <= 0 || !emailOk} onclick={toCard}>
				{t('guest.sheet.continue')}
			</Button>
		</div>
	{:else}
		<div class="space-y-4">
			{#if testMode}<Banner tone="demo">{t('guest.sheet.testMode')}</Banner>{/if}
			<div bind:this={mountEl} class="min-h-40"></div>
			{#if error}<Banner tone="error">{error}</Banner>{/if}
			<Button size="lg" full loading={busy} onclick={confirm}>
				{t('guest.sheet.confirm', { amount: money(serverTotal?.totalCents ?? 0) })}
			</Button>
		</div>
	{/if}
</Sheet>
