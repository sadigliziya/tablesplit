<script lang="ts">
	import { money } from '#lib/i18n/index.svelte.js';

	/** Integer cents; animates (briefly highlights) when the value changes. */
	let { cents, class: cls = '' }: { cents: number; class?: string } = $props();
	let bump = $state(false);
	let prev: number | null = null;
	$effect(() => {
		if (prev === null) prev = cents;
		else if (cents !== prev) {
			prev = cents;
			bump = true;
			const id = setTimeout(() => (bump = false), 260);
			return () => clearTimeout(id);
		}
	});
</script>

<span class="tabular inline-block transition-transform duration-200 {bump ? 'scale-105' : ''} {cls}"
	>{money(cents)}</span
>
