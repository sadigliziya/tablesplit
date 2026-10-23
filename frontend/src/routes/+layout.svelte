<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { onMount } from 'svelte';
	import { Toaster } from 'svelte-sonner';
	import { page } from '$app/state';
	import { detectLocale, setLocale } from '#lib/i18n/index.svelte.js';

	let { children } = $props();
	onMount(() => setLocale(detectLocale(new URL(page.url.href))));
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>

<Toaster position="top-center" richColors closeButton />
{@render children()}
