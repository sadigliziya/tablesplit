<script lang="ts">
	import { page } from '$app/state';
	import { BRAND_NAME } from '#lib/config/brand.js';
	import GuestTable from '#lib/guest/GuestTable.svelte';
</script>

<svelte:head>
	<title>{BRAND_NAME}</title>
	<meta name="robots" content="noindex" />
	<meta name="theme-color" content="#f7f5f0" />
</svelte:head>

{#key page.params.code}
	<GuestTable
		code={page.params.code ?? ''}
		embedded={page.url.searchParams.get('embed') === '1'}
		simulate={page.url.searchParams.get('simulate') === '1'}
	/>
{/key}
