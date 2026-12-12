import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Layout } from './Layout';
const mock = vi.hoisted(() => ({ role: 'admin', locations: [] as any[], setActive: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { auth: { signOut: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', email: 'host@example.invalid' }, role: mock.role }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => ({ locations: mock.locations, activeLocationId: 'a', setActiveLocationId: mock.setActive }) }));
// No deletion scheduled; Layout.closing.test.tsx covers the rest.
vi.mock('../lib/accountDeletion', () => ({ useAccountDeletion: () => ({ data: null }) }));
vi.mock('./Sidebar', () => ({ Sidebar: () => null }));
// Every menu renders open, so each test can see what a click would offer.
vi.mock('@radix-ui/react-dropdown-menu', () => {
  const Pass = ({ children }: { children: ReactNode }) => <>{children}</>;
  return { Root: Pass, Trigger: Pass, Portal: Pass, Content: Pass, Separator: () => <hr />, Item: ({ children, onSelect }: { children: ReactNode; onSelect: () => void }) => <button onClick={onSelect}>{children}</button> };
});
vi.mock('@radix-ui/react-dialog', () => {
  const Pass = ({ children }: { children: ReactNode }) => <>{children}</>;
  return { Root: Pass, Trigger: Pass, Portal: Pass, Overlay: () => null, Content: Pass, Title: Pass, Close: Pass };
});
function Where() { const { pathname, search } = useLocation(); return <p>At {pathname}{search}</p>; }
const show = () => render(<MemoryRouter initialEntries={['/guests']}><Routes><Route path="/" element={<Layout />}>
  <Route path="guests" element={<p>Guests page</p>} /><Route path="settings" element={<Where />} />
</Route></Routes></MemoryRouter>);
const harbour = { id: 'a', name: 'Harbour Inn', onboardingComplete: true, timezone: 'Europe/Stockholm' };
const lake = { id: 'b', name: 'Lake Cabin', onboardingComplete: true, timezone: 'Europe/Stockholm' };
beforeEach(() => { mock.role = 'admin'; mock.locations = [harbour]; mock.setActive.mockReset(); });
afterEach(cleanup);

it('makes the property name and its clock one button', () => {
  show();
  expect(screen.getByRole('button', { name: /^Harbour Inn\d{1,2}:\d{2} [AP]M in Stockholm/ })).toBeVisible();
});
it('takes a host with one property to its settings', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Property settings' }));
  expect(screen.getByText('At /settings?tab=locations')).toBeVisible();
});
it('opens adding a property from the same menu', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Add a property' }));
  expect(screen.getByText('At /settings?tab=locations&add=property')).toBeVisible();
});
it('lists the properties to switch between above the settings', () => {
  mock.locations = [harbour, lake];
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Lake Cabin' }));
  expect(mock.setActive).toHaveBeenCalledWith('b');
  expect(screen.getByRole('button', { name: 'Property settings' })).toBeVisible();
});
it('gives staff the switcher only', () => {
  mock.role = 'staff'; mock.locations = [harbour, lake];
  show();
  expect(screen.getByRole('button', { name: 'Lake Cabin' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Property settings' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add a property' })).not.toBeInTheDocument();
});
it('shows staff with one property just its name and time', () => {
  mock.role = 'staff';
  show();
  expect(screen.getByText('Harbour Inn')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Harbour Inn/ })).not.toBeInTheDocument();
});
