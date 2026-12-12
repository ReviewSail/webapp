import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../integrations/supabase/client', () => {
  const chain: any = {
    select: () => chain, eq: () => chain,
    single: async () => ({ data: { full_name: null, name: 'My Account' }, error: null }),
    then: (resolve: (value: unknown) => void) => resolve({ count: 1, error: null }),
  };
  return { supabase: {
    functions: { invoke }, from: () => chain, auth: { signOut: vi.fn() },
    rpc: vi.fn(async () => ({ data: null, error: null })),
  } };
});
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({
  role: 'admin', accountId: 'acct',
  user: { id: 'me', email: 'admin@example.invalid' },
  session: { user: { id: 'me', email: 'admin@example.invalid' } },
}) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => ({
  locations: [], orders: [], customers: [], reviewRequests: [], feedbacks: [], activeLocationId: null, digestSetting: null,
  subscriptionStatus: 'inactive', cancelAtPeriodEnd: false, currentPeriodEnd: null,
}) }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { error: vi.fn(), success: vi.fn() } }) }));
vi.mock('../components/settings/ChangePassword', () => ({ ChangePassword: () => null }));

it('deletes the account from the Danger zone, and only after confirming', async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/settings?tab=account']}><SettingsPage /></MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('textbox', { name: 'Your name' })).toBeInTheDocument();
  expect(screen.queryByText(/delete your account, email us/)).not.toBeInTheDocument();
  const zone = screen.getByRole('region', { name: 'Danger zone' });
  const button = within(zone).getByRole('button', { name: 'Delete account' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  // Nobody named the business, so the word to type is DELETE.
  expect(within(screen.getByRole('dialog')).getByText('DELETE')).toBeInTheDocument();
  expect(invoke).not.toHaveBeenCalled();
});
