import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DangerZone } from './DangerZone';

const mock = vi.hoisted(() => ({
  role: 'admin' as 'admin' | 'staff',
  admins: 1,
  business: 'Gransäng Loft' as string | null,
  deletion: null as null | { state: string; scheduled_for: string; held_reason: string | null },
  billing: { subscriptionStatus: 'canceled' as string, hasStripePlan: true, cancelAtPeriodEnd: false, currentPeriodEnd: null as string | null },
  rpc: vi.fn(),
  invoke: vi.fn(),
  signOut: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('../../integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        single: async () => ({ data: table === 'accounts' ? { name: mock.business ?? 'My Account' } : { full_name: null }, error: null }),
        // The head-only count of administrators.
        then: (resolve: (value: unknown) => void) => resolve({ count: mock.admins, error: null }),
      };
      return chain;
    },
    rpc: mock.rpc,
    functions: { invoke: mock.invoke },
    auth: { signOut: mock.signOut },
  },
}));
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'me', email: 'host@example.com' }, role: mock.role, accountId: 'acct' }),
}));
vi.mock('../../context/ReviewSailContext', () => ({ useReviewSail: () => mock.billing }));
vi.mock('../ui/Toast', () => ({ useToast: () => ({ toast: { success: mock.toastSuccess, error: mock.toastError } }) }));

