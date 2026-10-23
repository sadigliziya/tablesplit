<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { BRAND_NAME } from '#lib/config/brand.js';
	import { errorKey } from '#lib/api/errors.js';
	import { i18n, t } from '#lib/i18n/index.svelte.js';
	import { supabase } from '#lib/supabase.js';
	import Button from '#lib/ui/Button.svelte';
	import LangSwitcher from '#lib/ui/LangSwitcher.svelte';

	// ROI calculator: every input is a labelled assumption, nothing here is a claim.
	let bills = $state(60);
	let minutes = $state(4);
	let share = $state(30);
	let saved = $state(2);
	const hours = $derived.by(() => {
		const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v || 0));
		const perBill = Math.min(clamp(saved, 0, 60), clamp(minutes, 0, 60));
		return Math.round((clamp(bills, 0, 2000) * 30 * (clamp(share, 0, 100) / 100) * perBill) / 60);
	});

	let restaurant = $state('');
	let city = $state('');
	let pos = $state('');
	let email = $state('');
	let consent = $state(false);
	let website = $state(''); // honeypot: hidden from people, bots fill it, the database drops the row
	let sending = $state(false);
	let sent = $state(false);
	// The demo starts on a tap, so crawlers and drive-by visits don't open demo sessions.
	let demoOn = $state(false);

	async function join(e: Event) {
		e.preventDefault();
		if (!consent) return;
		sending = true;
		try {
			const { error } = await supabase()
				.from('waitlist')
				.insert({
					restaurant_name: restaurant.trim(),
					city: city.trim(),
					pos_system: pos.trim() || null,
					email: email.trim(),
					consent,
					locale: i18n.locale,
					website: website || null
				});
			if (error) throw error;
			sent = true;
		} catch (err) {
			toast.error(t(errorKey(err)));
		} finally {
			sending = false;
		}
	}

	const steps = [1, 2, 3] as const;
	const input = 'mt-1 min-h-11 w-full rounded-md border border-line bg-surface px-3';
	const numInput = 'mt-1 min-h-11 w-24 rounded-md border border-line bg-surface px-3 tabular';
	const cta =
		'inline-flex min-h-12 items-center justify-center rounded-md px-5 font-semibold transition-[filter,background-color] duration-150';
</script>

<svelte:head>
	<title>{BRAND_NAME} — {t('brand.tagline')}</title>
	<meta name="description" content={t('land.hero.body')} />
</svelte:head>

<header class="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
	<a href="/" class="font-display text-xl font-semibold tracking-tight">{BRAND_NAME}</a>
	<nav class="flex items-center gap-1 text-sm sm:gap-3" aria-label={t('land.nav.main')}>
		<a class="hidden min-h-11 items-center px-2 sm:inline-flex" href="#demo">{t('land.nav.demo')}</a
		>
		<a class="hidden min-h-11 items-center px-2 sm:inline-flex" href="#pilot"
			>{t('land.nav.pilot')}</a
		>
		<a class="inline-flex min-h-11 items-center px-2 font-medium" href="/dashboard"
			>{t('land.nav.login')}</a
		>
		<LangSwitcher />
	</nav>
</header>

