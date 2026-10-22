import { errorResponse, json } from './http.ts';
import { BadRequest, bearer, type Handler, type Obj, readJson, str } from './common.ts';

// ---------------------------------------------------------------- connect-onboarding

export const connectOnboarding: Handler = async (req, deps) => {
	try {
		const jwt = bearer(req);
		const user = jwt ? await deps.getUser(jwt) : null;
		if (!user) return json(req, { error: 'not_authenticated' }, 401);
		const b = await readJson(req);
		if (!str(b.restaurantId, 64) || !['start', 'status', 'set_mode'].includes(b.action as string)) {
			throw new BadRequest();
		}
		const r = (await deps.rpc('svc_owner_restaurant', { p_user: user.id, p_restaurant: b.restaurantId })) as Obj | null;
		if (!r) return json(req, { error: 'forbidden' }, 403);
		if (b.action === 'set_mode') {
			if (!['connect', 'platform_only_test_mode'].includes(b.mode as string)) throw new BadRequest();
			await deps.rpc('svc_set_payment_mode', { p_restaurant: r.id, p_mode: b.mode });
			return json(req, { paymentMode: b.mode });
		}
		if (!deps.stripe) return json(req, { error: 'payments_not_configured' }, 503);
		let accountId = r.stripeAccountId as string | null;
		if (b.action === 'status') {
			if (!accountId) return json(req, { connected: false, chargesEnabled: false });
			const acc = await deps.stripe({
				method: 'GET',
				path: `/v2/core/accounts/${accountId}`,
				params: { include: ['configuration.merchant'] },
			});
			const caps = ((((acc.configuration as Obj)?.merchant as Obj)?.capabilities as Obj)?.card_payments ?? {}) as Obj;
			const active = caps.status === 'active';
			await deps.rpc('svc_update_account_status', {
				p_account: accountId,
				p_charges_enabled: active,
				p_details_submitted: active,
			});
			return json(req, { connected: true, chargesEnabled: active, paymentMode: r.paymentMode });
		}
		if (!accountId) {
			const acc = await deps.stripe({
				method: 'POST',
				path: '/v2/core/accounts',
				idempotencyKey: `acct-${r.id}`,
				params: {
					display_name: String(r.name).slice(0, 100),
					contact_email: user.email,
					identity: { country: 'de', entity_type: 'company' },
					dashboard: 'full',
					defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } },
					configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
					metadata: { app: 'tablesplit', restaurant_id: r.id },
				},
			});
			accountId = acc.id as string;
			await deps.rpc('svc_set_stripe_account', { p_restaurant: r.id, p_account: accountId });
		}
		const back = `${deps.appUrl}/dashboard/${r.id}/settings`;
		const link = await deps.stripe({
			method: 'POST',
			path: '/v2/core/account_links',
			params: {
				account: accountId,
				use_case: {
					type: 'account_onboarding',
					account_onboarding: { refresh_url: `${back}?stripe=refresh`, return_url: `${back}?stripe=return` },
				},
			},
		});
		return json(req, { url: link.url });
	} catch (e) {
		return errorResponse(req, e);
	}
};
