import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ReviewReply from './ReviewReply';

const fixture = vi.hoisted(() => ({
  invoke: vi.fn(),
  state: {} as any,
}));

vi.mock('../integrations/supabase/client', () => ({
  supabase: { functions: { invoke: fixture.invoke } },
}));

vi.mock('../context/ReviewSailContext', () => ({
  useReviewSail: () => fixture.state,
}));

describe('ReviewReply draft flow (test-only response)', () => {
  beforeEach(() => {
    fixture.invoke.mockReset();
    fixture.state = {
      activeLocationId: '00000000-0000-4000-8000-000000000001',
      locations: [{ id: '00000000-0000-4000-8000-000000000001', name: 'ReviewSail Preview Test Property' }],
    };
  });

  it('sends the entered review, topic, tone, and property to the draft flow and displays its response', async () => {
    const testDraft = 'We are sorry the hallway noise disrupted your sleep. Guest comfort matters to us, and our team will review this. Please contact us directly so we can learn more.';
    fixture.invoke.mockResolvedValue({ data: { draft: testDraft }, error: null });

    render(<ReviewReply />);
    fireEvent.change(screen.getByLabelText('Review Text'), {
      target: { value: 'The room was comfortable, but hallway noise kept me awake.' },
    });
    fireEvent.change(screen.getByLabelText('Review Topic'), {
      target: { value: 'noise-complaint' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Concise' }));
    fireEvent.click(screen.getByRole('button', { name: 'AI Generate Draft' }));

    await waitFor(() => expect(screen.getByDisplayValue(testDraft)).toBeVisible());
    expect(fixture.invoke).toHaveBeenCalledTimes(1);
    expect(fixture.invoke).toHaveBeenCalledWith('generate-review-reply', {
      body: expect.objectContaining({
        locationId: '00000000-0000-4000-8000-000000000001',
        reviewText: 'The room was comfortable, but hallway noise kept me awake.',
        topic: 'noise-complaint',
        tone: 'concise',
      }),
    });
  });

  it('keeps generation disabled until review text is entered', () => {
    render(<ReviewReply />);
    expect(screen.getByRole('button', { name: 'AI Generate Draft' })).toBeDisabled();
    expect(fixture.invoke).not.toHaveBeenCalled();
  });

  it('shows a loading state and prevents another request until the first completes', async () => {
    let resolveInvoke!: (value: unknown) => void;
    fixture.invoke.mockReturnValue(new Promise((resolve) => { resolveInvoke = resolve; }));
    render(<ReviewReply />);
    fireEvent.change(screen.getByLabelText('Review Text'), { target: { value: 'A synthetic review.' } });
    fireEvent.click(screen.getByRole('button', { name: 'AI Generate Draft' }));

    const loadingButton = screen.getByRole('button', { name: 'Generating Draft...' });
    expect(loadingButton).toBeDisabled();
    expect(fixture.invoke).toHaveBeenCalledTimes(1);
    resolveInvoke({ data: { draft: 'A deterministic test reply.' }, error: null });
    await waitFor(() => expect(screen.getByDisplayValue('A deterministic test reply.')).toBeVisible());
  });

  it('announces an invocation error and allows a successful retry', async () => {
    fixture.invoke
      .mockResolvedValueOnce({ data: null, error: { message: 'Temporary test failure' } })
      .mockResolvedValueOnce({ data: { draft: 'Retry succeeded with a test response.' }, error: null });
    render(<ReviewReply />);
    fireEvent.change(screen.getByLabelText('Review Text'), { target: { value: 'A synthetic review.' } });
    fireEvent.click(screen.getByRole('button', { name: 'AI Generate Draft' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Temporary test failure');
    fireEvent.click(screen.getByRole('button', { name: 'AI Generate Draft' }));
    expect(await screen.findByDisplayValue('Retry succeeded with a test response.')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(fixture.invoke).toHaveBeenCalledTimes(2);
  });

  it('explains the draft limit and wait time for a mocked 429 response', async () => {
    fixture.invoke.mockRejectedValue({
      message: 'Edge Function returned a non-2xx status code',
      context: new Response(JSON.stringify({ error: 'Draft limit reached', retry_after_seconds: 125 }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '125' },
      }),
    });
    render(<ReviewReply />);
    fireEvent.change(screen.getByLabelText('Review Text'), { target: { value: 'A synthetic review.' } });
    fireEvent.click(screen.getByRole('button', { name: 'AI Generate Draft' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You’ve reached this account’s draft limit. You can generate another draft in about 3 minutes. The limit resets automatically.',
    );
    expect(fixture.invoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ data: null, error: null }, 'No draft was returned. Please try again.'],
    [{ data: { draft: '   ' }, error: null }, 'No draft was returned. Please try again.'],
    [{ data: { error: 'The test service rejected the request.' }, error: null }, 'The test service rejected the request.'],
  ])('shows a useful error for an unusable response', async (response, expectedMessage) => {
    fixture.invoke.mockResolvedValue(response);
    render(<ReviewReply />);
    fireEvent.change(screen.getByLabelText('Review Text'), { target: { value: 'A synthetic review.' } });
    fireEvent.click(screen.getByRole('button', { name: 'AI Generate Draft' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(expectedMessage);
    expect(screen.queryByRole('textbox', { name: 'Generated reply draft' })).not.toBeInTheDocument();
  });

  it('lets the user edit, copy, and reset a returned test draft', async () => {
    fixture.invoke.mockResolvedValue({ data: { draft: 'Original test draft.' }, error: null });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    render(<ReviewReply />);
    const review = screen.getByLabelText('Review Text');
    fireEvent.change(review, { target: { value: 'A synthetic review.' } });
    fireEvent.click(screen.getByRole('button', { name: 'AI Generate Draft' }));
    const draft = await screen.findByRole('textbox', { name: 'Generated reply draft' });
    fireEvent.change(draft, { target: { value: 'Edited test draft.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy Reply' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Edited test draft.'));
    expect(screen.getAllByText('Copied!')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: /^Reset$/ }));
    expect(screen.queryByRole('textbox', { name: 'Generated reply draft' })).not.toBeInTheDocument();
    expect(review).toHaveValue('');
    expect(fixture.invoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['5-star-comments', '5-star with comments', 'Thank the guest for their kind words.'],
    ['5-star-no-text', '5-star no text', 'Thank the guest for the perfect rating.'],
    ['staff-praise', 'Staff praise', 'Thank the guest for specifically mentioning the team.'],
    ['cleanliness-praise', 'Cleanliness praise', 'Acknowledge the guest\'s appreciation for cleanliness.'],
    ['location-amenities', 'Location / amenities praise', 'Thank the guest for appreciating the location and amenities.'],
    ['3-star-mixed', '3-star mixed review', 'Acknowledge both positive and negative points mentioned.'],
    ['cleanliness-complaint', 'Cleanliness complaint', 'Sincerely apologize for the cleanliness concern.'],
    ['noise-complaint', 'Noise complaint', 'Apologize for the noise disruption.'],
    ['service-complaint', 'Service complaint', 'Apologize sincerely for the service shortfall.'],
    ['inaccurate-unfair', 'Inaccurate / unfair review', 'Acknowledge the feedback respectfully.'],
  ])('shows matching guidance for the %s topic', (value, _label, guidance) => {
    render(<ReviewReply />);
    fireEvent.change(screen.getByLabelText('Review Topic'), { target: { value } });
    expect(screen.getByText(guidance, { exact: false })).toBeVisible();
    expect(fixture.invoke).not.toHaveBeenCalled();
  });
});
