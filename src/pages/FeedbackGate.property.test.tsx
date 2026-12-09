import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import FeedbackGate from './FeedbackGate';
import Feedback from './Feedback';
import { QueryWrapper } from '../test/queryWrapper';
import { encodeShortId } from '../lib/shortLink';

const LOCATION_ID = 'a1b2c3d4-e5f6-4789-a0b1-c2d3e4f5a6b7';
const REQUEST_ID = 'b1b2c3d4-e5f6-4789-a0b1-c2d3e4f5a6b7';
const CODE = encodeShortId(LOCATION_ID)!;
const rpc = vi.fn();
vi.mock('../integrations/supabase/client', () => ({ supabase: {
  rpc: (...args: unknown[]) => rpc(...args),
  storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: 'https://files.example/' + path } }) }) },
} }));
const settled = (value: unknown) => Object.assign(Promise.resolve(value), { maybeSingle: () => Promise.resolve(value) });
const metadata = { location_id: LOCATION_ID, location_name: 'Sea View House',
  google_place_url: 'https://g.page/sea-view/review', recovery_email: 'owner@example.invalid' };
const renderGate = (path = '/p/' + CODE) => render(
  <QueryWrapper><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/p/:code" element={<FeedbackGate mode="property" />} />
    <Route path="/r/:code" element={<FeedbackGate />} />
    <Route path="/feedback-gate" element={<FeedbackGate />} />
    <Route path="/feedback" element={<Feedback />} />
  </Routes></MemoryRouter></QueryWrapper>,
);
const saves = () => rpc.mock.calls.filter(call => call[0] === 'submit_guest_feedback_v2');
const choose = (star = 2) => fireEvent.click(screen.getByRole('button', { name: 'Rate ' + star + ' star' + (star === 1 ? '' : 's') }));
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Send to my host' }));
const reply = (status: string) => (_name: string, args: { p_submission_id: string }) =>
  settled({ data: { status, submission_id: args.p_submission_id }, error: null });

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  rpc.mockImplementation((name: string, args: { p_submission_id: string }) =>
    name === 'get_guest_feedback_context_v2'
      ? settled({ data: metadata, error: null })
      : reply('accepted')(name, args));
});

