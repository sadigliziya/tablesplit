<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	interface Props extends HTMLButtonAttributes {
		variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
		size?: 'md' | 'lg';
		loading?: boolean;
		full?: boolean;
		children: Snippet;
	}
	let {
		variant = 'primary',
		size = 'md',
		loading = false,
		full = false,
		children,
		class: cls = '',
		disabled,
		...rest
	}: Props = $props();
	const base =
		'inline-flex items-center justify-center gap-2 font-semibold select-none transition-[transform,background-color,opacity] duration-150 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100';
	const variants = {
		primary: 'bg-brand text-brand-ink shadow-sm hover:brightness-110',
		secondary: 'bg-raised text-ink border border-line hover:bg-sunken',
		ghost: 'text-ink hover:bg-sunken',
		danger: 'bg-error text-white hover:brightness-110'
	};
	const sizes = {
		md: 'min-h-11 px-4 rounded-md text-[15px]',
		lg: 'min-h-14 px-6 rounded-lg text-[17px]'
	};
</script>

<button
	class="{base} {variants[variant]} {sizes[size]} {full ? 'w-full' : ''} {cls}"
	disabled={disabled || loading}
	aria-busy={loading}
	{...rest}
>
	{#if loading}
		<span
			class="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
			aria-hidden="true"
		></span>
	{/if}
	{@render children()}
</button>
