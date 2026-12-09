/**
 * Messages a host can paste into Airbnb's own messaging for Airbnb guests,
 * whom ReviewSail never messages (lib/airbnb). Airbnb allows a check-in and a
 * request for an Airbnb review there. Kept free of links, contact-detail
 * requests and rating requests, so they fit Airbnb's rules (Help Center
 * article 4169) and its review policy.
 */
export type MessageLanguage = 'en' | 'sv';
export type AirbnbMessage = { id: 'checkin' | 'review'; when: string; text: string };

export const airbnbMessages = (locationName: string, language: MessageLanguage): AirbnbMessage[] => {
  const name = locationName.trim();
  if (language === 'sv') return [
    { id: 'checkin', when: 'On arrival day', text: `Hej! Välkommen${name ? ` till ${name}` : ''}. Har ni kommit i ordning? Om något inte stämmer, svara bara här så löser vi det.` },
    { id: 'review', when: 'After checkout', text: `Tack för att ni bodde ${name ? `på ${name}` : 'hos oss'}! Vi hoppas att ni trivdes. Om ni har en stund hjälper ett omdöme här på Airbnb andra gäster att hitta oss, och det betyder mycket för oss. Och om något kunde ha varit bättre, berätta gärna här så att vi kan rätta till det.` },
  ];
  return [
    { id: 'checkin', when: 'On arrival day', text: `Hi! Welcome${name ? ` to ${name}` : ''}. How are you settling in? If anything isn’t right, just reply here and we’ll sort it out.` },
    { id: 'review', when: 'After checkout', text: `Thank you for staying ${name ? `at ${name}` : 'with us'}! We hope you had a lovely time. If you have a moment, a review here on Airbnb helps other guests find us and means a lot to us. And if anything could have been better, please tell us here, so we can fix it.` },
  ];
};

export const AIRBNB_FAQ: ReadonlyArray<{ q: string; a: string }> = [
  {
    q: 'Why doesn’t ReviewSail message Airbnb guests?',
    a: 'Since 20 November 2026, Airbnb doesn’t let hosts ask Airbnb guests to review their stay or fill in a survey on another website, or ask them for an email address or phone number. Every ReviewSail message asks for feedback on ReviewSail’s own page, so ReviewSail leaves Airbnb guests alone. Booking.com and direct guests still get everything.',
  },
  {
    q: 'How does ReviewSail know a stay is from Airbnb?',
    a: 'From the source you choose when you add the stay. ReviewSail also marks a stay as Airbnb when the guest’s email is an Airbnb address (ending in airbnb.com), or the booking reference is an Airbnb confirmation code (HM followed by eight letters or numbers).',
  },
  {
    q: 'What can I still do for Airbnb guests?',
    a: 'Message them in Airbnb, with the ready-made messages here: they have no links and ask for no contact details. Your printed help code works for every guest too, because it asks for no review and no contact details.',
  },
];
