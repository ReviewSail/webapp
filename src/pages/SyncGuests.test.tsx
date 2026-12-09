import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SyncGuests from './SyncGuests';

/**
 * Covers the manual "Add Guest" path and the template download. The page is
 * behind auth in the running app, so this is where those two actually get
 * exercised against the real components.
 */

const addCustomer = vi.fn();
const addOrder = vi.fn();
const addReviewRequest = vi.fn();

vi.mock('../context/ReviewSailContext', () => ({
  useReviewSail: () => ({
    addCustomer,
    addOrder,
    addReviewRequest,
    activeLocationId: 'loc-1',
    locations: [{ id: 'loc-1', name: 'Sea View Hotel', timezone: 'UTC', midstayEnabled: true, checkinSchedule: 'arrival', guestLinkCode: 'a1b2c3d4e5f60718' }],
    resetGuestLink: vi.fn(),
    // Consumed by the embedded CSV wizard.
    bulkImport: vi.fn(),
  }),
}));

const fill = (label: RegExp, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

beforeEach(() => {
  vi.clearAllMocks();
  addCustomer.mockResolvedValue({ id: 'cust-1', firstName: 'Ada', lastName: 'Lovelace' });
  addOrder.mockResolvedValue({ id: 'order-1' });
  addReviewRequest.mockResolvedValue(undefined);
});

/** The form's labels aren't htmlFor-linked, so target inputs by placeholder. */
const setField = (placeholder: string, value: string) => {
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
};

it('offers the guest details link above everything else', () => {
  render(<SyncGuests />);
  expect(screen.getByRole('heading', { name: 'Guest details link' })).toBeVisible();
  expect(screen.getByText(`${window.location.origin}/stay/a1b2c3d4e5f60718`)).toBeVisible();
});

describe('the manual add-guest form', () => {
  it('records the reservation source on the stay', async () => {
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    setField('guest@example.com', 'ada@example.com');
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'airbnb' } });
    fireEvent.click(screen.getByRole('button', { name: /Add Guest & Queue Review/ }));

    await waitFor(() => expect(addOrder).toHaveBeenCalled());
    expect(addOrder.mock.calls[0][0]).toMatchObject({ source: 'airbnb', locationId: 'loc-1' });
  });

  it('asks where the guest booked, rather than guessing Direct', async () => {
    render(<SyncGuests />);
    expect((screen.getByLabelText(/Reservation Source/i) as HTMLSelectElement).value).toBe('');

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    setField('guest@example.com', 'ada@example.com');
    fireEvent.click(screen.getByRole('button', { name: /Add Guest & Queue Review/ }));

    expect(await screen.findByText('Choose where this guest booked.')).toBeVisible();
    expect(addOrder).not.toHaveBeenCalled();
  });

  it('marks the stay Airbnb when the email is an Airbnb forwarding address', async () => {
    render(<SyncGuests />);
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'direct' } });
    setField('guest@example.com', 'k3x9a@guest.airbnb.com');
    expect((screen.getByLabelText(/Reservation Source/i) as HTMLSelectElement).value).toBe('airbnb');
    expect(screen.getByText('This is an Airbnb email address, so this stay is marked Airbnb.')).toBeVisible();
  });

  it('still queues a review request', async () => {
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    setField('guest@example.com', 'ada@example.com');
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'direct' } });
    fireEvent.click(screen.getByRole('button', { name: /Add Guest & Queue Review/ }));

    await waitFor(() => expect(addReviewRequest).toHaveBeenCalledWith('order-1'));
  });

  it('rejects a guest with no way to be contacted', async () => {
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    fireEvent.click(screen.getByRole('button', { name: /Add Guest & Queue Review/ }));

    expect(await screen.findByText(/cannot be contacted/i)).toBeInTheDocument();
    expect(addCustomer).not.toHaveBeenCalled();
  });

  it('rejects a phone that is only formatting characters', async () => {
    // The old form counted "+1 555" as 6 characters and let it through; the
    // shared rule counts digits.
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    setField('+1 555-0100', '+1 555');
    fireEvent.click(screen.getByRole('button', { name: /Add Guest & Queue Review/ }));

    expect(await screen.findByText(/too short/i)).toBeInTheDocument();
    expect(addCustomer).not.toHaveBeenCalled();
  });

  it('rejects an address the browser accepts but we cannot deliver to', async () => {
    // "ada@b" satisfies the native type="email" check, which has no TLD rule,
    // so this is the case our own validation actually has to catch. A value
    // like "ada@" never reaches us at all — the browser blocks the submit.
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    setField('guest@example.com', 'ada@b');
    fireEvent.click(screen.getByRole('button', { name: /Add Guest & Queue Review/ }));

    expect(await screen.findByText(/Invalid email address/i)).toBeInTheDocument();
    expect(addCustomer).not.toHaveBeenCalled();
  });

  it('requires both halves of the name', async () => {
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('guest@example.com', 'ada@example.com');
    fireEvent.click(screen.getByRole('button', { name: /Add Guest & Queue Review/ }));

    expect(await screen.findByText(/both required/i)).toBeInTheDocument();
    expect(addCustomer).not.toHaveBeenCalled();
  });

  it('keeps the chosen source after a successful add', async () => {
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    setField('guest@example.com', 'ada@example.com');
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'booking_com' } });
    fireEvent.click(screen.getByRole('button', { name: /Add Guest & Queue Review/ }));

    await waitFor(() => expect(addReviewRequest).toHaveBeenCalled());
    // An owner entering walk-ins is entering several in a row.
    expect((screen.getByLabelText(/Reservation Source/i) as HTMLSelectElement).value).toBe('booking_com');
    expect((screen.getByPlaceholderText('John') as HTMLInputElement).value).toBe('');
  });
});

