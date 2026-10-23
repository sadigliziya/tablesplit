<script lang="ts">
	import type { Snippet } from 'svelte';
	let {
		tone = 'info',
		children
	}: { tone?: 'info' | 'warn' | 'error' | 'demo' | 'success'; children: Snippet } = $props();
	const tones = {
		info: 'bg-open-bg text-ink border-open/30',
		warn: 'bg-partial-bg text-ink border-partial/30',
		error: 'bg-error-bg text-ink border-error/30',
		demo: 'bg-demo-bg text-ink border-demo/30',
		success: 'bg-paid-bg text-ink border-paid/30'
	};
</script>

<div
	role={tone === 'error' ? 'alert' : 'status'}
	class="rounded-md border px-3 py-2 text-sm leading-snug {tones[tone]}"
>
	{@render children()}
</div>
