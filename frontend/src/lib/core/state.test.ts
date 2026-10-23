import { describe, expect, it } from 'vitest';
import {
	billMachine,
	deriveBillStatus,
	isLockExpired,
	paymentMachine,
	TransitionError,
	unitMachine
} from './state.js';

describe('state machines', () => {
	it('allows the happy paths', () => {
		expect(billMachine.next('open', 'partially_paid')).toBe('partially_paid');
		expect(billMachine.next('paid', 'closed')).toBe('closed');
		expect(billMachine.next('closed', 'reopened')).toBe('reopened');
		expect(paymentMachine.next('pending', 'succeeded')).toBe('succeeded');
		expect(paymentMachine.next('succeeded', 'partially_refunded')).toBe('partially_refunded');
		expect(unitMachine.next('claimed', 'pending_payment')).toBe('pending_payment');
		expect(unitMachine.next('pending_payment', 'unclaimed')).toBe('unclaimed');
	});

	it('rejects illegal transitions', () => {
		expect(() => billMachine.next('voided', 'open')).toThrow(TransitionError);
		expect(() => paymentMachine.next('failed', 'succeeded')).toThrow(TransitionError);
		expect(() => paymentMachine.next('refunded', 'succeeded')).toThrow(TransitionError);
		expect(() => unitMachine.next('unclaimed', 'paid')).toThrow(TransitionError);
		expect(paymentMachine.isTerminal('canceled')).toBe(true);
	});

	it('derives bill status from money', () => {
		expect(deriveBillStatus('open', 1000, 0)).toBe('open');
		expect(deriveBillStatus('open', 1000, 400)).toBe('partially_paid');
		expect(deriveBillStatus('partially_paid', 1000, 1000)).toBe('paid');
		expect(deriveBillStatus('closed', 1000, 0)).toBe('closed');
		expect(deriveBillStatus('reopened', 1000, 0)).toBe('reopened');
	});

	it('expires locks after the TTL', () => {
		expect(isLockExpired(0, 1000, 999)).toBe(false);
		expect(isLockExpired(0, 1000, 1000)).toBe(true);
	});
});