describe('public feedback journeys', () => {
  it('loads property context without reading or mutating a request', async () => {
    renderGate(); await screen.findByText('Sea View House');
    expect(rpc).toHaveBeenCalledWith('get_guest_feedback_context_v2', { p_mode: 'property', p_target_id: LOCATION_ID });
    expect(rpc).toHaveBeenCalledWith('get_guest_property_photo', { p_mode: 'property', p_target_id: LOCATION_ID });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each(['/feedback-gate?request_id=' + REQUEST_ID, '/feedback?request_id=' + REQUEST_ID, '/r/' + encodeShortId(REQUEST_ID)])(
    'uses the same durable request flow at %s', async path => {
      renderGate(path); await screen.findByText('Sea View House'); choose(4); submit();
      await screen.findByText('Sent to your host');
      expect(saves()[0][1]).toMatchObject({ p_mode: 'request', p_target_id: REQUEST_ID, p_star_rating: 4 });
    });

  // Google forbids asking only happy guests, so every rating gets the same page.
  it.each([1, 2, 3, 4, 5])('offers the same public review link before and after sending, after %i stars', async star => {
    renderGate(); await screen.findByText('Sea View House');
    const link = screen.getByRole('link', { name: 'Review us on Google Maps' });
    expect(link).toHaveAttribute('href', metadata.google_place_url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    choose(star);
    expect(saves()).toHaveLength(0); // Rating selection neither saves nor redirects.
    expect(screen.getByRole('link', { name: 'Review us on Google Maps' })).toBe(link);
    submit(); await screen.findByText('Sent to your host');
    expect(screen.getByRole('link', { name: 'Review us on Google Maps' })).toHaveAttribute('href', metadata.google_place_url);
    expect(screen.getByText('It’s in your host’s private inbox.')).toBeVisible();
    // The QR page has no guest behind it, so nothing is recorded.
    fireEvent.click(screen.getByRole('link', { name: 'Review us on Google Maps' }));
    expect(rpc).not.toHaveBeenCalledWith('record_google_tap', expect.anything());
    expect(saves()[0][1]).toMatchObject({ p_star_rating: star, p_feedback_text: null });
  });

  it('puts the Google Maps review first, ahead of private feedback', async () => {
    renderGate(); await screen.findByText('Sea View House');
    const link = screen.getByRole('link', { name: 'Review us on Google Maps' });
    const privately = screen.getByRole('button', { name: 'Send to my host' });
    expect(link.compareDocumentPosition(privately) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One filled button on the page: the public review. Private feedback is the quieter choice.
    expect(link.className).toContain('google-cta');
    expect(privately.className).not.toContain('cta');
  });

  it('makes private feedback the main button when the property has no Google link', async () => {
    rpc.mockReturnValueOnce(settled({ data: { ...metadata, google_place_url: null }, error: null }));
    renderGate(); await screen.findByText('Sea View House');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send to my host' }).className).toContain('guest-cta');
  });

  it('never shows saved before the server acknowledgement and ignores double-submit', async () => {
    renderGate(); await screen.findByText('Sea View House');
    let resolve!: (value: unknown) => void;
    rpc.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    choose(5);
    const button = screen.getByRole('button', { name: 'Send to my host' });
    fireEvent.click(button); fireEvent.click(button);
    expect(saves()).toHaveLength(1);
    expect(screen.queryByText('Sent to your host')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    const id = saves()[0][1].p_submission_id;
    resolve({ data: { status: 'accepted', submission_id: id }, error: null });
    await screen.findByText('Sent to your host');
  });

  it('preserves text after a lost acknowledgement and retries the identical key and payload', async () => {
    renderGate(); await screen.findByText('Sea View House'); choose();
    fireEvent.change(screen.getByLabelText('Your message (optional)'), { target: { value: 'The heater was broken.' } });
    fireEvent.change(screen.getByLabelText('Email (optional)'), { target: { value: 'guest@example.invalid' } });
    rpc.mockRejectedValueOnce(new Error('Network interrupted')); submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('could not confirm');
    const field = screen.getByLabelText('Your message (optional)');
    expect(field).toHaveValue('The heater was broken.');
    expect(field).toHaveAttribute('readonly');
    expect(screen.queryByText('Sent to your host')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review us on Google Maps' })).toBeInTheDocument();
    rpc.mockImplementationOnce(reply('duplicate'));
    fireEvent.click(screen.getByRole('button', { name: 'Retry same submission' }));
    await screen.findByText('Sent to your host');
    expect(saves()[1][1]).toEqual(saves()[0][1]);
  });

  it.each(['invalid', 'unavailable', 'rate_limited', 'conflict'])('keeps the form visible for explicit %s responses', async status => {
    renderGate(); await screen.findByText('Sea View House'); choose();
    fireEvent.change(screen.getByLabelText('Your message (optional)'), { target: { value: 'Keep this draft' } });
    rpc.mockImplementationOnce(reply(status)); submit();
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Your message (optional)')).toHaveValue('Keep this draft');
    expect(screen.queryByText('Sent to your host')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review us on Google Maps' })).toBeInTheDocument();
  });

  it.each([null, {}, { status: 'accepted', submission_id: 'wrong' }])('does not claim saved on malformed acknowledgement %j', async data => {
    renderGate(); await screen.findByText('Sea View House'); choose();
    rpc.mockResolvedValueOnce({ data, error: null }); submit();
    expect(await screen.findByRole('button', { name: 'Retry same submission' })).toBeEnabled();
    expect(screen.queryByText('Sent to your host')).not.toBeInTheDocument();
  });

  it('saves a distinct follow-up with a new key and no star rating, including without a recovery email', async () => {
    rpc.mockReturnValueOnce(settled({ data: { ...metadata, recovery_email: null }, error: null }));
    renderGate(); await screen.findByText('Sea View House'); choose(4); submit();
    await screen.findByText('Sent to your host');
    fireEvent.change(screen.getByLabelText('Follow-up message'), { target: { value: 'One more detail' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send follow-up' }));
    await screen.findByText(/Follow-up saved for the property/);
    expect(saves()).toHaveLength(2);
    expect(saves()[1][1]).toMatchObject({ p_star_rating: null, p_feedback_text: 'One more detail' });
    expect(saves()[1][1].p_submission_id).not.toBe(saves()[0][1].p_submission_id);
    expect(screen.queryByText(/delivered to the hotel/)).not.toBeInTheDocument();
  });

  it('a follow-up failure preserves both earlier success and the follow-up draft', async () => {
    renderGate(); await screen.findByText('Sea View House'); choose(4); submit();
    await screen.findByText('Sent to your host');
    fireEvent.change(screen.getByLabelText('Follow-up message'), { target: { value: 'Keep follow-up text' } });
    rpc.mockRejectedValueOnce(new Error('Offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Send follow-up' }));
    await screen.findByRole('alert');
    expect(screen.getByText('Sent to your host')).toBeInTheDocument();
    expect(screen.getByLabelText('Follow-up message')).toHaveValue('Keep follow-up text');
    expect(screen.queryByText(/Follow-up saved for the property/)).not.toBeInTheDocument();
  });

  it('handles missing and malformed links without a database call', async () => {
    renderGate('/p/not-valid');
    expect(await screen.findByText('This link is not valid.')).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });
  it('does not offer a form for an expired/unavailable request', async () => {
    rpc.mockReturnValueOnce(settled({ data: null, error: null }));
    renderGate('/feedback?request_id=' + REQUEST_ID);
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable or expired');
    expect(screen.queryByRole('button', { name: 'Send to my host' })).not.toBeInTheDocument();
  });
  it('allows retrying a failed metadata read', async () => {
    rpc.mockReturnValueOnce(settled({ data: null, error: { message: 'Offline' } }));
    renderGate();
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load');
    fireEvent.click(screen.getByRole('button', { name: 'Try loading again' }));
    await screen.findByText('Sea View House');
  });
  it('does not render unsafe URLs as public links', async () => {
    rpc.mockReturnValueOnce(settled({ data: { ...metadata, google_place_url: 'javascript:alert(1)' }, error: null }));
    renderGate(); await screen.findByText('Sea View House');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
  it('demo mode makes no database writes and labels simulation honestly', async () => {
    renderGate('/feedback-gate?request_id=demo'); await screen.findByText('The Grand Hotel'); choose(); submit();
    await screen.findByText('Preview complete');
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('the picture at the top', () => {
  const withPhoto = (photo: unknown) => rpc.mockImplementation((name: string, args: { p_submission_id: string }) =>
    name === 'get_guest_feedback_context_v2' ? settled({ data: metadata, error: null })
      : name === 'get_guest_property_photo' ? settled(photo)
        : reply('accepted')(name, args));

  it('shows the property’s own photo', async () => {
    withPhoto({ data: { photo_path: 'abc/house.jpg' }, error: null });
    renderGate(); await screen.findByText('Sea View House');
    expect(screen.getByRole('img', { name: 'Photo of Sea View House' })).toHaveAttribute('src', 'https://files.example/abc/house.jpg');
    expect(screen.queryByTestId('stay-scene')).not.toBeInTheDocument();
  });

  it.each([
    ['there is no photo', { data: { photo_path: null }, error: null }],
    ['the photo cannot be looked up', { data: null, error: new Error('missing') }],
  ])('draws a scene instead when %s', async (_, photo) => {
    withPhoto(photo);
    renderGate(); await screen.findByText('Sea View House');
    expect(screen.getByTestId('stay-scene')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review us on Google Maps' })).toBeVisible();
  });

  it('falls back to the scene when the photo file does not load', async () => {
    withPhoto({ data: { photo_path: 'abc/gone.jpg' }, error: null });
    renderGate(); await screen.findByText('Sea View House');
    fireEvent.error(screen.getByRole('img', { name: 'Photo of Sea View House' }));
    expect(screen.getByTestId('stay-scene')).toBeInTheDocument();
  });
});

it('says plainly who sees the private note', async () => {
  renderGate(); await screen.findByText('Sea View House');
  expect(screen.getByRole('heading', { name: 'A private note to your host' })).toBeVisible();
  expect(screen.getByText('Rate your stay, then tap what fits. Only your host sees it.')).toBeVisible();
});

describe('leaving for Google Maps and coming back', () => {
  const field = (label: string) => screen.getByLabelText(label);
  const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
  const open = async (path?: string) => {
    const view = renderGate(path); await screen.findByText('Sea View House'); return view;
  };

  it('keeps the rating and everything typed, even if the phone reloads the page', async () => {
    const view = await open();
    choose(4);
    type('Your message (optional)', 'Lovely garden');
    type('Your name (optional)', 'Sam');
    type('Email (optional)', 'sam@example.invalid');
    view.unmount();
    await open();
    expect(field('Your message (optional)')).toHaveValue('Lovely garden');
    expect(field('Your name (optional)')).toHaveValue('Sam');
    expect(field('Email (optional)')).toHaveValue('sam@example.invalid');
    expect(screen.getByRole('button', { name: 'Rate 4 stars' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('forgets the note once it has been sent', async () => {
    const view = await open();
    choose(5); type('Your message (optional)', 'Thank you'); submit();
    await screen.findByText('Sent to your host');
    view.unmount();
    await open();
    expect(field('Your message (optional)')).toHaveValue('');
  });

  it('does not carry a note over to a different link', async () => {
    const view = await open();
    type('Your message (optional)', 'For this property only');
    view.unmount();
    await open('/feedback-gate?request_id=' + REQUEST_ID);
    expect(field('Your message (optional)')).toHaveValue('');
  });
});

describe('after a low rating', () => {
  const APOLOGY = 'Sorry about your stay';
  const ASK = 'Want your host to reply?';
  const field = (label: string) => screen.getByLabelText(label);
  const rateAndSend = async (star: number, email = '') => {
    renderGate(); await screen.findByText('Sea View House');
    choose(star);
    if (email) fireEvent.change(field('Email (optional)'), { target: { value: email } });
    submit(); await screen.findByText('Sent to your host');
  };

  it.each([1, 2, 3])('apologises and offers contact after %i stars, ahead of the same Google invitation', async star => {
    await rateAndSend(star);
    expect(screen.getByRole('heading', { name: APOLOGY })).toBeVisible();
    expect(screen.getByRole('heading', { name: ASK })).toBeVisible();
    const ask = screen.getByRole('button', { name: 'Ask my host to contact me' });
    expect(ask.className).toContain('guest-cta');
    const google = screen.getByRole('link', { name: 'Review us on Google Maps' });
    expect(ask.compareDocumentPosition(google) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([4, 5])('keeps the ordinary follow-up after %i stars', async star => {
    await rateAndSend(star);
    expect(screen.queryByRole('heading', { name: APOLOGY })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: ASK })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Anything else to add?' })).toBeVisible();
  });

  it('needs only an email to ask the host to get in touch', async () => {
    await rateAndSend(2);
    const ask = screen.getByRole('button', { name: 'Ask my host to contact me' });
    expect(ask).toBeDisabled();
    fireEvent.change(field('Your email'), { target: { value: 'sam@example.invalid' } });
    fireEvent.click(ask);
    await screen.findByText('Your request is with your host. A reply is not guaranteed.');
    expect(saves()[1][1]).toMatchObject({
      p_star_rating: null, p_feedback_text: 'Please contact me about my stay.', p_guest_email: 'sam@example.invalid',
    });
    expect(saves()[1][1].p_submission_id).not.toBe(saves()[0][1].p_submission_id);
  });

  it('sends the guest’s own words when they add some', async () => {
    await rateAndSend(1, 'sam@example.invalid');
    // The address already given does not have to be typed twice.
    expect(field('Your email')).toHaveValue('sam@example.invalid');
    fireEvent.change(field('Anything to add? (optional)'), { target: { value: 'The shower was cold.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask my host to contact me' }));
    await screen.findByText('Your request is with your host. A reply is not guaranteed.');
    expect(saves()[1][1]).toMatchObject({ p_feedback_text: 'The shower was cold.' });
  });
});

describe('one-tap choices', () => {
  const inGroup = (legend: string) => within(screen.getByRole('group', { name: legend }));
  const well = (name: string) => inGroup('What went well?').getByRole('button', { name });
  const better = (name: string) => inGroup('What could be better?').getByRole('button', { name });
  const legends = () => screen.getAllByRole('group').map(group => group.querySelector('legend')?.textContent)
    .filter(text => text === 'What went well?' || text === 'What could be better?');
  const open = async () => { const view = renderGate(); await screen.findByText('Sea View House'); return view; };
  const sentText = () => saves()[0][1].p_feedback_text;

  it('appear once a rating is picked', async () => {
    await open();
    expect(screen.queryByRole('group', { name: 'What went well?' })).not.toBeInTheDocument();
    choose(4);
    expect(well('Very clean')).toHaveAttribute('aria-pressed', 'false');
    expect(legends()).toEqual(['What went well?', 'What could be better?']);
  });

  // An even count in each set means the two columns never leave a gap.
  it('fill both columns, each choice with a picture', async () => {
    await open(); choose(4);
    for (const [legend, count] of [['What went well?', 8], ['What could be better?', 10]] as const) {
      const tiles = inGroup(legend).getAllByRole('button');
      expect(tiles).toHaveLength(count);
      for (const tile of tiles) expect(tile.querySelector('svg')).not.toBeNull();
    }
    expect(well('Great value')).toBeVisible();
    expect(better('Parking')).toBeVisible();
  });

  it('lead with what could be better after a low rating', async () => {
    await open(); choose(2);
    expect(legends()).toEqual(['What could be better?', 'What went well?']);
  });

  it('reach the host as the first lines of the note', async () => {
    await open(); choose(4);
    fireEvent.click(well('Very clean')); fireEvent.click(well('Great location')); fireEvent.click(better('Bed'));
    fireEvent.change(screen.getByLabelText('Your message (optional)'), { target: { value: 'Lovely garden' } });
    submit(); await screen.findByText('Sent to your host');
    expect(sentText()).toBe('Went well: Very clean, Great location.\nCould be better: Bed.\n\nLovely garden');
  });

  it('are enough on their own, and a second tap takes one back', async () => {
    await open(); choose(5);
    fireEvent.click(well('Very clean')); fireEvent.click(well('Comfy bed'));
    expect(well('Comfy bed')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(well('Comfy bed'));
    submit(); await screen.findByText('Sent to your host');
    expect(sentText()).toBe('Went well: Very clean.');
  });

  it('keeps both when two are tapped almost at once', async () => {
    await open(); choose(2);
    const bed = better('Bed'), noise = better('Noise');
    act(() => { bed.click(); noise.click(); });
    expect(better('Bed')).toHaveAttribute('aria-pressed', 'true');
    expect(better('Noise')).toHaveAttribute('aria-pressed', 'true');
  });

  it('leave room for themselves within the length limit', async () => {
    await open();
    expect(Number(screen.getByLabelText('Your message (optional)').getAttribute('maxlength'))).toBeLessThanOrEqual(3700);
  });

  it('are still selected after the phone reloads the page', async () => {
    const view = await open(); choose(2); fireEvent.click(better('Wi-Fi'));
    view.unmount();
    await open();
    expect(better('Wi-Fi')).toHaveAttribute('aria-pressed', 'true');
  });

  it('cannot change while an unconfirmed note is waiting to be retried', async () => {
    await open(); choose(4); fireEvent.click(well('Very clean'));
    rpc.mockRejectedValueOnce(new Error('Offline'));
    submit(); await screen.findByRole('alert');
    expect(well('Very clean')).toBeDisabled();
  });
});

it('says only where the Google button goes', async () => {
  renderGate(); await screen.findByText('Sea View House');
  expect(screen.getByText('Opens Google Maps')).toBeVisible();
});

// A guest's own stay link: the note first, then the same Google invitation for
// every rating. Google bans asking only happy guests.
describe('the page behind a guest’s own stay link', () => {
  const paths = ['/feedback-gate?request_id=' + REQUEST_ID, '/feedback?request_id=' + REQUEST_ID, '/r/' + encodeShortId(REQUEST_ID)];
  const open = async (path = paths[0]) => { renderGate(path); await screen.findByText('Sea View House'); };
  const taps = () => rpc.mock.calls.filter(call => call[0] === 'record_google_tap');

  it.each(paths)('mentions no Google before the note is sent, at %s', async path => {
    await open(path);
    // The only link is the quiet way to stop messages: no Google before the note.
    expect(screen.getAllByRole('link').map(link => link.textContent)).toEqual(['Stop messages']);
    expect(screen.queryByText(/Google/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send to my host' }).className).toContain('guest-cta');
  });

  it.each([1, 2, 3, 4, 5])('offers the same Google invitation once the note is sent, after %i stars', async star => {
    await open(); choose(star); submit();
    await screen.findByText('Sent to your host');
    const link = screen.getByRole('link', { name: 'Review us on Google Maps' });
    expect(link).toHaveAttribute('href', metadata.google_place_url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('heading', { name: 'Help the next guest' })).toBeVisible();
  });

  it('puts Google straight after the thank-you for a happy guest', async () => {
    await open(); choose(5); submit();
    const thanks = await screen.findByText('Sent to your host');
    const google = screen.getByRole('link', { name: 'Review us on Google Maps' });
    const more = screen.getByRole('button', { name: 'Send follow-up' });
    expect(thanks.compareDocumentPosition(google) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(google.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One filled button: Google. Adding more is the quieter choice.
    expect(more.className).not.toContain('cta');
  });

  it('records a tap on the Google button, so no reminder follows', async () => {
    await open(); choose(4); submit();
    await screen.findByText('Sent to your host');
    fireEvent.click(screen.getByRole('link', { name: 'Review us on Google Maps' }));
    expect(taps()).toEqual([['record_google_tap', { p_request_id: REQUEST_ID }]]);
  });

  it('offers no Google when the property has no link', async () => {
    rpc.mockReturnValueOnce(settled({ data: { ...metadata, google_place_url: null }, error: null }));
    await open(); choose(5); submit();
    await screen.findByText('Sent to your host');
    expect(screen.queryByText(/Google/)).not.toBeInTheDocument();
  });
});
