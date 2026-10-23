<script lang="ts">
	import type { Snippet } from 'svelte';

	/** Bottom sheet on a native <dialog>: focus trap, Escape and backdrop close come from the platform. */
	let {
		open = $bindable(false),
		title,
		onclose,
		children
	}: { open: boolean; title: string; onclose?: () => void; children: Snippet } = $props();
	let dialog: HTMLDialogElement | undefined = $state();

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		if (!open && dialog.open) dialog.close();
	});
</script>

<dialog
	bind:this={dialog}
	aria-label={title}
	class="sheet m-0 mt-auto w-full max-w-none bg-transparent p-0 sm:mx-auto sm:max-w-md"
	onclose={() => {
		open = false;
		onclose?.();
	}}
	onclick={(e) => {
		if (e.target === dialog) open = false;
	}}
>
	<div
		class="max-h-[92dvh] overflow-y-auto rounded-t-[22px] bg-raised px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[var(--shadow-sheet)]"
	>
		<div class="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line" aria-hidden="true"></div>
		<h2 class="mb-3 text-lg font-semibold">{title}</h2>
		{@render children()}
	</div>
</dialog>

<style>
	.sheet::backdrop {
		background: rgb(28 27 25 / 0.45);
	}
	.sheet[open] > div {
		animation: rise var(--dur) var(--ease-out);
	}
	@keyframes rise {
		from {
			transform: translateY(24px);
			opacity: 0.6;
		}
	}
</style>
