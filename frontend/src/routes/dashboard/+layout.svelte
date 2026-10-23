<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { BRAND_NAME } from '#lib/config/brand.js';
	import { auth, sendCode, signOut, startAuth, verifyCode } from '#lib/dashboard/auth.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import LangSwitcher from '#lib/ui/LangSwitcher.svelte';
	import Skeleton from '#lib/ui/Skeleton.svelte';

	let { children } = $props();
	const CODE_PATTERN = '[0-9]{6,10}';
	let email = $state('');
	let code = $state('');
	let sent = $state(false);
	let busy = $state(false);

	onMount(startAuth);

	async function send(e: Event) {
		e.preventDefault();
		busy = true;
		try {
			await sendCode(email.trim());
			sent = true;
		} catch (err) {
			toast.error((err as Error).message);
		} finally {
			busy = false;
		}
	}
	async function verify(e: Event) {
		e.preventDefault();
		busy = true;
		try {
			await verifyCode(email.trim(), code.trim());
		} catch (err) {
			toast.error((err as Error).message);
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head>
	<title>{t('dash.title')} · {BRAND_NAME}</title>
	<meta name="robots" content="noindex" />
	<meta name="description" content={t('brand.tagline')} />
</svelte:head>

<div data-theme="auto" class="min-h-dvh bg-surface text-ink">
	<header class="border-b border-line bg-raised">
		<div class="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
			<a href="/dashboard" class="text-lg font-semibold"
				>{BRAND_NAME} <span class="font-normal text-muted">· {t('dash.title')}</span></a
			>
			<div class="flex items-center gap-2">
				<LangSwitcher />
				{#if auth.session}<Button variant="ghost" onclick={signOut}>{t('dash.signOut')}</Button
					>{/if}
			</div>
		</div>
	</header>
	<main class="mx-auto max-w-6xl px-4 py-6">
		{#if !auth.ready}
			<Skeleton lines={3} />
		{:else if !auth.session}
			<section class="mx-auto max-w-sm rounded-lg bg-raised p-6 shadow-[var(--shadow-card)]">
				<h1 class="text-xl font-semibold">{t('dash.signIn')}</h1>
				<p class="mt-1 text-sm text-muted">{t('dash.signIn.body')}</p>
				{#if !sent}
					<form class="mt-4 space-y-3" onsubmit={send}>
						<label class="block text-sm"
							>{t('dash.email')}
							<input
								type="email"
								required
								autocomplete="email"
								class="mt-1 min-h-11 w-full rounded-md border border-line bg-surface px-3"
								bind:value={email}
							/>
						</label>
						<Button type="submit" full loading={busy}>{t('dash.sendCode')}</Button>
					</form>
				{:else}
					<p class="mt-3 text-sm">{t('dash.codeSent', { email })}</p>
					<form class="mt-3 space-y-3" onsubmit={verify}>
						<label class="block text-sm"
							>{t('dash.code')}
							<input
								inputmode="numeric"
								autocomplete="one-time-code"
								required
								pattern={CODE_PATTERN}
								class="tabular mt-1 min-h-11 w-full rounded-md border border-line bg-surface px-3 text-lg tracking-widest"
								bind:value={code}
							/>
						</label>
						<Button type="submit" full loading={busy}>{t('dash.verify')}</Button>
					</form>
				{/if}
			</section>
		{:else}
			{@render children()}
		{/if}
	</main>
</div>
