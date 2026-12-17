/**
 * Cases both twins of the content rules must agree on: contentRules.ts in
 * process-reviews, and has_contact_details / has_review_link in the database.
 */
import { CHECKIN_WORDING, standardText } from '../../supabase/functions/process-reviews/textRules';
import { EMAIL_WORDING } from '../../supabase/functions/process-reviews/inviteEmail';

export const CONTACT_DETAILS = [
  'Pay at evil.example/pay',
  'https://evil.example',
  'www.evil.se',
  'EVIL.COM',
  'See evil.com.',
  'http://localhost',
  'Open 192.168.10.1',
  // Dots and letters that phones read as ordinary ones.
  'evil。com', 'ｅｖｉｌ．ｃｏｍ', 'evil․com',
  // A hidden character between the letters.
  'evil\u200b.com', 'evil.\u2060com', 'ev\u00adil.com',
  'пример.рф',
  // A detail ReviewSail fills in, used to hide the join.
  'evil{lastName}.com', '{locationName}.com', 'evil.{locationName}',
  'Write to host@evil.com', 'host@evil',
  '+46 70 123 45 67', '070-123 45 67', '(555) 123-4567', '06.12.34.56.78', '0701234567', '070/1234567',
  '070{lastName}1234567', '０７０１２３４５６７',
  'Two lines\nevil.com\nhere',
];

export const ORDINARY_WORDS = [
  '',
  EMAIL_WORDING, CHECKIN_WORDING,
  ...(['initial', 'reminder', 'google', 'checkin'] as const).flatMap(kind => [standardText(kind, 'en'), standardText(kind, 'sv')]),
  // What the sign-up trigger stores for every new account.
  "Hi {firstName}, thanks for staying at {locationName}! If you have a moment, we'd love to hear how it went: {reviewLink}",
  'Hi {firstName}, thanks for staying at {locationName}! How did we do? {reviewLink} Reply STOP to opt out',
  'Hi {firstName}, still keen to hear how your stay at {locationName} went: {reviewLink} Reply STOP to opt out',
  'Main Location', 'Gransäng Loft House', 'St. Anna Hotel & Spa', 'Apartment 12B, Storgatan 12, 111 22 Stockholm',
  'Check out by 11:00, breakfast 07:30-10:30.',
  'Frukost kl. 07.30-10.30', 'Frukost 07.30 – 10.30.',
  'Your door code is 482913#.',
  'We open again on 2027-01-15.', 'We open again on 15.1.2027.', 'We open again on 15/01/2027.',
  'Ta gärna något, t.ex. kaffe.', 'The host, e.g. Anna, is nearby.', 'See you at 4 p.m. or later...Welcome!',
  'Follow us @gransang', 'Thanks! 👋 Hope to see you again ❤️', 'Välkommen åter! Vi ses.',
];

export const GOOGLE_LINKS = [
  'https://search.google.com/local/writereview?placeid=ChIJJ-BGbwoFWkYRU1tNih_tq3c',
  'https://g.page/r/CabcDEF_123/review',
  'https://maps.app.goo.gl/abcDEF123',
  'https://goo.gl/maps/abcDEF123',
  'https://g.co/kgs/abc123',
  'https://www.google.com/maps',
  'https://www.google.com/maps/place/Sea+Inn/@59.1,18.1,17z/data=!3m1!4b1',
  'https://www.google.se/maps/place/Sea+Inn',
  'https://www.google.co.uk/maps/place/Sea+Inn',
  'https://maps.google.com/?cid=1234567890',
  'https://maps.google.com.au/maps?cid=1234567890',
  'https://www.google.com/search?q=Sea+Inn#lrd=0x1:0x2,3',
  '  https://g.page/r/CabcDEF_123/review  ',
];

export const OTHER_LINKS = [
  // Unusual spaces, and a character that shows nothing.
  'https://g.page/r/abc\u00a0x/review', 'https://search.google.com/local/writereview?placeid=abc\u2003d', 'https://www.google.com/maps/place/x\u200b',
  '', 'maps.google.com', 'javascript:alert(1)', 'http://g.page/r/CabcDEF_123/review',
  'https://evil.example/login',
  'https://evilgoogle.com/maps', 'https://google.com.evil.example/maps', 'https://maps.google.com.evil.example/',
  'https://evil.example/?google.com/maps', 'https://evil.example/maps.app.goo.gl/x',
  'https://google.com@evil.example/maps', 'https://user:pass@www.google.com/maps',
  'https://www.google.com:8443/maps', 'https://google.com\\.evil.example/maps',
  // Google addresses that send the guest on to any other site.
  'https://www.google.com/url?q=https://evil.example', 'https://www.google.com/amp/s/evil.example',
  'https://maps.google.com/url?q=https://evil.example',
  'https://www.google.com/maps/../url?q=https://evil.example', 'https://www.google.com/maps/%2e%2e/url?q=https://evil.example',
  'https://www.google.com/search?q=evil&btnI=1', 'https://www.google.com/search?q=evil&%62tnI=1',
  // Not Google's, or a page anyone can write on.
  'https://www.google.zz/maps/place/Sea+Inn', 'https://www.google.com/maps/d/viewer?mid=abc', 'https://www.google.com/maps/%64/viewer?mid=abc',
  'https://goo.gl/abc123', 'https://g.co/abc', 'https://g.page', 'https://sites.google.com/view/evil',
  'https://www.google.com/maps evil', 'https://share.google/abc123',
];
