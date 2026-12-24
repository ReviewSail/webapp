import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { PlanBar } from './PlanBar';

const mock = vi.hoisted(() => ({ role: 'admin', state: {} as Record<string, unknown> }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => mock.state }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: mock.role }) }));

const at = (day: number) => new Date(2026, 11, day, 12).toISOString();
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 9, 9)); });
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  mock.role = 'admin';
  mock.state = { subscriptionStatus: 'trialing', currentPeriodEnd: at(18), cancelAtPeriodEnd: false, hasStripePlan: false, cardOnFile: false, loading: false, locations: [{ id: 'a' }] };
});
afterEach(cleanup);

/** What the bar says and where its one link goes; null when there is no bar. */
const bar = (changes: Record<string, unknown> = {}, path = '/guests') => {
  Object.assign(mock.state, changes);
  const view = render(<MemoryRouter initialEntries={[path]}><PlanBar /></MemoryRouter>);
  const region = screen.queryByRole('region', { name: 'Your plan' });
  const links = region ? screen.getAllByRole('link') : [];
  const found = region && [region.querySelector('p')!.textContent, ...links.map(link => `${link.textContent} ${link.getAttribute('href')}`)];
  view.unmount();
  return found;
};
const billing = '/settings?tab=billing';

it('counts the free trial down on every page, with one thing to do', () => {
  expect(bar()).toEqual(['9 days left of your free trial', `Add a card ${billing}`]);
  expect(bar({}, '/dashboard')).toEqual(['9 days left of your free trial', `Add a card ${billing}`]);
});
it('says more in the last 3 days', () => {
  const why = 'Add a card so your guests keep getting their messages.';
  expect(bar({ currentPeriodEnd: at(12) })).toEqual([`Your free trial ends in 3 days. ${why}`, `Add a card ${billing}`]);
  expect(bar({ currentPeriodEnd: at(10) })![0]).toBe(`Your free trial ends tomorrow. ${why}`);
  expect(bar({ currentPeriodEnd: at(9) })![0]).toBe(`Your free trial ends today. ${why}`);
});
it('goes once a card is saved, and doesn’t press a host who cancelled', () => {
  expect(bar({ cardOnFile: true, currentPeriodEnd: at(10) })).toBeNull();
  expect(bar({ cardOnFile: false, cancelAtPeriodEnd: true })).toBeNull();
});
it('waits to hear about the card, except when time is short', () => {
  expect(bar({ cardOnFile: null })).toBeNull();
  expect(bar({ cardOnFile: null, currentPeriodEnd: at(10) })).not.toBeNull();
});
it('says a payment failed, everywhere', () => {
  expect(bar({ subscriptionStatus: 'past_due' }, '/dashboard')).toEqual(['Your last payment failed. Nothing goes to guests until it’s fixed.', `Update payment ${billing}`]);
});
it('says what ended, and leaves that to the Overview’s own panel there', () => {
  expect(bar({ subscriptionStatus: 'canceled' })).toEqual(['Your free trial has ended. Nothing goes to guests until you start your plan.', `Start plan ${billing}`]);
  expect(bar({ hasStripePlan: true })).toEqual(['Your plan has ended. Nothing goes to guests until you restart it.', `Restart plan ${billing}`]);
  expect(bar({}, '/dashboard')).toBeNull();
});
it('stays away from Billing itself, paying hosts, staff and an account that is still loading', () => {
  expect(bar({}, billing)).toBeNull();
  expect(bar({ loading: true })).toBeNull();
  expect(bar({ loading: false, subscriptionStatus: 'active' })).toBeNull();
  expect(bar({ subscriptionStatus: 'inactive' })).toBeNull();
  mock.role = 'staff';
  expect(bar({ subscriptionStatus: 'trialing' })).toBeNull();
});
