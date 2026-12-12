import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryWrapper } from '../test/queryWrapper';
import { Sidebar } from './Sidebar';

const mock = vi.hoisted(() => ({ invoke: vi.fn(), role: 'staff' as 'admin' | 'staff' }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: mock.invoke } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: mock.role, user: { id: 'sister' } }) }));
vi.mock('../context/ReviewSailContext', () => ({
  useReviewSail: () => ({
    feedbacks: [],
    locations: [{ id: 'loc-1', name: 'Gransäng' }],
    activeLocationId: 'loc-1',
  }),
}));

const renderAt = (path: string) =>
  render(<MemoryRouter initialEntries={[path]}><Sidebar /></MemoryRouter>, { wrapper: QueryWrapper });

beforeEach(() => {
  vi.clearAllMocks();
  mock.role = 'staff';
  mock.invoke.mockResolvedValue({ data: { success: true, id: 'note-1', emailed: true }, error: null });
});

describe('Feedback on the app', () => {
  it('is there for staff, who have no Settings', () => {
    renderAt('/dashboard');
    expect(screen.getByRole('button', { name: 'Feedback on the app' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
  });

  it('sits right above Settings for admins', () => {
    mock.role = 'admin';
    renderAt('/dashboard');
    const button = screen.getByRole('button', { name: 'Feedback on the app' });
    const settings = screen.getByRole('link', { name: 'Settings' });
    expect(button.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('sends the note with the page and property, then says thanks', async () => {
    const user = userEvent.setup();
    renderAt('/guests?filter=today');
    await user.click(screen.getByRole('button', { name: 'Feedback on the app' }));

    const send = screen.getByRole('button', { name: 'Send feedback' });
    expect(send).toBeDisabled();
    expect(screen.getByText(/this page \(Guests\), Gransäng and your device/)).toBeVisible();

    await user.click(screen.getByRole('radio', { name: 'Broken' }));
    await user.type(screen.getByLabelText('What went wrong?'), 'Import button did nothing');
    await user.type(screen.getByLabelText(/What did you expect instead/), 'A file picker');
    await user.click(send);

    await waitFor(() => expect(screen.getByText('Sent. Thank you!')).toBeVisible());
    expect(mock.invoke).toHaveBeenCalledWith('send-app-feedback', {
      body: expect.objectContaining({
        kind: 'broken',
        message: 'Import button did nothing',
        expected: 'A file picker',
        page: '/guests?filter=today',
        locationId: 'loc-1',
      }),
    });

    // "Send another" starts from an empty form.
    await user.click(screen.getByRole('button', { name: 'Send another' }));
    expect(screen.getByRole('radio', { name: 'Broken' })).not.toBeChecked();
    expect(screen.getByLabelText('What happened?')).toHaveValue('');
  });

  it("shows the server's reason when it refuses, and keeps what was typed", async () => {
    mock.invoke.mockResolvedValue({
      data: null,
      error: { context: { json: async () => ({ error: 'Write a few words about what happened.' }) } },
    });
    const user = userEvent.setup();
    renderAt('/dashboard');
    await user.click(screen.getByRole('button', { name: 'Feedback on the app' }));
    await user.click(screen.getByRole('radio', { name: 'Idea' }));
    await user.type(screen.getByLabelText('What would make it better?'), 'Dark mode');
    await user.click(screen.getByRole('button', { name: 'Send feedback' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Write a few words about what happened.');
    expect(screen.getByLabelText('What would make it better?')).toHaveValue('Dark mode');
  });
});
