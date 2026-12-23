import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Layout } from './Layout';
import { clearSetupReady, markSetupReady, onSaveSetup } from '../lib/setupFocus';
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
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); mock.role = 'admin'; mock.locations = [{ ...newProperty }]; });
afterEach(cleanup);

it('gives a new host the whole screen for setup, keeping only the logo, Save and finish later and the account menu', () => {
  show();
  expect(screen.getByText('Overview page')).toBeVisible();
  expect(screen.queryByText('Side menu')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Open navigation' })).not.toBeInTheDocument();
  expect(screen.queryByText('Main Location')).not.toBeInTheDocument();
  expect(screen.queryByText('New property')).not.toBeInTheDocument();
  expect(screen.getByText('ReviewSail')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Save and finish later' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeVisible();
});
it('brings the normal app back after Save and finish later, and remembers it', async () => {
  const view = show();
  fireEvent.click(screen.getByRole('button', { name: 'Save and finish later' }));
  await waitFor(() => expect(screen.getAllByText('Side menu').length).toBeGreaterThan(0));
  expect(screen.getByText('New property')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Save and finish later' })).not.toBeInTheDocument();
  view.unmount(); show();
  expect(screen.getAllByText('Side menu').length).toBeGreaterThan(0);
});
it('saves before it closes setup, and stays when that fails', async () => {
  const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  const stop = onSaveSetup(save);
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Save and finish later' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t save your answers, so setup is still open. Try again.');
  expect(screen.queryByText('Side menu')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save and finish later' }));
  await waitFor(() => expect(screen.getAllByText('Side menu').length).toBeGreaterThan(0));
  expect(save).toHaveBeenCalledTimes(2);
  stop();
});
it('keeps the whole screen for "ready", until the host goes on to the Overview', () => {
  mock.locations = [{ id: 'a', name: 'Harbour Inn', onboardingComplete: true }];
  markSetupReady('a'); show();
  expect(screen.queryByText('Side menu')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save and finish later' })).not.toBeInTheDocument();
  expect(screen.getByText('Overview', { exact: true })).toHaveClass('sm:hidden'); // One line on a phone.
  fireEvent.click(screen.getByRole('button', { name: 'Go to your overview' }));
  expect(screen.getAllByText('Side menu').length).toBeGreaterThan(0);
  act(() => clearSetupReady());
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
  expect(screen.queryByRole('button', { name: 'Save and finish later' })).not.toBeInTheDocument();
});
it('shows the time at the property under its name', () => {
  mock.locations = [{ id: 'a', name: 'Harbour Inn', onboardingComplete: true, timezone: 'Europe/Stockholm' }];
  show();
  expect(screen.getByText('Harbour Inn')).toBeVisible();
  expect(screen.getByText(/^\d{1,2}:\d{2} [AP]M in Stockholm$/)).toBeVisible();
});
