<script lang="ts">
	let { lines = 4 }: { lines?: number } = $props();
</script>

<div class="space-y-3" aria-hidden="true">
	{#each Array.from({ length: lines }, (_, i) => i) as i (i)}
		<div class="flex items-center justify-between rounded-md bg-raised p-4">
			<div class="h-4 w-2/5 animate-pulse rounded bg-sunken"></div>
			<div class="h-4 w-16 animate-pulse rounded bg-sunken"></div>
		</div>
	{/each}
</div>
