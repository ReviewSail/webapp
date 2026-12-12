import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../integrations/supabase/client', () => {
  const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: { full_name: null, name: 'My Account' }, error: null }) };
  return { supabase: { functions: { invoke }, from: () => chain, rpc: vi.fn(), auth: { signOut: vi.fn() } } };
});
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({
  role: 'admin', accountId: 'acct',
  user: { id: 'me', email: 'admin@example.invalid' },
  session: { user: { id: 'me', email: 'admin@example.invalid' } },
}) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => ({
  locations: [], orders: [], customers: [], reviewRequests: [], feedbacks: [], activeLocationId: null, digestSetting: null,
}) }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { error: vi.fn(), success: vi.fn() } }) }));
vi.mock('../components/settings/ChangePassword', () => ({ ChangePassword: () => null }));

it('handles account deletion by email: no delete button, no call to the paused endpoint', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/settings?tab=account']}><SettingsPage /></MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('textbox', { name: 'Your name' })).toBeInTheDocument();
  expect(screen.getByText(/to delete your account, email us from the address you sign in with/)).toBeInTheDocument();
  expect(screen.queryByText('Account deletion temporarily paused')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
  expect(invoke).not.toHaveBeenCalled();
});
