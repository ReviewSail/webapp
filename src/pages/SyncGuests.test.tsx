import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as rtlRender, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SyncGuests from './SyncGuests';

const render = (ui: React.ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);

/**
 * Covers the manual "Add Guest" path and the template download. The page is
 * behind auth in the running app, so this is where those two actually get
 * exercised against the real components.
 */

const addCustomer = vi.fn();
const addOrder = vi.fn();
const addReviewRequest = vi.fn();
const property = vi.hoisted(() => ({ midstayEnabled: true as boolean, bookingSites: null as string[] | null, timezone: 'UTC' }));
const auth = vi.hoisted(() => ({ role: 'admin' as 'admin' | 'staff' }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: auth.role }) }));

vi.mock('../context/ReviewSailContext', () => ({
  useReviewSail: () => ({
    addCustomer,
    addOrder,
    addReviewRequest,
    activeLocationId: 'loc-1',
    locations: [{ id: 'loc-1', name: 'Sea View Hotel', timezone: property.timezone, midstayEnabled: property.midstayEnabled, checkinSchedule: 'arrival', guestLinkCode: 'a1b2c3d4e5f60718', bookingSites: property.bookingSites }],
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
  localStorage.clear();
  property.midstayEnabled = true;
  property.bookingSites = null;
  property.timezone = 'UTC';
  auth.role = 'admin';
  addCustomer.mockResolvedValue({ id: 'cust-1', firstName: 'Ada', lastName: 'Lovelace' });
  addOrder.mockResolvedValue({ id: 'order-1' });
  addReviewRequest.mockResolvedValue(undefined);
});

/** The form's labels aren't htmlFor-linked, so target inputs by placeholder. */
const setField = (placeholder: string, value: string) => {
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
};

const chooseBooking = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

describe('where the guest booked', () => {
  it('is asked first, and a direct booking shows the guest details link and the form', () => {
    render(<SyncGuests />);
    expect(screen.getByRole('heading', { name: 'Where did the guest book?' })).toBeVisible();
    // Airbnb stays are never messaged, so Airbnb isn't a way to add one.
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Direct', 'Booking.com & others']);
    expect(screen.getByRole('tab', { name: 'Direct' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: 'Guest details link' })).toBeVisible();
    expect(screen.getByText(`${window.location.origin}/stay/a1b2c3d4e5f60718`)).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Add a guest by hand' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Upload your reservations list' })).not.toBeInTheDocument();
  });

  it('keeps the reservations list, its template and its how-to together for booking sites', () => {
    render(<SyncGuests />);
    chooseBooking('Booking.com & others');
    const upload = screen.getByRole('region', { name: 'Upload your reservations list' });
    expect(within(upload).getByRole('button', { name: /Download template/ })).toBeVisible();
    expect(within(upload).getByRole('button', { name: /How to download your list/ })).toBeVisible();
    // A list from Booking.com can lack emails; those guests are added by hand.
    expect(screen.getByRole('heading', { name: 'Add a guest by hand' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Guest details link' })).not.toBeInTheDocument();
  });

  it('remembers the last choice on this browser', () => {
    const { unmount } = render(<SyncGuests />);
    chooseBooking('Booking.com & others');
    unmount();
    render(<SyncGuests />);
    expect(screen.getByRole('tab', { name: 'Booking.com & others' })).toHaveAttribute('aria-selected', 'true');
  });

  it('leaves the printed guest help code to Settings, where how guests reach you lives', () => {
    render(<SyncGuests />);
    for (const name of ['Direct', 'Booking.com & others']) {
      chooseBooking(name);
      expect(screen.queryByRole('heading', { name: 'Guest help link' })).not.toBeInTheDocument();
      // Hosts who look for it here are told where it went.
      expect(screen.getByRole('link', { name: 'guest help page' })).toHaveAttribute('href', '/settings?tab=locations');
    }
  });

  it('keeps the help code on this page for staff, who can’t open Settings', () => {
    auth.role = 'staff';
    render(<SyncGuests />);
    expect(screen.queryByRole('link', { name: 'guest help page' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Guest help link' })).not.toBeVisible();
    fireEvent.click(screen.getByText('QR code guests scan at the property'));
    expect(screen.getByRole('heading', { name: 'Guest help link' })).toBeVisible();
  });
});

describe('the manual add-guest form', () => {
  it('records the reservation source on the stay', async () => {
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    setField('guest@example.com', 'ada@example.com');
    fill(/Check-out date/, '2099-01-10');
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'airbnb' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add guest' }));

    await waitFor(() => expect(addOrder).toHaveBeenCalled());
    expect(addOrder.mock.calls[0][0]).toMatchObject({ source: 'airbnb', locationId: 'loc-1' });
  });

  it('asks where the guest booked, rather than guessing Direct', async () => {
    render(<SyncGuests />);
    expect((screen.getByLabelText(/Reservation Source/i) as HTMLSelectElement).value).toBe('');

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    setField('guest@example.com', 'ada@example.com');
    fill(/Check-out date/, '2099-01-10');
    fireEvent.click(screen.getByRole('button', { name: 'Add guest' }));

    expect(await screen.findByText('Choose where this guest booked.')).toBeVisible();
    expect(addOrder).not.toHaveBeenCalled();
  });

  it('marks the stay Airbnb when the email is an Airbnb forwarding address', async () => {
    render(<SyncGuests />);
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'direct' } });
    setField('guest@example.com', 'k3x9a@guest.airbnb.com');
    expect((screen.getByLabelText(/Reservation Source/i) as HTMLSelectElement).value).toBe('airbnb');
    expect(screen.getByText('That’s an Airbnb email address, so this is an Airbnb stay. Airbnb stays are kept for your records, not messaged.')).toBeVisible();
  });

  it('still queues a review request', async () => {
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    setField('guest@example.com', 'ada@example.com');
    fill(/Check-out date/, '2099-01-10');
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'direct' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add guest' }));

    await waitFor(() => expect(addReviewRequest).toHaveBeenCalledWith('order-1'));
    expect(await screen.findByText('Added Ada Lovelace.')).toBeVisible();
  });

  it('rejects a guest with no way to be contacted', async () => {
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    fireEvent.click(screen.getByRole('button', { name: 'Add guest' }));

    expect(await screen.findByText(/cannot be contacted/i)).toBeInTheDocument();
    expect(addCustomer).not.toHaveBeenCalled();
  });

  it('rejects a phone that is only formatting characters', async () => {
    // The old form counted "+1 555" as 6 characters and let it through; the
    // shared rule counts digits.
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    fill(/Phone/, '+1 555');
    fireEvent.click(screen.getByRole('button', { name: 'Add guest' }));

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
    fireEvent.click(screen.getByRole('button', { name: 'Add guest' }));

    expect(await screen.findByText(/Invalid email address/i)).toBeInTheDocument();
    expect(addCustomer).not.toHaveBeenCalled();
  });

  it('requires both halves of the name', async () => {
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('guest@example.com', 'ada@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Add guest' }));

    expect(await screen.findByText(/both required/i)).toBeInTheDocument();
    expect(addCustomer).not.toHaveBeenCalled();
  });

  it('keeps the chosen source after a successful add', async () => {
    render(<SyncGuests />);

    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    setField('guest@example.com', 'ada@example.com');
    fill(/Check-out date/, '2099-01-10');
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'booking_com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add guest' }));

    await waitFor(() => expect(addReviewRequest).toHaveBeenCalled());
    // An owner entering walk-ins is entering several in a row.
    expect((screen.getByLabelText(/Reservation Source/i) as HTMLSelectElement).value).toBe('booking_com');
    expect((screen.getByPlaceholderText('John') as HTMLInputElement).value).toBe('');
  });
});