<main>
	<section
		class="mx-auto grid max-w-6xl items-center gap-10 px-4 pt-6 pb-16 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:pt-12"
	>
		<div>
			<h1
				class="font-display text-4xl leading-[1.08] font-semibold tracking-tight text-balance sm:text-5xl lg:text-6xl"
			>
				{t('land.hero.title')}
			</h1>
			<p class="mt-5 max-w-xl text-lg text-pretty text-muted">{t('land.hero.body')}</p>
			<div class="mt-8 flex flex-wrap gap-3">
				<a class="{cta} bg-brand text-brand-ink hover:brightness-110" href="/demo"
					>{t('land.hero.demo')}</a
				>
				<a class="{cta} border border-line bg-raised hover:bg-sunken" href="#pilot"
					>{t('land.hero.pilot')}</a
				>
			</div>
		</div>

		<figure id="demo" class="mx-auto w-full max-w-[320px] scroll-mt-6">
			<div
				class="relative rounded-[44px] border-[10px] border-[#1c1b19] bg-[#1c1b19] shadow-[0_30px_60px_-20px_rgb(28_27_25/0.45)]"
			>
				<div
					class="absolute top-1.5 left-1/2 z-10 h-5 w-24 -translate-x-1/2 rounded-full bg-[#1c1b19]"
					aria-hidden="true"
				></div>
				<div class="overflow-hidden rounded-[34px] bg-surface pt-7">
					{#if demoOn}
						<iframe
							src="/demo?embed=1&lang={i18n.locale}"
							title={t('land.hero.phoneNote')}
							class="block aspect-[9/18] w-full bg-surface"
						></iframe>
					{:else}
						<div class="flex aspect-[9/18] w-full flex-col gap-3 px-4 pt-2" aria-hidden="true">
							<div class="h-3 w-24 rounded bg-sunken"></div>
							<div class="h-5 w-36 rounded bg-sunken"></div>
							<div class="h-14 rounded-lg bg-demo-bg"></div>
							{#each [1, 2, 3, 4, 5] as n (n)}
								<div class="flex items-center gap-3 rounded-lg bg-raised p-3">
									<span class="size-5 rounded-full border-2 border-line"></span>
									<span class="h-3 flex-1 rounded bg-sunken"></span>
									<span class="h-3 w-10 rounded bg-sunken"></span>
								</div>
							{/each}
						</div>
					{/if}
				</div>
				{#if !demoOn}
					<div class="absolute inset-0 flex items-center justify-center">
						<button
							type="button"
							class="{cta} bg-brand text-brand-ink shadow-lg hover:brightness-110"
							onclick={() => (demoOn = true)}>▶ {t('land.hero.start')}</button
						>
					</div>
				{/if}
			</div>
			<figcaption class="mt-3 text-center text-sm text-muted">
				{t('land.hero.phoneNote')}
			</figcaption>
		</figure>
	</section>

	<section class="border-y border-line bg-raised">
		<div class="mx-auto max-w-6xl px-4 py-16 sm:px-6">
			<h2 class="font-display text-3xl font-semibold tracking-tight">{t('land.how.title')}</h2>
			<ol class="mt-8 grid gap-6 sm:grid-cols-3">
				{#each steps as n (n)}
					<li class="rounded-lg border border-line bg-surface p-5">
						<span
							class="inline-flex size-9 items-center justify-center rounded-full bg-brand font-semibold text-brand-ink"
							aria-hidden="true">{n}</span
						>
						<h3 class="mt-3 text-lg font-semibold">{t(`land.how.${n}.title`)}</h3>
						<p class="mt-1 text-muted">{t(`land.how.${n}.body`)}</p>
					</li>
				{/each}
			</ol>
		</div>
	</section>

	<section class="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-2">
		<div>
			<h2 class="font-display text-3xl font-semibold tracking-tight">{t('land.pitch.title')}</h2>
			<ul class="mt-6 space-y-3">
				{#each [1, 2, 3, 4] as const as n (n)}
					<li class="flex gap-3">
						<span class="mt-1 text-paid" aria-hidden="true">✓</span>
						<span>{t(`land.pitch.${n}`)}</span>
					</li>
				{/each}
			</ul>
			<p class="mt-6 rounded-md border border-partial bg-partial-bg p-4 text-sm">
				{t('land.pitch.fiscal')}
			</p>
		</div>

		<form
			class="rounded-lg bg-raised p-5 shadow-[var(--shadow-card)]"
			onsubmit={(e) => e.preventDefault()}
		>
			<h2 class="text-xl font-semibold">{t('land.roi.title')}</h2>
			<p class="mt-1 text-sm text-muted">{t('land.roi.note')}</p>
			<div class="mt-4 grid gap-3">
				<label class="flex items-end justify-between gap-3 text-sm"
					>{t('land.roi.tables')}<input
						class={numInput}
						type="number"
						min="0"
						max="2000"
						bind:value={bills}
					/></label
				>
				<label class="flex items-end justify-between gap-3 text-sm"
					>{t('land.roi.minutes')}<input
						class={numInput}
						type="number"
						min="0"
						max="60"
						bind:value={minutes}
					/></label
				>
				<label class="flex items-end justify-between gap-3 text-sm"
					>{t('land.roi.share')}<input
						class={numInput}
						type="number"
						min="0"
						max="100"
						bind:value={share}
					/></label
				>
				<label class="flex items-end justify-between gap-3 text-sm"
					>{t('land.roi.saved')}<input
						class={numInput}
						type="number"
						min="0"
						max="60"
						bind:value={saved}
					/></label
				>
			</div>
			<p class="mt-4 text-lg font-semibold tabular" aria-live="polite">
				{t('land.roi.result', { hours: String(hours) })}
			</p>
		</form>
	</section>

	<section id="pilot" class="scroll-mt-6 border-t border-line bg-raised">
		<div class="mx-auto max-w-2xl px-4 py-16 sm:px-6">
			<h2 class="font-display text-3xl font-semibold tracking-tight">{t('land.wait.title')}</h2>
			<p class="mt-2 text-muted">{t('land.wait.body')}</p>
			{#if sent}
				<p class="mt-6 rounded-md bg-paid-bg p-4 font-medium text-paid" role="status">
					{t('land.wait.thanks')}
				</p>
			{:else}
				<form class="mt-6 grid gap-4 sm:grid-cols-2" onsubmit={join}>
					<label class="block text-sm"
						>{t('land.wait.restaurant')}<input
							class={input}
							required
							maxlength="120"
							autocomplete="organization"
							bind:value={restaurant}
						/></label
					>
					<label class="block text-sm"
						>{t('land.wait.city')}<input
							class={input}
							required
							maxlength="80"
							autocomplete="address-level2"
							bind:value={city}
						/></label
					>
					<label class="block text-sm"
						>{t('land.wait.pos')}<input class={input} maxlength="80" bind:value={pos} /></label
					>
					<label class="block text-sm"
						>{t('land.wait.email')}<input
							class={input}
							type="email"
							required
							maxlength="254"
							autocomplete="email"
							bind:value={email}
						/></label
					>
					<div class="absolute -left-[9999px] h-px w-px overflow-hidden" aria-hidden="true">
						<label
							>{t('land.wait.honeypot')}
							<input name="hp_field" tabindex="-1" autocomplete="off" bind:value={website} /></label
						>
					</div>
					<label class="flex gap-3 text-sm sm:col-span-2">
						<input
							class="mt-0.5 size-5 shrink-0 accent-brand"
							type="checkbox"
							required
							bind:checked={consent}
						/>
						<span
							>{t('land.wait.consent')}
							<a class="underline" href="/datenschutz" target="_blank" rel="noopener"
								>{t('land.footer.privacy')}</a
							></span
						>
					</label>
					<div class="sm:col-span-2">
						<Button type="submit" size="lg" loading={sending} disabled={!consent}
							>{t('land.wait.submit')}</Button
						>
					</div>
				</form>
			{/if}
		</div>
	</section>
</main>

<footer class="mx-auto max-w-6xl px-4 py-8 text-sm text-muted sm:px-6">
	<nav class="flex flex-wrap gap-x-5 gap-y-2" aria-label={t('land.footer.legal')}>
		<a class="inline-flex min-h-11 items-center" href="/impressum">{t('land.footer.imprint')}</a>
		<a class="inline-flex min-h-11 items-center" href="/datenschutz">{t('land.footer.privacy')}</a>
		<a class="inline-flex min-h-11 items-center" href="/agb">{t('land.footer.terms')}</a>
	</nav>
	<p class="mt-2">{t('land.footer.note')}</p>
</footer>
