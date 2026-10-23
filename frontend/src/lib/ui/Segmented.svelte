<script lang="ts" generics="T extends string | number">
	/** Accessible single-choice group (radio semantics), large tap targets. */
	let {
		options,
		value = $bindable(),
		label
	}: { options: { value: T; label: string }[]; value: T; label: string } = $props();
	const name = `seg-${Math.random().toString(36).slice(2, 8)}`;
</script>

<fieldset class="min-w-0">
	<legend class="sr-only">{label}</legend>
	<div
		class="grid gap-1 rounded-lg bg-sunken p-1 {options.length > 3
			? 'grid-cols-2'
			: 'grid-flow-col auto-cols-fr'}"
	>
		{#each options as o (o.value)}
			<label
				class="flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-md px-3 text-center text-sm font-medium whitespace-nowrap transition-colors has-[:checked]:bg-raised has-[:checked]:shadow-sm has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-[var(--focus)]"
			>
				<input
					class="sr-only"
					type="radio"
					{name}
					value={o.value}
					checked={value === o.value}
					onchange={() => (value = o.value)}
				/>
				{o.label}
			</label>
		{/each}
	</div>
</fieldset>