describe('the template download', () => {
  it('offers a template button next to the download help', () => {
    render(<SyncGuests />);

    expect(screen.getByRole('button', { name: /Download Template/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /How to download your list/ })).toBeInTheDocument();
  });

  it('generates a real CSV file client-side with no backend call', () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<SyncGuests />);
    fireEvent.click(screen.getByRole('button', { name: /Download Template/ }));

    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();

    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob.type).toContain('text/csv');

    createObjectURL.mockRestore();
    click.mockRestore();
  });
});

describe('the default checkout date', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each([
    ['America/New_York', '2026-12-08T02:00:00Z', '2026-12-07'],
    ['Europe/Stockholm', '2026-12-07T23:30:00Z', '2026-12-08'],
  ])('is today on the host\'s calendar in %s', (zone, instant, today) => {
    vi.stubEnv('TZ', zone);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(instant));
    const { container } = render(<SyncGuests />);

    expect(container.querySelector(`input[type="date"][value="${today}"]`)).not.toBeNull();
  });
});

describe('what the form tells the host', () => {
  it('says what a booking needs', () => {
    render(<SyncGuests />);
    expect(screen.getByText('Needs a name, check-out date, and an email or phone.')).toBeVisible();
  });

  it('says Airbnb guests aren’t messaged, so there’s no need to add them', () => {
    render(<SyncGuests />);
    expect(screen.queryByText('Airbnb asks hosts to keep reviews and feedback for Airbnb stays on Airbnb, so ReviewSail doesn’t message those guests. You don’t need to add Airbnb stays.')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'airbnb' } });
    expect(screen.getByText('Airbnb asks hosts to keep reviews and feedback for Airbnb stays on Airbnb, so ReviewSail doesn’t message those guests. You don’t need to add Airbnb stays.')).toBeVisible();
  });

  it('gives ready-made Airbnb messages and answers, where hosts look for Airbnb', () => {
    render(<SyncGuests />);
    expect(screen.getByText(/Hi! Welcome to Sea View Hotel\./)).not.toBeVisible();
    fireEvent.click(screen.getByText('Airbnb guests'));
    expect(screen.getByText(/Hi! Welcome to Sea View Hotel\./)).toBeVisible();
    expect(screen.getByText('Why doesn’t ReviewSail message Airbnb guests?')).toBeVisible();
  });

  it('says a guest who has already arrived misses the check-in', () => {
    render(<SyncGuests />);
    expect(screen.queryByText(/already arrived/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Check-in Date'), { target: { value: '2020-01-01' } });
    expect(screen.getByText('This guest has already arrived, so they won’t get a check-in. They still get the after-checkout messages.')).toBeVisible();
    // An Airbnb guest gets no messages at all, so the note would mislead.
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'airbnb' } });
    expect(screen.queryByText(/already arrived/)).not.toBeInTheDocument();
  });
});
