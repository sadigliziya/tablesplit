import { memberships, type Membership } from '#lib/api/staff.js';

/** The restaurant the dashboard is currently showing, with the signed-in user's role. */
export const current = $state<{
	list: Membership[];
	membership: Membership | null;
	loaded: boolean;
}>({
	list: [],
	membership: null,
	loaded: false
});

export async function loadMemberships(rid?: string) {
	current.list = await memberships();
	current.membership = rid ? (current.list.find((m) => m.restaurant_id === rid) ?? null) : null;
	current.loaded = true;
}

export const isOwner = () => current.membership?.role === 'owner';
