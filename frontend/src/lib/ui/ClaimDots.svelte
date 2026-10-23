<script lang="ts">
	import { t } from '#lib/i18n/index.svelte.js';
	import { guestStyle, initial } from './palette.js';

	/** One marker per claimant: colour + shape + initial; the current guest is labelled "You". */
	let {
		claimants,
		meId
	}: { claimants: { id: string; name: string; color: number }[]; meId: string | null } = $props();
</script>

<span class="inline-flex items-center gap-1">
	{#each claimants as c (c.id)}
		{@const s = guestStyle(c.color)}
		{@const me = c.id === meId}
		<span
			class="inline-flex h-5 min-w-5 items-center justify-center px-1 text-[10px] font-bold text-white"
			style="background:{s.color};border-radius:{s.shape === 'circle'
				? '999px'
				: s.shape === 'square'
					? '4px'
					: '6px'};{s.shape === 'diamond' ? 'transform:rotate(45deg) scale(.85)' : ''}"
			title={me ? t('guest.you') : c.name}
		>
			<span style={s.shape === 'diamond' ? 'transform:rotate(-45deg)' : ''}
				>{me ? t('guest.you') : initial(c.name)}</span
			>
		</span>
	{/each}
</span>
