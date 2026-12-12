import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryWrapper } from '../test/queryWrapper';
import { Sidebar } from './Sidebar';

const mock = vi.hoisted(() => ({ invoke: vi.fn(), role: 'staff' as 'admin' | 'staff' }));
vi.mock('../lib/appFeedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/appFeedback')>()),
  // jsdom has no canvas; the shrinking itself needs a real browser.
  shrinkPhoto: async () => 'data:image/jpeg;base64,AA==',
}));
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

  it('sends one optional photo, which can be removed before sending', async () => {
    const user = userEvent.setup();
    renderAt('/dashboard');
    await user.click(screen.getByRole('button', { name: 'Feedback on the app' }));
    await user.click(screen.getByRole('radio', { name: 'Broken' }));
    await user.type(screen.getByLabelText('What went wrong?'), 'Layout is off');
    const file = new File(['x'], 'shot.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('Add a screenshot'), file);
    expect(await screen.findByAltText('Screenshot to send')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Remove screenshot' }));
    expect(screen.queryByAltText('Screenshot to send')).not.toBeInTheDocument();
    await user.upload(screen.getByLabelText('Add a screenshot'), file);
    await screen.findByAltText('Screenshot to send');

    await user.click(screen.getByRole('button', { name: 'Send feedback' }));
    await screen.findByText('Sent. Thank you!');
    expect(mock.invoke.mock.calls[0][1].body.photo).toBe('data:image/jpeg;base64,AA==');
  });

  it('See all feedback opens the list', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Sidebar />
        <Routes>
          <Route path="/dashboard" element={<p>Overview page</p>} />
          <Route path="/app-feedback" element={<p>Feedback list</p>} />
        </Routes>
      </MemoryRouter>,
      { wrapper: QueryWrapper },
    );
    await user.click(screen.getByRole('button', { name: 'Feedback on the app' }));
    await user.click(screen.getByRole('radio', { name: 'Love it' }));
    await user.type(screen.getByLabelText('What worked well?'), 'Easy');
    await user.click(screen.getByRole('button', { name: 'Send feedback' }));
    await user.click(await screen.findByRole('button', { name: 'See all feedback' }));
    expect(await screen.findByText('Feedback list')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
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
