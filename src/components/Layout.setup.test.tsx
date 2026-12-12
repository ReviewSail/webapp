import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Layout } from './Layout';
const mock = vi.hoisted(() => ({ role: 'admin', locations: [] as any[] }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { auth: { signOut: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', email: 'host@example.invalid' }, role: mock.role }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => ({ locations: mock.locations, activeLocationId: 'a', setActiveLocationId: vi.fn() }) }));
// No deletion scheduled; Layout.closing.test.tsx covers the rest.
vi.mock('../lib/accountDeletion', () => ({ useAccountDeletion: () => ({ data: null }) }));
vi.mock('./Sidebar', () => ({ Sidebar: () => <nav>Side menu</nav> }));
vi.mock('@radix-ui/react-dropdown-menu', () => {
  const Pass = ({ children }: { children: ReactNode }) => <>{children}</>;
  return { Root: Pass, Trigger: Pass, Portal: Pass, Content: Pass, Separator: () => <hr />, Item: ({ children, onSelect }: { children: ReactNode; onSelect: () => void }) => <button onClick={onSelect}>{children}</button> };
});
vi.mock('@radix-ui/react-dialog', () => {
  const Pass = ({ children }: { children: ReactNode }) => <>{children}</>;
  return { Root: Pass, Trigger: Pass, Portal: Pass, Overlay: () => null, Content: Pass, Title: Pass, Close: Pass };
});
const newProperty = { id: 'a', name: 'Main Location', onboardingComplete: false };
const show = (path = '/dashboard') => render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/" element={<Layout />}>
  <Route path="dashboard" element={<p>Overview page</p>} /><Route path="guests" element={<p>Guests page</p>} />
</Route></Routes></MemoryRouter>);
beforeEach(() => { localStorage.clear(); mock.role = 'admin'; mock.locations = [{ ...newProperty }]; });
afterEach(cleanup);

it('gives a new host the whole screen for setup, keeping only the logo, Finish later and the account menu', () => {
  show();
  expect(screen.getByText('Overview page')).toBeVisible();
  expect(screen.queryByText('Side menu')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Open navigation' })).not.toBeInTheDocument();
  expect(screen.queryByText('Main Location')).not.toBeInTheDocument();
  expect(screen.queryByText('New property')).not.toBeInTheDocument();
  expect(screen.getByText('ReviewSail')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Finish later' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeVisible();
});
it('brings the normal app back after Finish later, and remembers it', () => {
  const view = show();
  fireEvent.click(screen.getByRole('button', { name: 'Finish later' }));
  expect(screen.getAllByText('Side menu').length).toBeGreaterThan(0);
  expect(screen.getByText('New property')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Finish later' })).not.toBeInTheDocument();
  view.unmount(); show();
  expect(screen.getAllByText('Side menu').length).toBeGreaterThan(0);
});
it('only takes over the Overview', () => {
  show('/guests');
  expect(screen.getAllByText('Side menu').length).toBeGreaterThan(0);
});
it('leaves staff in the normal app', () => {
  mock.role = 'staff'; show();
  expect(screen.getAllByText('Side menu').length).toBeGreaterThan(0);
});
it('leaves an account that already finished a property in the normal app', () => {
  mock.locations = [{ ...newProperty }, { id: 'b', name: 'Gransäng Loft House', onboardingComplete: true }];
  show();
  expect(screen.getAllByText('Side menu').length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: 'Finish later' })).not.toBeInTheDocument();
});
it('shows the time at the property under its name', () => {
  mock.locations = [{ id: 'a', name: 'Harbour Inn', onboardingComplete: true, timezone: 'Europe/Stockholm' }];
  show();
  expect(screen.getByText('Harbour Inn')).toBeVisible();
  expect(screen.getByText(/^\d{1,2}:\d{2} [AP]M in Stockholm$/)).toBeVisible();
});
