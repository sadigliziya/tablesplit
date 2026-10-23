/**
 * Guest identity: colour (Okabe–Ito, colour-blind safe) + shape + initial, so colour is never the
 * only signal. Index = guests.color_index (0..11).
 */
export const GUEST_COLORS = [
	'#0072B2',
	'#D55E00',
	'#009E73',
	'#CC79A7',
	'#E69F00',
	'#56B4E9',
	'#7A5195',
	'#A6761D',
	'#1B7837',
	'#B2182B',
	'#2D5D7B',
	'#8C510A'
];
export const GUEST_SHAPES = ['circle', 'square', 'diamond', 'triangle'] as const;
export type GuestShape = (typeof GUEST_SHAPES)[number];

export function guestStyle(index: number) {
	const i = ((index % 12) + 12) % 12;
	return { color: GUEST_COLORS[i], shape: GUEST_SHAPES[i % 4] };
}

export function initial(name: string): string {
	return (name.trim()[0] ?? '?').toUpperCase();
}
