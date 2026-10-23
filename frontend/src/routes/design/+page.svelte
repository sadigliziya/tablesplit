<script lang="ts">
	import { BRAND_NAME } from '#lib/config/brand.js';
	import Banner from '#lib/ui/Banner.svelte';
	import Button from '#lib/ui/Button.svelte';
	import ClaimDots from '#lib/ui/ClaimDots.svelte';
	import LangSwitcher from '#lib/ui/LangSwitcher.svelte';
	import Money from '#lib/ui/Money.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Skeleton from '#lib/ui/Skeleton.svelte';

	// Living style guide for the tokens in app.css and the components in lib/ui (docs/DESIGN.md).
	let theme = $state<'light' | 'dark'>('light');
	let mode = $state('items');
	let cents = $state(2244);
	const roles = [
		['surface', 'bg-surface'],
		['raised', 'bg-raised'],
		['sunken', 'bg-sunken'],
		['ink', 'bg-ink'],
		['muted', 'bg-muted'],
		['brand', 'bg-brand'],
		['open', 'bg-open'],
		['partial', 'bg-partial'],
		['paid', 'bg-paid'],
		['error', 'bg-error'],
		['demo', 'bg-demo']
	] as const;
	const statuses = [
		['○', 'Free', 'border-line bg-raised'],
		['●', 'Open', 'border-open bg-open-bg'],
		['◐', 'Partially paid', 'border-partial bg-partial-bg'],
		['✓', 'Paid', 'border-paid bg-paid-bg'],
		['■', 'Closed', 'border-line bg-sunken']
	] as const;
	const claimants = [
		{ id: 'me', name: 'Mia', color: 0 },
		{ id: 'a', name: 'Ali', color: 1 },
		{ id: 'b', name: 'Lena', color: 2 },
		{ id: 'c', name: 'Tom', color: 3 }
	];
</script>

<svelte:head>
	<title>Design system · {BRAND_NAME}</title>
	<meta name="robots" content="noindex" />
	<meta name="description" content="{BRAND_NAME} design tokens and components" />
</svelte:head>

<main data-theme={theme} class="min-h-dvh bg-surface text-ink">
	<div class="mx-auto max-w-4xl space-y-10 px-4 py-8 sm:px-6">
		<header class="flex flex-wrap items-center justify-between gap-3">
			<h1 class="font-display text-3xl font-semibold">{BRAND_NAME} design system</h1>
			<div class="flex items-center gap-2">
				<Segmented
					label="Theme"
					options={[
						{ value: 'light', label: 'Light' },
						{ value: 'dark', label: 'Dark' }
					]}
					bind:value={theme}
				/>
				<LangSwitcher />
			</div>
		</header>

		<section>
			<h2 class="mb-3 text-xl font-semibold">Colour roles</h2>
			<ul class="grid grid-cols-3 gap-3 sm:grid-cols-6">
				{#each roles as [name, cls] (name)}
					<li class="text-sm">
						<span class="block h-14 rounded-md border border-line {cls}"></span>{name}
					</li>
				{/each}
			</ul>
		</section>

		<section>
			<h2 class="mb-3 text-xl font-semibold">Table status (never colour alone)</h2>
			<ul class="grid grid-cols-2 gap-3 sm:grid-cols-5">
				{#each statuses as [icon, label, cls] (label)}
					<li class="rounded-lg border-2 p-3 {cls}">
						<span aria-hidden="true">{icon}</span>
						<span class="font-medium">{label}</span>
					</li>
				{/each}
			</ul>
		</section>

		<section class="space-y-3">
			<h2 class="text-xl font-semibold">Buttons</h2>
			<div class="flex flex-wrap gap-2">
				<Button>Primary</Button>
				<Button variant="secondary">Secondary</Button>
				<Button variant="ghost">Ghost</Button>
				<Button variant="danger">Danger</Button>
				<Button loading>Loading</Button>
				<Button disabled>Disabled</Button>
			</div>
			<Button size="lg" full>Pay <Money cents={2244} /></Button>
		</section>

		<section class="space-y-3">
			<h2 class="text-xl font-semibold">Banners</h2>
			<Banner tone="info">Info: someone changed the bill while you were choosing.</Banner>
			<Banner tone="warn">Warning: card payments are off until Stripe is connected.</Banner>
			<Banner tone="error">Error: the payment was declined. Your items are free again.</Banner>
			<Banner tone="success">Success: paid — thank you!</Banner>
			<Banner tone="demo">Demo restaurant — no real money.</Banner>
		</section>

		<section class="space-y-3">
			<h2 class="text-xl font-semibold">Money, claims and choices</h2>
			<p class="text-2xl font-semibold"><Money {cents} /></p>
			<div class="flex gap-2">
				<Button variant="secondary" onclick={() => (cents += 125)}>+ €1.25</Button>
				<Button variant="secondary" onclick={() => (cents = Math.max(0, cents - 125))}
					>− €1.25</Button
				>
			</div>
			<ClaimDots {claimants} meId="me" />
			<Segmented
				label="Split mode"
				options={[
					{ value: 'items', label: 'My items' },
					{ value: 'even', label: 'Split evenly' },
					{ value: 'custom', label: 'Custom amount' },
					{ value: 'rest', label: 'Pay the rest' }
				]}
				bind:value={mode}
			/>
		</section>

		<section>
			<h2 class="mb-3 text-xl font-semibold">Loading</h2>
			<Skeleton lines={2} />
		</section>
	</div>
</main>
