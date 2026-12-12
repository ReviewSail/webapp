import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Layout } from './Layout';

const mock = vi.hoisted(() => ({
  role: 'admin',
  deletion: null as null | { state: string; scheduled_for: string; held_reason: string | null },
  keep: vi.fn(),
  signOut: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock('../integrations/supabase/client', () => ({ supabase: { auth: { signOut: mock.signOut } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'a', email: 'a@example.invalid' }, role: mock.role }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => ({ locations: [], activeLocationId: null, setActiveLocationId: vi.fn() }) }));
vi.mock('../lib/accountDeletion', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/accountDeletion')>()),
  useAccountDeletion: () => ({ data: mock.deletion }),
  useKeepAccount: () => mock.keep,
}));
vi.mock('./ui/Toast', () => ({ useToast: () => ({ toast: { success: mock.toastSuccess, error: mock.toastError } }) }));
vi.mock('./Sidebar', () => ({ Sidebar: () => null }));
vi.mock('@radix-ui/react-dropdown-menu', () => {
  const Pass = ({ children }: { children: ReactNode }) => <>{children}</>;
  return { Root: Pass, Trigger: Pass, Portal: Pass, Content: Pass, Item: ({ children, onSelect }: { children: ReactNode; onSelect: () => void }) => <button onClick={onSelect}>{children}</button> };
});
vi.mock('@radix-ui/react-dialog', () => {
  const Pass = ({ children }: { children: ReactNode }) => <>{children}</>;
  return { Root: Pass, Trigger: Pass, Portal: Pass, Overlay: () => null, Content: Pass, Title: Pass, Close: Pass };
});

const show = () => render(
  <MemoryRouter initialEntries={['/inbox']}>
    <Routes><Route element={<Layout />}><Route path="/inbox" element={<p>Inbox page</p>} /></Route></Routes>
  </MemoryRouter>,
);

beforeEach(() => {
  mock.role = 'admin';
  mock.deletion = { state: 'scheduled', scheduled_for: '2026-12-26T09:00:00Z', held_reason: null };
  mock.keep.mockReset().mockResolvedValue(undefined);
  mock.signOut.mockReset().mockResolvedValue({ error: null });
  mock.toastSuccess.mockReset();
  mock.toastError.mockReset();
});
afterEach(cleanup);

describe('while the account is scheduled for deletion', () => {
  it('shows administrators a banner above every page, with a way to keep it', async () => {
    show();
    expect(screen.getByText('Your account will be deleted on Saturday 26 December.')).toBeInTheDocument();
    expect(screen.getByText('Until then, guests get no messages and your team can’t sign in.')).toBeInTheDocument();
    expect(screen.getByText('Inbox page')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }));
    await waitFor(() => expect(mock.toastSuccess).toHaveBeenCalledWith('Your account is staying.'));
  });

  it('says why a held deletion is waiting', () => {
    mock.deletion = { state: 'held', scheduled_for: '2026-12-26T09:00:00Z', held_reason: 'plan_active' };
    show();
    expect(screen.getByText('Deleting your account is on hold.')).toBeInTheDocument();
    expect(screen.getByText('Your plan is active, so nothing is deleted. Cancel it in Billing, or keep your account.')).toBeInTheDocument();
  });

  it('reports a refusal to keep it', async () => {
    mock.keep.mockRejectedValue(new Error('It’s too late to keep the account: deleting it has started.'));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }));
    await waitFor(() => expect(mock.toastError).toHaveBeenCalledWith('It’s too late to keep the account: deleting it has started.'));
  });

  it('offers nothing to press once deleting has started', () => {
    mock.deletion = { state: 'purging', scheduled_for: '2026-12-26T09:00:00Z', held_reason: null };
    show();
    expect(screen.getByText('Your account is being deleted.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep my account' })).not.toBeInTheDocument();
  });

  it('shows staff only a notice, in place of every page', async () => {
    mock.role = 'staff';
    show();
    expect(screen.getByRole('heading', { name: 'This account is closing' })).toBeInTheDocument();
    expect(screen.getByText(/asked to delete it on Saturday 26 December\. Until then you can’t see its guests or messages/)).toBeInTheDocument();
    expect(screen.queryByText('Inbox page')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep my account' })).not.toBeInTheDocument();
    const notice = screen.getByRole('region', { name: 'Account closing' });
    fireEvent.click(notice.querySelector('button')!);
    await waitFor(() => expect(mock.signOut).toHaveBeenCalledWith({ scope: 'local' }));
  });
});

it('changes nothing when no deletion is scheduled', () => {
  mock.deletion = null;
  show();
  expect(screen.getByText('Inbox page')).toBeInTheDocument();
  expect(screen.queryByText(/deleted/)).not.toBeInTheDocument();
});
