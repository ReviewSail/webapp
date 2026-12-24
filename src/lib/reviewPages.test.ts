import { afterEach, describe, expect, it, vi } from 'vitest';
import { bookingPage, googleReviewsPage, openBeside } from './reviewPages';

const NAME = 'Gransäng Loft House';
const popup = (place: string) => `https://www.google.com/search?q=Grans%C3%A4ng%20Loft%20House#lrd=${place},1,,,`;

describe('where a property’s Google reviews are', () => {
  // The same place, in each of the ways Google writes it. Checked in a browser on 2026-12-23.
  it.each([
    ['a Place ID', 'https://search.google.com/local/writereview?placeid=ChIJJ-BGbwoFWkYRU1tNih_tq3c', '0x465a050a6f46e027:0x77abed1f8a4d5b53'],
    ['Google’s own review link', 'https://g.page/r/CVNbTYof7at3EBM/review', '0x0:0x77abed1f8a4d5b53'],
    ['a customer number', 'https://maps.google.com/maps?cid=8623246631251041107', '0x0:0x77abed1f8a4d5b53'],
    ['a long Maps address', 'https://www.google.com/maps/place/x/data=!4m2!3m1!1s0x465a050a6f46e027:0x77abed1f8a4d5b53', '0x465a050a6f46e027:0x77abed1f8a4d5b53'],
  ])('opens them from %s', (_, saved, place) => {
    expect(googleReviewsPage(saved, NAME)).toBe(popup(place));
  });

  it('opens the listing itself when the link doesn’t say which place it is', () => {
    expect(googleReviewsPage('https://maps.app.goo.gl/abc', NAME)).toBe('https://maps.app.goo.gl/abc');
  });

  it.each(['', undefined, 'https://evil.example/?cid=5', 'https://g.page/r/abc/review',
    'https://search.google.com/local/writereview?placeid=ChIJshort'])('looks the property up by name when all it has is %s', saved => {
    expect(googleReviewsPage(saved, NAME)).toBe('https://www.google.com/maps/search/?api=1&query=Grans%C3%A4ng%20Loft%20House');
  });
});

describe('the Booking.com page a host pastes', () => {
  const PAGE = 'https://www.booking.com/hotel/se/gransang-loft-house.html';
  it.each([PAGE, `${PAGE}#tab-reviews`, ' https://www.booking.com/hotel/se/gransang-loft-house.en-gb.html?aid=304142&sid=abc#x ',
    'booking.com/hotel/se/Gransang-Loft-House.sv.html', 'http://m.booking.com/hotel/se/gransang-loft-house.html'])('keeps only the page from %s', pasted => {
    expect(bookingPage(pasted)).toEqual({ url: PAGE });
  });
  it('takes no page at all', () => expect(bookingPage('  ')).toEqual({ url: '' }));
  it.each(['https://www.booking.com/Share-6Wg4bC', 'https://admin.booking.com/hotel/hoteladmin/', 'https://booking.com.evil.example/hotel/se/x.html',
    'https://evil.example/www.booking.com/hotel/se/x.html', 'javascript:alert(1)//booking.com/hotel/se/x.html', 'Gransäng'])('refuses %s and says which address it needs', pasted => {
    expect(bookingPage(pasted)).toMatchObject({ problem: expect.stringMatching(/booking\.com\/hotel\//) });
  });
});

describe('opening reviews beside ReviewSail', () => {
  const wide = (matches: boolean) => { window.matchMedia = vi.fn().mockReturnValue({ matches }) as never; };
  const click = (more = {}) => ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, preventDefault: vi.fn(), ...more });
  afterEach(() => vi.restoreAllMocks());

  it('uses a second window on a computer, which can’t reach back into ReviewSail', () => {
    wide(true);
    const other = { opener: window, location: { replace: vi.fn() } };
    const open = vi.spyOn(window, 'open').mockReturnValue(other as never);
    const event = click();
    openBeside(event, 'https://www.booking.com/x');
    expect(open.mock.calls[0][2]).toMatch(/popup.*width=\d+.*left=\d+/);
    expect(other.opener).toBeNull();
    expect(other.location.replace).toHaveBeenCalledWith('https://www.booking.com/x');
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('leaves the link alone on a phone, with a key held, or when the browser refuses the window', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    wide(false);
    const phone = click(); openBeside(phone, 'https://x.example');
    wide(true);
    const tab = click({ metaKey: true }); openBeside(tab, 'https://x.example');
    expect(open).not.toHaveBeenCalled();
    const refused = click(); openBeside(refused, 'https://x.example');
    for (const event of [phone, tab, refused]) expect(event.preventDefault).not.toHaveBeenCalled();
  });
});