function Where() {
  const location = useLocation();
  return <p>At {location.pathname}{location.search}</p>;
}

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/settings?tab=account']}>
        <Routes>
          <Route path="/settings" element={<><DangerZone admin={mock.role === 'admin'} /><Where /></>} />
          <Route path="/login" element={<p>Login page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

const zone = () => screen.getByRole('region', { name: 'Danger zone' });
const dialog = () => screen.getByRole('dialog');
/** The button waits for the business name, which the dialog asks for. */
const openDelete = async () => {
  const button = await within(zone()).findByRole('button', { name: 'Delete account' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
};

beforeEach(() => {
  mock.role = 'admin';
  mock.admins = 1;
  mock.business = 'Gransäng Loft';
  mock.deletion = null;
  mock.billing = { subscriptionStatus: 'canceled', hasStripePlan: true, cancelAtPeriodEnd: false, currentPeriodEnd: null };
  mock.rpc.mockReset().mockImplementation(async (name: string) =>
    name === 'my_account_deletion' ? { data: mock.deletion, error: null } : { data: true, error: null });
  mock.invoke.mockReset().mockResolvedValue({ data: { success: true, scheduled_for: '2026-12-26T09:00:00Z' }, error: null });
  mock.signOut.mockReset().mockResolvedValue({ error: null });
  mock.toastSuccess.mockReset();
  mock.toastError.mockReset();
});

describe('Leave this team', () => {
  it('is all staff see, and leaving signs them out', async () => {
    mock.role = 'staff';
    show();
    expect(within(zone()).getByText('You lose access straight away. The account and its data stay.')).toBeInTheDocument();
    expect(within(zone()).queryByText('Delete account')).not.toBeInTheDocument();

    fireEvent.click(within(zone()).getByRole('button', { name: 'Leave team' }));
    expect(within(dialog()).getByRole('heading', { name: 'Leave this team?' })).toBeInTheDocument();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Leave team' }));

    expect(await screen.findByText('Login page')).toBeInTheDocument();
    expect(mock.rpc).toHaveBeenCalledWith('leave_team');
    expect(mock.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mock.toastSuccess).toHaveBeenCalledWith('You’ve left the team.');
  });

  it('explains a refusal in the dialog and stays signed in', async () => {
    mock.role = 'staff';
    mock.rpc.mockImplementation(async (name: string) =>
      name === 'leave_team' ? { error: { message: 'last_admin' } } : { data: null, error: null });
    show();
    fireEvent.click(within(zone()).getByRole('button', { name: 'Leave team' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Leave team' }));
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('You’re the only administrator.');
    expect(mock.signOut).not.toHaveBeenCalled();
  });

  it('is offered to an administrator only while another one stays', async () => {
    show();
    expect(await within(zone()).findByRole('button', { name: 'Delete account' })).toBeInTheDocument();
    expect(within(zone()).queryByRole('button', { name: 'Leave team' })).not.toBeInTheDocument();
  });

  it('is offered to one of two administrators', async () => {
    mock.admins = 2;
    show();
    expect(await within(zone()).findByRole('button', { name: 'Leave team' })).toBeInTheDocument();
  });
});

describe('Delete account', () => {
  it('sends a plan that still bills to Billing first', async () => {
    mock.billing = { subscriptionStatus: 'active', hasStripePlan: true, cancelAtPeriodEnd: false, currentPeriodEnd: null };
    show();
    expect(within(zone()).getByText('Cancel your plan in Billing first. You can delete the account once it has ended.')).toBeInTheDocument();
    expect(within(zone()).queryByRole('button', { name: 'Delete account' })).not.toBeInTheDocument();
    fireEvent.click(within(zone()).getByRole('button', { name: 'Go to Billing' }));
    expect(screen.getByText('At /settings?tab=billing')).toBeInTheDocument();
  });

  it('lets a host on the free trial delete the account, and one with a card cancel first', async () => {
    mock.billing = { subscriptionStatus: 'trialing', hasStripePlan: false, cancelAtPeriodEnd: false, currentPeriodEnd: null };
    show();
    expect(await within(zone()).findByRole('button', { name: 'Delete account' })).toBeInTheDocument();
    cleanup();
    mock.billing = { ...mock.billing, hasStripePlan: true };
    show();
    expect(within(zone()).getByText('Cancel your plan in Billing first. You can delete the account once it has ended.')).toBeInTheDocument();
  });

  it('says when a cancelled plan ends, with nothing to press', () => {
    mock.billing = { subscriptionStatus: 'active', hasStripePlan: true, cancelAtPeriodEnd: true, currentPeriodEnd: '2027-01-15T12:00:00Z' };
    show();
    expect(within(zone()).getByText('Your plan ends on Friday 15 January. You can delete the account after that.')).toBeInTheDocument();
    expect(within(zone()).queryAllByRole('button')).toHaveLength(0);
  });

  it('confirms with the business name and the password, then schedules', async () => {
    show();
    await openDelete();
    const box = dialog();
    expect(within(box).getByRole('heading', { name: 'Delete Gransäng Loft?' })).toBeInTheDocument();
    for (const item of ['every property and its settings', 'all stays and guests', 'messages and guest feedback', 'everyone’s access, including yours']) {
      expect(within(box).getByText(item)).toBeInTheDocument();
    }
    const confirm = within(box).getByRole('button', { name: 'Delete account' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(box).getByLabelText(/to confirm/), { target: { value: 'gransäng loft' } });
    fireEvent.change(within(box).getByLabelText('Your password'), { target: { value: 'correct horse' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(box).getByLabelText(/to confirm/), { target: { value: 'Gransäng Loft' } });
    expect(confirm).toBeEnabled();

    fireEvent.click(confirm);
    await waitFor(() => expect(mock.toastSuccess).toHaveBeenCalledWith('Your account will be deleted on Saturday 26 December.'));
    expect(mock.invoke).toHaveBeenCalledWith('delete-account', { body: { confirm: 'Gransäng Loft', password: 'correct horse' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // The deletion status is read again, so the row and banner change at once.
    expect(mock.rpc.mock.calls.filter(([name]) => name === 'my_account_deletion').length).toBeGreaterThan(1);
  });

  it('wants DELETE when nobody chose a business name', async () => {
    mock.business = null;
    show();
    await openDelete();
    expect(within(dialog()).getByRole('heading', { name: 'Delete this account?' })).toBeInTheDocument();
    expect(within(dialog()).getByText('DELETE')).toBeInTheDocument();
  });

  it('shows the function’s refusal and clears a wrong password', async () => {
    mock.invoke.mockResolvedValue({
      data: null,
      error: { context: { json: async () => ({ code: 'wrong_password', error: 'That isn’t your password.' }) } },
    });
    show();
    await openDelete();
    fireEvent.change(within(dialog()).getByLabelText(/to confirm/), { target: { value: 'Gransäng Loft' } });
    fireEvent.change(within(dialog()).getByLabelText('Your password'), { target: { value: 'wrong' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete account' }));
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('That isn’t your password.');
    expect(within(dialog()).getByLabelText('Your password')).toHaveValue('');
    expect(mock.toastSuccess).not.toHaveBeenCalled();
  });

  it('offers to keep an account that is scheduled for deletion', async () => {
    mock.deletion = { state: 'scheduled', scheduled_for: '2026-12-26T09:00:00Z', held_reason: null };
    show();
    expect(await within(zone()).findByText(/Scheduled for Saturday 26 December/)).toBeInTheDocument();
    fireEvent.click(within(zone()).getByRole('button', { name: 'Keep my account' }));
    await waitFor(() => expect(mock.toastSuccess).toHaveBeenCalledWith('Your account is staying.'));
    expect(mock.rpc).toHaveBeenCalledWith('cancel_account_deletion');
  });

  it('says a held deletion is waiting, not when it will happen', async () => {
    mock.deletion = { state: 'held', scheduled_for: '2026-12-26T09:00:00Z', held_reason: 'plan_active' };
    show();
    expect(await within(zone()).findByText('On hold while your plan is active. Cancel it in Billing, or keep your account.')).toBeInTheDocument();
    expect(within(zone()).queryByText(/Scheduled for/)).not.toBeInTheDocument();
    expect(within(zone()).getByRole('button', { name: 'Keep my account' })).toBeInTheDocument();
  });

  it('has nothing to press once deleting has started', async () => {
    mock.deletion = { state: 'purging', scheduled_for: '2026-12-26T09:00:00Z', held_reason: null };
    show();
    expect(await within(zone()).findByText('Deleting the account has started.')).toBeInTheDocument();
    expect(within(zone()).queryByRole('button', { name: /keep|delete/i })).not.toBeInTheDocument();
  });
});