describe('the template download', () => {
  it('offers a template button next to the download help', () => {
    render(<SyncGuests />);
    chooseBooking('Booking.com & others');

    expect(screen.getByRole('button', { name: /Download template/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /How to download your list/ })).toBeInTheDocument();
  });

  it('generates a real CSV file client-side with no backend call', () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<SyncGuests />);
    chooseBooking('Booking.com & others');
    fireEvent.click(screen.getByRole('button', { name: /Download template/ }));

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

  it('is left for the host to choose, so a guest is never asked about their stay by mistake today', () => {
    render(<SyncGuests />);
    expect(screen.getByLabelText(/Check-out date/)).toHaveValue('');
  });
  it('is required before the guest is added', async () => {
    render(<SyncGuests />);
    setField('John', 'Ada');
    setField('Smith', 'Lovelace');
    fill(/Email/, 'ada@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Add guest' }));
    expect(await screen.findByText('Choose the check-out date.')).toBeInTheDocument();
    expect(addCustomer).not.toHaveBeenCalled();
  });
});

describe('the phone example', () => {
  it('is written for the property’s country', () => {
    property.timezone = 'Europe/Stockholm';
    render(<SyncGuests />);
    expect(screen.getByLabelText(/Phone/)).toHaveAttribute('placeholder', '+46 70 123 45 67');
  });
  it('asks for the country code when the country is not known', () => {
    render(<SyncGuests />);
    expect(screen.getByLabelText(/Phone/)).toHaveAttribute('placeholder', '+ country code and number');
  });
});

describe('what the form tells the host', () => {
  it('says what a booking needs', () => {
    render(<SyncGuests />);
    expect(screen.getByText('Needs a name, check-out date, and an email or phone.')).toBeVisible();
  });

  it('says in one line what happens to an Airbnb stay, and only for one', () => {
    render(<SyncGuests />);
    expect(screen.queryByText('Airbnb stays are kept for your records, not messaged.')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'airbnb' } });
    expect(screen.getByText('Airbnb stays are kept for your records, not messaged.')).toBeVisible();
    expect(screen.queryByText(/Airbnb asks hosts/)).not.toBeInTheDocument();
  });

  it('says a guest who has already arrived misses the check-in', () => {
    render(<SyncGuests />);
    expect(screen.queryByText(/already arrived/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Check-in date'), { target: { value: '2020-01-01' } });
    expect(screen.getByText('This guest has already arrived, so they won’t get a check-in. They still get the after-checkout messages.')).toBeVisible();
    // An Airbnb guest gets no messages at all, so the note would mislead.
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'airbnb' } });
    expect(screen.queryByText(/already arrived/)).not.toBeInTheDocument();
  });
});

