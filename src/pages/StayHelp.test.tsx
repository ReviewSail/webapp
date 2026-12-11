import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import StayHelp from './StayHelp';
import { encodeShortId } from '../lib/shortLink';
const fixture = vi.hoisted(() => ({ rpc: vi.fn(), data: null as any }));
vi.mock('../integrations/supabase/client', () => ({ supabase: {
  rpc: fixture.rpc,
  storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: 'https://files.example/' + path } }) }) },
} }));
const id = '4e3dbda1-1dff-4980-984b-6a7918fae18b';
beforeEach(() => {
  fixture.data = { location_id: id, location_name: 'Gransäng Loft House', recovery_email: 'host@example.invalid' };
  fixture.rpc.mockReset().mockImplementation((name, args) => name === 'report_stay_issue'
    ? Promise.resolve({ data: { status: 'accepted', submission_id: args.p_submission_id }, error: null })
    : { maybeSingle: () => Promise.resolve({ data: fixture.data, error: null }) });
});
function open(path: string) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}><Routes>
      <Route path="/help/:slug" element={<StayHelp mode="property" />} />
      <Route path="/help/property/:code" element={<StayHelp mode="property" />} />
      <Route path="/help/stay/:code" element={<StayHelp mode="request" />} />
    </Routes></MemoryRouter>
  </QueryClientProvider>);
}
it('resolves a readable address and submits to its returned property ID', async () => {
  open('/help/gransang-loft-house');
  fireEvent.change(await screen.findByLabelText('Your message'), { target: { value: 'Please help with the heater.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send to host' }));
  await waitFor(() => expect(fixture.rpc).toHaveBeenCalledWith('report_stay_issue', expect.objectContaining({ p_mode: 'property', p_target_id: id })));
  expect(fixture.rpc).toHaveBeenCalledWith('get_property_help_context', { p_slug: 'gransang-loft-house' });
  expect(await screen.findByRole('heading', { name: 'Your host has your message' })).toBeVisible();
});
it('adds multiple specific symptoms to editable text and submits the complete message', async () => {
  open('/help/gransang-loft-house');
  const message = await screen.findByLabelText('Your message');
  const category = screen.getByLabelText('Quick start');
  fireEvent.change(category, { target: { value: 'bathroom' } });
  fireEvent.click(screen.getByRole('button', { name: 'Toilet flushes weakly or keeps running' }));
  fireEvent.click(screen.getByRole('button', { name: 'Low water pressure' }));
  fireEvent.change(category, { target: { value: 'wifi_tv' } });
  fireEvent.click(screen.getByRole('button', { name: 'Wi-Fi is slow or keeps dropping' }));
  fireEvent.change(message, { target: { value: `${(message as HTMLTextAreaElement).value}\nThe shower pressure is especially low.` } });
  expect((message as HTMLTextAreaElement).value).toContain('The toilet flushes weakly or keeps running');
  expect((message as HTMLTextAreaElement).value).toContain('The water pressure is low');
  expect((message as HTMLTextAreaElement).value).toContain('The Wi-Fi is slow or keeps disconnecting');
  expect((message as HTMLTextAreaElement).value).toContain('The shower pressure is especially low');
  fireEvent.click(screen.getByRole('button', { name: 'Send to host' }));
  await waitFor(() => expect(fixture.rpc).toHaveBeenCalledWith('report_stay_issue', expect.objectContaining({
    p_message: expect.stringContaining('The shower pressure is especially low.'),
  })));
});
it('keeps an open text path and shows emergency guidance', async () => {
  open('/help/gransang-loft-house');
  await screen.findByLabelText('Your message');
  expect(screen.queryByText(/If anyone is in immediate danger/i)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Quick start'), { target: { value: 'other' } });
  fireEvent.click(screen.getByRole('button', { name: 'I have a different question' }));
  expect(screen.getByLabelText('Your message')).toHaveValue('I need help with: ');
  fireEvent.change(screen.getByLabelText('Quick start'), { target: { value: 'safety' } });
  expect(screen.getByText(/If anyone is in immediate danger/i)).toBeVisible();
});
it('adds a contextual write-in choice to specific categories', async () => {
  open('/help/gransang-loft-house');
  const message = await screen.findByLabelText('Your message');
  fireEvent.change(screen.getByLabelText('Quick start'), { target: { value: 'bathroom' } });
  fireEvent.click(screen.getByRole('button', { name: 'Something else in this category' }));
  expect((message as HTMLTextAreaElement).value).toBe('I need help with a different issue related to the bathroom or water: ');
  fireEvent.change(screen.getByLabelText('Quick start'), { target: { value: 'other' } });
  expect(screen.getByRole('button', { name: 'I have a different question' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Something else in this category' })).not.toBeInTheDocument();
});
it('preserves old property links', async () => {
  open('/help/property/' + encodeShortId(id));
  await screen.findByLabelText('Your message');
  expect(fixture.rpc).toHaveBeenCalledWith('get_guest_feedback_context_v2', { p_mode: 'property', p_target_id: id });
});
it('preserves stay-specific links', async () => {
  open('/help/stay/' + encodeShortId(id));
  await screen.findByLabelText('Your message');
  expect(fixture.rpc).toHaveBeenCalledWith('get_guest_feedback_context_v2', { p_mode: 'request', p_target_id: id });
  expect(screen.queryByLabelText('Email where your host can reach you')).not.toBeInTheDocument();
});
it('does not write a guest report in preview mode', async () => {
  open('/help/gransang-loft-house?preview=1');
  fireEvent.change(await screen.findByLabelText('Your message'), { target: { value: 'Simulated help request' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send to host' }));
  expect(await screen.findByRole('heading', { name: 'Preview complete' })).toBeVisible();
  expect(fixture.rpc).not.toHaveBeenCalledWith('report_stay_issue', expect.anything());
});
it('handles a missing address without rendering a form', async () => {
  fixture.data = null;
  open('/help/missing-house');
  expect(await screen.findByRole('status')).toHaveTextContent('Loading property');
  await screen.findByText('This help link is unavailable.');
  expect(screen.queryByRole('button', { name: 'Send to host' })).not.toBeInTheDocument();
});

it.each([
  ['/help/gransang-loft-house', 'get_property_help_photo', { p_slug: 'gransang-loft-house' }],
  ['/help/stay/' + encodeShortId(id), 'get_guest_property_photo', { p_mode: 'request', p_target_id: id }],
])('shows the property photo at %s', async (path, lookup, args) => {
  fixture.data = { ...fixture.data, photo_path: 'abc/house.jpg' };
  open(path);
  expect(await screen.findByRole('img', { name: 'Photo of Gransäng Loft House' })).toHaveAttribute('src', 'https://files.example/abc/house.jpg');
  expect(fixture.rpc).toHaveBeenCalledWith(lookup, args);
});

it('has its own amenities category for things like a sauna or pool', async () => {
  open('/help/gransang-loft-house');
  const message = await screen.findByLabelText('Your message');
  expect(screen.getByRole('option', { name: 'Sauna, pool, gym & amenities' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Quick start'), { target: { value: 'amenities' } });
  for (const choice of ['Sauna isn’t heating', 'Hot tub isn’t warm or bubbling', 'Pool is closed, cold, or unclean', 'Gym equipment isn’t working']) {
    expect(screen.getByRole('button', { name: choice })).toBeVisible();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Sauna isn’t heating' }));
  expect(message).toHaveValue('The sauna isn’t heating up. Could you help me check it?');
  fireEvent.click(screen.getByRole('button', { name: 'Something else in this category' }));
  expect((message as HTMLTextAreaElement).value).toContain('related to the sauna, pool, gym, or other amenities: ');
});

const ELSE = 'Something else in this category';
const openCategories = async () => {
  open('/help/gransang-loft-house');
  await screen.findByLabelText('Your message');
  const select = screen.getByLabelText('Quick start') as HTMLSelectElement;
  const show = (value: string) => {
    fireEvent.change(select, { target: { value } });
    const name = select.selectedOptions[0].text;
    return within(screen.getByRole('group', { name: `${name} issue choices` })).getAllByRole('button');
  };
  return { select, show, values: Array.from(select.options).slice(1).map(option => option.value) };
};

it('lists clear categories, urgent problems first', async () => {
  const { select } = await openCategories();
  expect(Array.from(select.options, option => option.text)).toEqual([
    'Choose a category…', 'Urgent or safety problem', 'Getting in', 'Check-in, checkout & booking',
    'Wi-Fi, TV & devices', 'Bathroom & water', 'Heating & cooling', 'Kitchen & laundry', 'Cleaning & supplies',
    'Bedroom & furniture', 'Sauna, pool, gym & amenities', 'Power & lights', 'Noise, parking & outdoors', 'Something else',
  ]);
});

it('gives every category its own short choices, each adding a complete sentence', async () => {
  const { show, values } = await openCategories();
  const message = screen.getByLabelText('Your message') as HTMLTextAreaElement;
  const labels: string[] = [];
  for (const value of values) {
    const buttons = show(value);
    if (value !== 'other') expect(buttons.at(-1)).toHaveTextContent(ELSE);
    for (const button of buttons) {
      fireEvent.change(message, { target: { value: '' } });
      fireEvent.click(button);
      expect(message.value).toMatch(/(\.|\?|: )$/);
      if (button.textContent !== ELSE) labels.push(button.textContent!);
    }
  }
  expect(labels.filter((label, i) => labels.indexOf(label) !== i)).toEqual([]);
  // Longer than this wraps onto a second line on an ordinary phone.
  expect(labels.filter(label => label.length > 38)).toEqual([]);
});

it('puts alarms under urgent problems, with the emergency advice above the choices', async () => {
  const { show } = await openCategories();
  const buttons = show('safety');
  expect(buttons.map(button => button.textContent)).toContain('Smoke or carbon monoxide alarm');
  const advice = screen.getByText(/If anyone is in immediate danger/i);
  expect(advice.compareDocumentPosition(buttons[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('covers questions about arriving, leaving and the booking', async () => {
  const { show } = await openCategories();
  expect(show('stay').map(button => button.textContent)).toEqual(expect.arrayContaining([
    'Can I check in early?', 'Can I check out late?', 'Can I stay longer?', 'I left something behind',
  ]));
});

it('asks a guest at the property for no contact details, and sends Airbnb guests to the Airbnb app', async () => {
  // Airbnb bars hosts from asking its guests for an email or phone, and a
  // printed code can't tell an Airbnb guest from anyone else.
  open('/help/gransang-loft-house');
  fireEvent.change(await screen.findByLabelText('Your message'), { target: { value: 'The heater is off.' } });
  expect(screen.queryByLabelText(/email/i)).not.toBeInTheDocument();
  expect(screen.getByRole('note')).toHaveTextContent('Booked on Airbnb? Message your host in the Airbnb app.');
  expect(screen.getByText('No contact details needed.')).toBeVisible();
  expect(screen.getByText('Not booked on Airbnb? Contact your host directly:')).toBeVisible();
  expect(screen.queryByText('Need direct help?')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Send to host' }));
  await waitFor(() => expect(fixture.rpc).toHaveBeenCalledWith('report_stay_issue', expect.objectContaining({ p_mode: 'property', p_email: null })));
});
it.each([
  ['/help/gransang-loft-house', 'get_property_help_takes_airbnb', { p_slug: 'gransang-loft-house' }],
  ['/help/property/' + encodeShortId(id), 'get_guest_property_takes_airbnb', { p_mode: 'property', p_target_id: id }],
])('doesn’t mention Airbnb at a property whose host doesn’t take Airbnb guests (%s)', async (path, lookup, args) => {
  const answer = fixture.rpc.getMockImplementation()!;
  fixture.rpc.mockImplementation((name, rpcArgs) => name === lookup
    ? { maybeSingle: () => Promise.resolve({ data: { takes_airbnb: false }, error: null }) }
    : answer(name, rpcArgs));
  open(path);
  await screen.findByLabelText('Your message');
  expect(fixture.rpc).toHaveBeenCalledWith(lookup, args);
  expect(screen.getByText('Contact your host directly:')).toBeVisible();
  expect(screen.queryByText(/Airbnb/)).not.toBeInTheDocument();
});
it('keeps the Airbnb note if the property’s answer can’t be read', async () => {
  const answer = fixture.rpc.getMockImplementation()!;
  fixture.rpc.mockImplementation((name, rpcArgs) => name === 'get_property_help_takes_airbnb'
    ? { maybeSingle: () => Promise.resolve({ data: null, error: { message: 'unavailable' } }) }
    : answer(name, rpcArgs));
  open('/help/gransang-loft-house');
  await screen.findByLabelText('Your message');
  expect(screen.getByRole('note')).toHaveTextContent('Booked on Airbnb? Message your host in the Airbnb app.');
  expect(screen.getByText('Not booked on Airbnb? Contact your host directly:')).toBeVisible();
});
it('doesn’t ask about Airbnb for a stay link, sent only to non-Airbnb guests', async () => {
  open('/help/stay/' + encodeShortId(id));
  await screen.findByLabelText('Your message');
  expect(fixture.rpc).not.toHaveBeenCalledWith('get_guest_property_takes_airbnb', expect.anything());
});
it('keeps a stay link, sent only to non-Airbnb guests, as it was', async () => {
  open('/help/stay/' + encodeShortId(id));
  await screen.findByLabelText('Your message');
  expect(screen.queryByText(/Booked on Airbnb/)).not.toBeInTheDocument();
  expect(screen.getByText('Need direct help?')).toBeVisible();
});

const send = async (text = 'The heater is off.') => {
  fireEvent.change(await screen.findByLabelText('Your message'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send to host' }));
  await screen.findByRole('heading', { name: 'Your host has your message' });
};
it('tells a guest at the property that the host can’t reply on the page, and where to get an answer', async () => {
  open('/help/gransang-loft-house');
  await send();
  expect(screen.getByText('They can see it now, but they can’t reply on this page. If you need an answer, contact them directly below.')).toBeVisible();
  expect(screen.getByText('Not booked on Airbnb? Contact your host directly:')).toBeVisible();
  expect(screen.getByRole('note')).toHaveTextContent('Booked on Airbnb? Message your host in the Airbnb app.');
});
it('points a guest to how they booked when the host left no direct contact', async () => {
  fixture.data = { ...fixture.data, recovery_email: null };
  open('/help/gransang-loft-house');
  await send();
  expect(screen.getByText('They can see it now, but they can’t reply on this page. If you need an answer, contact them the way you booked.')).toBeVisible();
});
it('tells a guest with a stay link that the host can reach them', async () => {
  open('/help/stay/' + encodeShortId(id));
  await send();
  expect(screen.getByText('They can see it now, and can reach you with the contact details from your booking.')).toBeVisible();
});
it('has urgent quick starts ask for help, not for a call the host can’t make', async () => {
  open('/help/gransang-loft-house');
  const message = await screen.findByLabelText('Your message');
  fireEvent.change(screen.getByLabelText('Quick start'), { target: { value: 'safety' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gas smell or fumes' }));
  expect(message).toHaveValue('I smell gas or fumes at the property. I need help urgently.');
  fireEvent.click(screen.getByRole('button', { name: 'Privacy worry' }));
  expect((message as HTMLTextAreaElement).value).not.toMatch(/contact me/);
});
