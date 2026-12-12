import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChangePassword } from './ChangePassword';

const mock = vi.hoisted(() => ({
  checkPassword: vi.fn(),
  updateUser: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock('../../integrations/supabase/checkPassword', () => ({ checkPassword: mock.checkPassword }));
vi.mock('../../integrations/supabase/client', () => ({
  supabase: { auth: { updateUser: mock.updateUser, resetPasswordForEmail: mock.resetPasswordForEmail } },
}));
vi.mock('../ui/Toast', () => ({ useToast: () => ({ toast: { success: mock.toastSuccess, error: vi.fn() } }) }));

beforeEach(() => {
  mock.checkPassword.mockReset().mockResolvedValue('ok');
  mock.updateUser.mockReset().mockResolvedValue({ data: { user: { id: 'me' } }, error: null });
  mock.resetPasswordForEmail.mockReset().mockResolvedValue({ data: {}, error: null });
  mock.toastSuccess.mockReset();
});
afterEach(cleanup);

const open = () => {
  render(<ChangePassword email="host@example.com" userId="me" />);
  fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
};
const fill = (current: string, next: string) => {
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: current } });
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: next } });
};
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Save new password' }));

describe('ChangePassword', () => {
  it('starts closed, with the password hidden', () => {
    render(<ChangePassword email="host@example.com" userId="me" />);
    expect(screen.getByText('Password')).toBeInTheDocument();
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
  });

  it('checks the current password, then saves the new one and says so', async () => {
    open();
    fill('old-password', 'new-password-1');
    submit();
    await waitFor(() => expect(mock.toastSuccess).toHaveBeenCalledWith('Password changed.'));
    expect(mock.checkPassword).toHaveBeenCalledWith('host@example.com', 'old-password', 'me');
    expect(mock.updateUser).toHaveBeenCalledWith({ password: 'new-password-1', current_password: 'old-password' });
    // The form closes and forgets what was typed.
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
  });

  it('refuses a new password under 8 characters without calling anything', async () => {
    open();
    fill('old-password', 'short');
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Password must be at least 8 characters.');
    expect(mock.checkPassword).not.toHaveBeenCalled();
    expect(mock.updateUser).not.toHaveBeenCalled();
  });

  it('refuses the same password again', async () => {
    open();
    fill('same-password', 'same-password');
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a password different from your current password.');
    expect(mock.updateUser).not.toHaveBeenCalled();
  });

  it('changes nothing when the current password is wrong', async () => {
    mock.checkPassword.mockResolvedValue('wrong');
    open();
    fill('guess', 'new-password-1');
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent("That isn't your current password.");
    expect(mock.updateUser).not.toHaveBeenCalled();
    expect(screen.getByLabelText('New password')).toHaveValue('new-password-1');
  });

  it('says so when the check itself fails', async () => {
    mock.checkPassword.mockResolvedValue('failed');
    open();
    fill('old-password', 'new-password-1');
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't check your password. Try again.");
    expect(mock.updateUser).not.toHaveBeenCalled();
  });

  it.each([
    ['weak_password', 'Choose a stronger password that meets the account password policy.'],
    ['same_password', 'Choose a password different from your current password.'],
    ['reauthentication_needed', 'For your security, sign out, sign back in, then change your password.'],
    ['over_request_rate_limit', "We couldn't change your password. Try again."],
  ])('explains a %s refusal', async (code, words) => {
    mock.updateUser.mockResolvedValue({ data: { user: null }, error: { code, status: 422 } });
    open();
    fill('old-password', 'new-password-1');
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(mock.toastSuccess).not.toHaveBeenCalled();
  });

  it('closes without saving on Cancel', () => {
    open();
    fill('old-password', 'new-password-1');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
    expect(mock.checkPassword).not.toHaveBeenCalled();
  });

  it('emails a reset link to the signed-in address for a forgotten password', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Email me a reset link' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Reset link sent. Check your email.');
    expect(mock.resetPasswordForEmail).toHaveBeenCalledWith('host@example.com', {
      redirectTo: `${window.location.origin}/reset-password`,
    });
  });
});
