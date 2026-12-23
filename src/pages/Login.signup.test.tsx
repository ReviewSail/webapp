import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Login from './Login';
import { composeOwnerAlert } from '../../supabase/functions/owner-feedback-alerts/alertEmail';

const auth = vi.hoisted(() => ({ signUp: vi.fn(), resend: vi.fn() }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ session: null, loading: false }) }));
vi.mock('../context/ThemeContext', () => ({ useTheme: () => ({ resolved: 'light' }) }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { auth } }));
vi.mock('@supabase/auth-ui-react', () => ({ Auth: () => <p>Sign-in form</p> }));

const redirect = window.location.origin + '/login';
const open = (search = '') => {
  render(<MemoryRouter initialEntries={['/login' + search]}><Login /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
};
const fill = (email = 'host@example.com', password = 'a-long-password') => {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
};
beforeEach(() => {
  auth.signUp.mockReset().mockResolvedValue({ data: { user: { id: 'u' }, session: null }, error: null });
  auth.resend.mockReset().mockResolvedValue({ data: {}, error: null });
});
afterEach(cleanup);

it('says what it costs and what is agreed to, before asking for anything', () => {
  open();
  expect(screen.getByRole('heading', { level: 1, name: 'Create your account' })).toBeVisible();
  expect(screen.getByText('14 days free, then $15 a month. No card needed.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', 'https://reviewsail.com/terms');
  expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', 'https://reviewsail.com/privacy');
  expect(screen.getByText('Hi Anna! How was your first night? Need anything? Ask your host.')).toBeVisible();
  // What happens next: the guest answers, and the host's phone shows ReviewSail's own alert.
  const example = screen.getByRole('figure', { name: 'Example of a guest asking for help' });
  expect(within(example).getByText('The heating won’t turn on.')).toBeVisible();
  const alert = composeOwnerAlert({ property: 'Lake House', inboxUrl: 'https://app.invalid/inbox', issueId: 'example' });
  expect(within(example).getByText(alert.subject)).toBeVisible();
  expect(within(example).getByText(/^Lake House\. Open the report/)).toBeVisible();
  expect(screen.queryByText('Sign-in form')).not.toBeInTheDocument();
});
it.each([['', redirect], ['?next=inbox', redirect + '?next=inbox'], ['?next=https://evil.invalid', redirect]])(
  'creates the account and says to check the email (%s)', async (search, emailRedirectTo) => {
    open(search); fill('  host@example.com ');
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toHaveFocus();
    expect(screen.getByText('host@example.com')).toBeVisible();
    expect(auth.signUp).toHaveBeenCalledWith({ email: 'host@example.com', password: 'a-long-password', options: { emailRedirectTo } });
  });
it('asks for an email and a long enough password beside the fields, sending nothing', async () => {
  open(); fill('host@home', 'short');
  expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('Check this email address. It should look like you@example.com.');
  expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('Use at least 8 characters.');
  expect(screen.getByLabelText('Email')).toHaveFocus();
  expect(auth.signUp).not.toHaveBeenCalled();
});
it('says why an account could not be created, and lets the host try again', async () => {
  auth.signUp.mockResolvedValueOnce({ data: { user: null, session: null }, error: { code: 'weak_password', message: 'Password is known to be weak' } })
    .mockResolvedValueOnce({ data: { user: null, session: null }, error: { code: 'user_already_exists', message: 'User already registered' } })
    .mockRejectedValueOnce(new TypeError('Failed to fetch'));
  open(); fill();
  expect(await screen.findByRole('alert')).toHaveTextContent('Password is known to be weak');
  fill();
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('There’s already an account with this email. Sign in instead.'));
  fill();
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t create your account. Check your connection and try again.'));
  fill();
  expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeVisible();
});
it('sends the email again, and says to wait when it is too soon', async () => {
  open(); fill();
  fireEvent.click(await screen.findByRole('button', { name: 'Send it again' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Sent again.');
  expect(auth.resend).toHaveBeenCalledWith({ type: 'signup', email: 'host@example.com', options: { emailRedirectTo: redirect } });
  auth.resend.mockResolvedValueOnce({ data: {}, error: { code: 'over_email_send_rate_limit', message: 'For security purposes, you can only request this after 42 seconds.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send it again' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Wait a minute, then send it again.');
  expect(screen.queryByText('Sent again.')).not.toBeInTheDocument();
});
it('goes back for another email, and to sign in for a host who already has an account', async () => {
  open(); fill();
  fireEvent.click(await screen.findByRole('button', { name: 'Use another email' }));
  expect(screen.getByLabelText('Email')).toHaveValue('host@example.com');
  expect(screen.getByLabelText('Password')).toHaveValue('');
  fill();
  fireEvent.click(await screen.findByRole('button', { name: 'Already have an account? Sign in' }));
  expect(screen.getByText('Sign-in form')).toBeVisible();
});
