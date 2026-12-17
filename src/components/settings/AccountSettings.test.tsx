import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountSettings } from './AccountSettings';

const mock = vi.hoisted(() => ({
  role: 'admin' as 'admin' | 'staff',
  rows: { users: { full_name: 'New Member' } as Record<string, unknown> | null, accounts: { name: 'My Account' } as Record<string, unknown> | null },
  tables: [] as string[],
  rpc: vi.fn(),
  signOut: vi.fn(),
  invoke: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('../../integrations/supabase/client', () => ({
  supabase: {
    from: (table: 'users' | 'accounts') => {
      mock.tables.push(table);
      const chain = {
        select: () => chain,
        eq: () => chain,
        single: async () => (mock.rows[table]
          ? { data: mock.rows[table], error: null }
          : { data: null, error: { message: 'failed' } }),
      };
      return chain;
    },
    rpc: mock.rpc,
    auth: { signOut: mock.signOut },
    functions: { invoke: mock.invoke },
  },
}));
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'me', email: 'host@example.com' },
    session: { user: { id: 'me', email: 'host@example.com' } },
    role: mock.role,
    accountId: 'acct',
  }),
}));
vi.mock('./ChangePassword', () => ({ ChangePassword: () => <div>Password row</div> }));
// DangerZone.test.tsx covers it.
vi.mock('./DangerZone', () => ({ DangerZone: () => <section aria-label="Danger zone" /> }));
vi.mock('../ui/Toast', () => ({ useToast: () => ({ toast: { success: mock.toastSuccess, error: mock.toastError } }) }));

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/settings?tab=account']}>
        <Routes>
          <Route path="/settings" element={<AccountSettings />} />
          <Route path="/login" element={<p>Login page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

const details = () => screen.getByRole('region', { name: 'Your details' });
const field = (name: string) => within(details()).getByRole('textbox', { name });

beforeEach(() => {
  mock.role = 'admin';
  mock.rows = { users: { full_name: 'New Member' }, accounts: { name: 'My Account' } };
  mock.tables = [];
  mock.rpc.mockReset().mockImplementation(async (_fn: string, args: { p_name: string }) => ({ data: args.p_name.trim(), error: null }));
  mock.signOut.mockReset().mockResolvedValue({ error: null });
  mock.invoke.mockReset();
  mock.toastSuccess.mockReset();
  mock.toastError.mockReset();
});
afterEach(cleanup);

describe('Your details', () => {
  it('shows signup’s placeholder names as empty fields, with nothing to save yet', async () => {
    show();
    expect(await screen.findByRole('textbox', { name: 'Your name' })).toHaveValue('');
    expect(field('Business name')).toHaveValue('');
    expect(field('Your name')).toHaveAttribute('placeholder', 'e.g. Anna Berg');
    expect(field('Business name')).toHaveAttribute('placeholder', 'e.g. Lakeside Cabins');
    expect(within(details()).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByDisplayValue('New Member')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('My Account')).not.toBeInTheDocument();
  });

  it('saves only what changed', async () => {
    show();
    fireEvent.change(await screen.findByRole('textbox', { name: 'Your name' }), { target: { value: ' Anna Berg ' } });
    fireEvent.click(within(details()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.toastSuccess).toHaveBeenCalledWith('Saved.'));
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.rpc).toHaveBeenCalledWith('set_my_name', { p_name: 'Anna Berg' });
    expect(within(details()).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('saves the business name and shows how invites will read', async () => {
    show();
    fireEvent.change(await screen.findByRole('textbox', { name: 'Business name' }), { target: { value: 'Lakeside Cabins' } });
    expect(screen.getByText('Team invites say “Join Lakeside Cabins on ReviewSail”.')).toBeInTheDocument();
    fireEvent.click(within(details()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith('set_business_name', { p_name: 'Lakeside Cabins' }));
    expect(mock.rpc).not.toHaveBeenCalledWith('set_my_name', expect.anything());
  });

  it('says what invites say while there is no business name', async () => {
    show();
    await screen.findByRole('textbox', { name: 'Business name' });
    expect(screen.getByText('Team invites say “Join the team on ReviewSail” until you add one.')).toBeInTheDocument();
  });

  it('won’t clear a business name that was set', async () => {
    mock.rows.accounts = { name: 'Lakeside Cabins' };
    show();
    const business = await screen.findByRole('textbox', { name: 'Business name' });
    expect(business).toHaveValue('Lakeside Cabins');
    fireEvent.change(business, { target: { value: '  ' } });
    fireEvent.click(within(details()).getByRole('button', { name: 'Save' }));
    expect(await within(details()).findByRole('alert')).toHaveTextContent('Enter a business name.');
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('explains a name the database refuses as too long', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { message: 'name_too_long' } });
    show();
    fireEvent.change(await screen.findByRole('textbox', { name: 'Your name' }), { target: { value: 'Anna' } });
    fireEvent.click(within(details()).getByRole('button', { name: 'Save' }));
    expect(await within(details()).findByRole('alert')).toHaveTextContent('Keep names to 80 characters or fewer.');
    expect(mock.toastSuccess).not.toHaveBeenCalled();
  });

  it('says what to leave out before saving a business name with a web address or phone number', async () => {
    show();
    fireEvent.change(await screen.findByRole('textbox', { name: 'Business name' }), { target: { value: 'Pay at parcel-fee.com' } });
    fireEvent.click(within(details()).getByRole('button', { name: 'Save' }));
    expect(await within(details()).findByRole('alert')).toHaveTextContent('Leave web addresses, email addresses and phone numbers out of the business name.');
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('explains a business name the database refuses for the same reason', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { message: 'name_contact_details' } });
    show();
    fireEvent.change(await screen.findByRole('textbox', { name: 'Business name' }), { target: { value: 'Lakeside Cabins' } });
    fireEvent.click(within(details()).getByRole('button', { name: 'Save' }));
    expect(await within(details()).findByRole('alert')).toHaveTextContent('Leave web addresses, email addresses and phone numbers out of the business name.');
  });

  it('caps both fields at 80 characters', async () => {
    show();
    expect(await screen.findByRole('textbox', { name: 'Your name' })).toHaveAttribute('maxLength', '80');
    expect(field('Business name')).toHaveAttribute('maxLength', '80');
  });

  it('offers a retry when the details don’t load', async () => {
    mock.rows.users = null;
    show();
    expect(await screen.findByText("Couldn't load your details.")).toBeInTheDocument();
    mock.rows.users = { full_name: 'Anna Berg' };
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('textbox', { name: 'Your name' })).toHaveValue('Anna Berg');
  });

  it('gives staff their own name only, without reading the account', async () => {
    mock.role = 'staff';
    mock.rows.users = { full_name: 'Sam Lind' };
    show();
    expect(await screen.findByRole('textbox', { name: 'Your name' })).toHaveValue('Sam Lind');
    expect(screen.queryByRole('textbox', { name: 'Business name' })).not.toBeInTheDocument();
    expect(mock.tables).not.toContain('accounts');
  });
});

describe('Sign-in', () => {
  it('shows who is signed in, and the password row', async () => {
    show();
    const signIn = screen.getByRole('region', { name: 'Sign-in' });
    expect(within(signIn).getByText('host@example.com')).toBeInTheDocument();
    expect(within(signIn).getByText('Administrator')).toBeInTheDocument();
    expect(within(signIn).getByText('Password row')).toBeInTheDocument();
  });

  it('signs out this device only', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Login page')).toBeInTheDocument();
    expect(mock.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('signs out on all devices', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out on all devices' }));
    expect(await screen.findByText('Login page')).toBeInTheDocument();
    expect(mock.signOut).toHaveBeenCalledWith({ scope: 'global' });
  });

  it('stays put and says so when signing out fails', async () => {
    mock.signOut.mockResolvedValue({ error: { message: 'network' } });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out on all devices' }));
    await waitFor(() => expect(mock.toastError).toHaveBeenCalledWith("Couldn't sign out. Try again."));
    expect(screen.queryByText('Login page')).not.toBeInTheDocument();
  });
});

describe('Help and your data', () => {
  it('gives administrators the support address, and a copy of their data by email', async () => {
    show();
    const help = screen.getByRole('region', { name: 'Help and your data' });
    expect(within(help).getByRole('link', { name: 'hello@reviewsail.com' })).toHaveAttribute('href', 'mailto:hello@reviewsail.com');
    expect(within(help).getByRole('link', { name: 'Email us' })).toHaveAttribute('href', 'mailto:hello@reviewsail.com');
    expect(within(help).getByText('To get a copy of your data, email us from the address you sign in with.')).toBeInTheDocument();
    // Deleting is in the Danger zone now, not by email.
    expect(within(help).queryByText(/delete/i)).not.toBeInTheDocument();
  });

  it('gives staff just the support address', async () => {
    mock.role = 'staff';
    show();
    const help = screen.getByRole('region', { name: 'Help and your data' });
    expect(within(help).getByRole('link', { name: 'hello@reviewsail.com' })).toBeInTheDocument();
    expect(within(help).queryByText(/copy of your data|delete|remove you/i)).not.toBeInTheDocument();
  });

  it('ends with the Danger zone, for everyone', () => {
    for (const role of ['admin', 'staff'] as const) {
      mock.role = role;
      show();
      const regions = screen.getAllByRole('region').map(region => region.getAttribute('aria-label'));
      expect(regions[regions.length - 1]).toBe('Danger zone');
      cleanup();
    }
  });
});

describe('Appearance', () => {
  it('says the theme is for this device only', () => {
    show();
    expect(screen.getByText('Only on this device.')).toBeInTheDocument();
    expect(screen.queryByText(/Saved per browser/)).not.toBeInTheDocument();
  });
});