describe('the check-in date', () => {
  const futureCheckout = () => fireEvent.change(screen.getByLabelText(/Check-out date/), { target: { value: '2099-01-10' } });
  const warning = 'Without a check-in date, this guest gets no check-ins.';

  it('comes before the check-out date', () => {
    render(<SyncGuests />);
    const checkin = screen.getByLabelText('Check-in date');
    expect(checkin.compareDocumentPosition(screen.getByLabelText(/Check-out date/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says plainly that a guest still to stay gets no check-ins without it', () => {
    render(<SyncGuests />);
    // Checkout today: the stay is over, so there is no check-in to miss.
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    futureCheckout();
    expect(screen.getByText(warning)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Check-in date'), { target: { value: '2099-01-08' } });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it('says nothing of check-ins for an Airbnb stay, or when check-ins are off', () => {
    render(<SyncGuests />);
    futureCheckout();
    fireEvent.change(screen.getByLabelText(/Reservation Source/i), { target: { value: 'airbnb' } });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it('is simply optional when the property sends no check-ins', () => {
    property.midstayEnabled = false;
    render(<SyncGuests />);
    futureCheckout();
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    expect(screen.getByText('Optional')).toBeVisible();
  });
});

it('draws the form’s fields like the rest of the app, not greyed out', () => {
  render(<SyncGuests />);
  for (const field of [screen.getByPlaceholderText('John'), screen.getByPlaceholderText('guest@example.com'), screen.getByLabelText('Check-in date')]) {
    expect(field).toHaveClass('bg-card', 'text-ink');
  }
});

it('leaves Airbnb out of the download guide, since its stays are never messaged', () => {
  render(<SyncGuests />);
  chooseBooking('Booking.com & others');
  fireEvent.click(screen.getByRole('button', { name: /How to download your list/ }));
  expect(screen.getByRole('button', { name: 'From Booking.com' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Expedia / VRBO Export' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Airbnb/ })).not.toBeInTheDocument();
});

describe('a host who has said where guests book', () => {
  it('asks a host who hasn’t said, so the page can fit', () => {
    render(<SyncGuests />);
    expect(screen.getByRole('link', { name: 'where your guests book' })).toHaveAttribute('href', '/settings?tab=locations');
  });

  it('doesn’t ask again once answered, or ask staff, who can’t open Settings', () => {
    property.bookingSites = ['direct', 'booking_com'];
    const { unmount } = render(<SyncGuests />);
    expect(screen.queryByRole('link', { name: 'where your guests book' })).not.toBeInTheDocument();
    unmount();
    property.bookingSites = null; auth.role = 'staff';
    render(<SyncGuests />);
    expect(screen.queryByRole('link', { name: 'where your guests book' })).not.toBeInTheDocument();
  });

  it('shows a direct-only host the link and the form, with no question first', () => {
    property.bookingSites = ['direct'];
    render(<SyncGuests />);
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Where did the guest book?' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Guest details link' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Add a guest by hand' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Upload your reservations list' })).not.toBeInTheDocument();
  });

  it('shows a Booking.com-only host the upload, named for Booking.com, and only its guide', () => {
    property.bookingSites = ['booking_com'];
    render(<SyncGuests />);
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByText('Upload the reservations list from Booking.com. Add anyone the list leaves out, such as a guest with no email, by hand.')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Guest details link' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /How to download your list/ }));
    expect(screen.getByRole('button', { name: 'From Booking.com' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Expedia / VRBO Export' })).not.toBeInTheDocument();
  });

  it('opens the right guide for a host on other sites only', () => {
    property.bookingSites = ['other'];
    render(<SyncGuests />);
    expect(screen.getByText(/^Upload the reservations list from Expedia, VRBO or another booking site\./)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /How to download your list/ }));
    expect(screen.queryByRole('button', { name: 'From Booking.com' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expedia / VRBO Export' })).toBeVisible();
    // Its section opens first, not the Booking.com one this host doesn't have.
    expect(screen.getByText('Export your reservations from Expedia or VRBO as CSV and upload directly.')).toBeVisible();
  });

  it('offers tabs only for the ways this host’s guests book, whatever was chosen last time', () => {
    localStorage.setItem('reviewsail:add-guests-path', 'booking');
    property.bookingSites = ['direct', 'airbnb'];
    render(<SyncGuests />);
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Guest details link' })).toBeVisible();
  });

  it('tells an Airbnb-only host there’s nothing to add, and where to change that', () => {
    property.bookingSites = ['airbnb'];
    render(<SyncGuests />);
    expect(screen.getByText('ReviewSail doesn’t message Airbnb guests, so there’s nothing to add here. Your guest help poster works for every guest.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Change where your guests book' })).toHaveAttribute('href', '/settings?tab=locations');
    expect(screen.queryByRole('heading', { name: 'Add a guest by hand' })).not.toBeInTheDocument();
  });
});
