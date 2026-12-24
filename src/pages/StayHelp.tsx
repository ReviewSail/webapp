import { useRef, useState, type FormEvent } from 'react';
import { StopMessagesLink } from '../components/guest/StopMessagesLink';
import { useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { decodeShortId } from '../lib/shortLink';
import { readFeedbackOutcome } from '../lib/feedbackSubmission';
import { supabase } from '../integrations/supabase/client';
import { WhatsAppLink } from '../components/WhatsAppLink';
import { PropertyHero } from '../components/guest/PropertyHero';
import { propertyPhotoUrl } from '../lib/propertyPhoto';
import { Button } from '../components/ui/Button';

type Mode = 'property' | 'request';
// Urgent problems come first. Keep choice labels to one line on a phone (38 characters).
// Starters ask for help, never for a call back: from the printed code the host
// has no way to reach the guest.
const ISSUE_CATEGORIES = [
  {
    id: 'safety', label: 'Urgent or safety problem',
    options: [
      ['Fire, smoke, or burning smell', 'I noticed smoke, fire, or a burning smell. I need help urgently.'],
      ['Smoke or carbon monoxide alarm', 'A smoke or carbon monoxide alarm is sounding. I need help urgently.'],
      ['Gas smell or fumes', 'I smell gas or fumes at the property. I need help urgently.'],
      ['Electrical sparks or bare wires', 'I noticed electrical sparks or exposed wiring. I need help urgently.'],
      ['Water is flooding', 'Water is flooding or pouring out. I need help urgently.'],
      ['Someone is hurt or unwell', 'Someone is hurt or unwell. I need help urgently.'],
      ['Door, window, or security worry', 'I have a concern about a door, window, or the property’s security.'],
      ['Privacy worry', 'I have a privacy concern at the property that needs attention.'],
    ],
  },
  {
    id: 'access', label: 'Getting in',
    options: [
      ['Door code isn’t working', 'The keypad or door code isn’t working. Could you help me get in?'],
      ['Key or lock is sticking', 'The key or lock is sticking and I’m having trouble opening the door.'],
      ['I’m locked out', 'I’m locked out and need help getting into the property.'],
      ['I can’t find the entrance', 'I’m having trouble finding the right entrance. Could you guide me?'],
      ['Gate or building door won’t open', 'I’m having trouble with the gate, fob, or building door.'],
      ['Stairs or elevator problem', 'I’m having trouble with the stairs, elevator, or access route.'],
    ],
  },
  {
    id: 'stay', label: 'Check-in, checkout & booking',
    options: [
      ['Can I check in early?', 'Is it possible to check in earlier?'],
      ['Can I check out late?', 'Is it possible to check out later?'],
      ['Can I stay longer?', 'Is it possible to stay an extra night?'],
      ['What do I do at checkout?', 'Could you tell me what to do when we check out?'],
      ['Question about house rules', 'I have a question about the house rules: '],
      ['Question about booking or payment', 'I have a question about my booking or payment: '],
      ['I left something behind', 'I think I left something behind: '],
    ],
  },
  {
    id: 'wifi_tv', label: 'Wi-Fi, TV & devices',
    options: [
      ['I need the Wi-Fi password', 'Could you send me the Wi-Fi name and password?'],
      ['Can’t connect to Wi-Fi', 'I can’t connect to the Wi-Fi. Could you check the network details?'],
      ['Wi-Fi is slow or keeps dropping', 'The Wi-Fi is slow or keeps disconnecting.'],
      ['TV won’t turn on or has no signal', 'The TV won’t turn on or isn’t receiving a signal.'],
      ['Streaming or casting isn’t working', 'I’m having trouble with streaming or casting on the TV.'],
      ['Remote is missing or not working', 'The TV remote is missing or not working.'],
      ['Device won’t connect or charge', 'I’m having trouble connecting or charging a device.'],
    ],
  },
  {
    id: 'bathroom', label: 'Bathroom & water',
    options: [
      ['No water at all', 'There is no running water at the property.'],
      ['Low water pressure', 'The water pressure is low at the shower or taps.'],
      ['No hot water', 'There is no hot water at the shower or taps.'],
      ['Hot water runs out quickly', 'The hot water runs out quickly. Could you let me know what to do?'],
      ['Water temperature keeps changing', 'The water gets too hot or the temperature keeps changing.'],
      ['Toilet won’t flush or is blocked', 'The toilet won’t flush or seems blocked. Could you please help?'],
      ['Toilet flushes weakly or keeps running', 'The toilet flushes weakly or keeps running. Could you please help?'],
      ['Sink or shower drains slowly', 'The sink or shower is draining slowly. Could you please help?'],
      ['Something is leaking', 'I noticed a leak from a tap, toilet, or pipe. Could you help?'],
    ],
  },
  {
    id: 'temperature', label: 'Heating & cooling',
    options: [
      ['It’s too cold', 'The room is too cold and I can’t get the heating to warm it up.'],
      ['It’s too warm', 'The room is too warm and I can’t cool it down.'],
      ['Heating won’t turn on', 'The heating won’t turn on. Could you help me check it?'],
      ['Air conditioning won’t turn on', 'The air conditioning won’t turn on. Could you help me check it?'],
      ['Help with the fireplace or stove', 'I need help with the fireplace or wood stove.'],
      ['How do the controls work?', 'I’m not sure how to use the heating or cooling controls.'],
      ['Fan or ventilation isn’t working', 'The fan or ventilation isn’t working as expected.'],
    ],
  },
  {
    id: 'kitchen', label: 'Kitchen & laundry',
    options: [
      ['Fridge or freezer isn’t cold', 'The fridge or freezer doesn’t seem to be cooling properly.'],
      ['Oven or stove isn’t working', 'I’m having trouble with the oven, hob, or stove.'],
      ['Dishwasher isn’t working', 'The dishwasher isn’t working as expected.'],
      ['Microwave isn’t working', 'The microwave isn’t working as expected.'],
      ['Coffee maker or kettle problem', 'The coffee maker or kettle isn’t working as expected.'],
      ['Washer or dryer problem', 'I’m having trouble with the washer or dryer.'],
      ['A kitchen or laundry item is missing', 'I can’t find a kitchen or laundry item I need: '],
    ],
  },
  {
    id: 'cleanliness', label: 'Cleaning & supplies',
    options: [
      ['Rooms need more cleaning', 'The room or bathroom needs additional cleaning.'],
      ['Kitchen or dishes aren’t clean', 'The kitchen or dishes need additional cleaning.'],
      ['Sheets or towels need replacing', 'Some sheets or towels are missing or need replacing.'],
      ['Extra towel, pillow, or blanket', 'Could I please get an extra towel, pillow, or blanket?'],
      ['Toilet paper or soap is missing', 'I’m missing basic supplies such as toilet paper, soap, or toiletries.'],
      ['Trash or recycling', 'I need help with the trash or recycling: '],
      ['Bad smell', 'There is an unpleasant smell at the property.'],
      ['Insects or other pests', 'I noticed insects or another pest and would appreciate help.'],
    ],
  },
  {
    id: 'comfort', label: 'Bedroom & furniture',
    options: [
      ['Bed or mattress is uncomfortable', 'The bed or mattress is uncomfortable. Could you advise if there is another option?'],
      ['I need a crib or extra bed', 'Could I get a crib or an extra bed?'],
      ['Furniture is damaged or wobbly', 'A piece of furniture is damaged or unstable.'],
      ['Window, curtain, or blind problem', 'A window, curtain, or blind isn’t working as expected.'],
      ['I damaged something by accident', 'I accidentally damaged something and wanted to let you know: '],
      ['I can’t find something', 'I can’t find an item I need in the property: '],
    ],
  },
  {
    id: 'amenities', label: 'Sauna, pool, gym & amenities',
    options: [
      ['Sauna isn’t heating', 'The sauna isn’t heating up. Could you help me check it?'],
      ['Hot tub isn’t warm or bubbling', 'The hot tub isn’t warm or the jets aren’t working. Could you please help?'],
      ['Pool is closed, cold, or unclean', 'The pool is closed, too cold, or needs cleaning.'],
      ['Gym equipment isn’t working', 'Some of the gym equipment isn’t working as expected.'],
      ['BBQ or outdoor furniture problem', 'The BBQ or outdoor furniture needs attention.'],
      ['How do I use this?', 'Could you explain how to use this: '],
      ['An amenity is missing', 'An amenity I expected to use is missing or not working.'],
    ],
  },
  {
    id: 'power', label: 'Power & lights',
    options: [
      ['Power is out', 'The power appears to be out in the property.'],
      ['Lights aren’t working', 'One or more lights aren’t working.'],
      ['Outlet or switch isn’t working', 'An outlet or switch doesn’t seem to be working.'],
      ['A fuse or breaker may have tripped', 'Some power or an appliance stopped working; a breaker or fuse may have tripped.'],
    ],
  },
  {
    id: 'noise', label: 'Noise, parking & outdoors',
    options: [
      ['Noisy neighbors or street', 'There is disruptive noise from nearby. Could you advise or help?'],
      ['Strange noise in the building', 'There is unusual noise from equipment or the building.'],
      ['Parking problem', 'I’m having trouble finding or using the parking space.'],
      ['Charging an electric car', 'I need help charging an electric car.'],
      ['Directions or local tips', 'Could you help with directions or local recommendations?'],
      ['Something outside needs attention', 'I noticed an issue outside the property that needs attention.'],
    ],
  },
  {
    id: 'other', label: 'Something else',
    options: [
      ['I have a different question', 'I need help with: '],
    ],
  },
] as const;
const ISSUE_CATEGORY_TOPICS: Record<string, string> = {
  safety: 'safety or security',
  access: 'getting into the property',
  stay: 'my check-in, checkout, or booking',
  wifi_tv: 'Wi-Fi, TV, or devices',
  bathroom: 'the bathroom or water',
  temperature: 'heating or cooling',
  kitchen: 'the kitchen or laundry',
  cleanliness: 'cleaning or supplies',
  comfort: 'the bedroom or furniture',
  amenities: 'the sauna, pool, gym, or other amenities',
  power: 'power or lighting',
  noise: 'noise, parking, or the outdoors',
};

export default function StayHelp({ mode }: { mode: Mode }) {
  const { code, slug } = useParams();
  const legacyId = decodeShortId(code || '');
  const [params] = useSearchParams();
  const context = useQuery({
    queryKey: ['guestFeedbackContext', mode, slug || legacyId],
    enabled: !!(slug || legacyId),
    queryFn: async () => {
      const request = slug
        ? supabase.rpc('get_property_help_context', { p_slug: slug })
        : supabase.rpc('get_guest_feedback_context_v2', { p_mode: mode, p_target_id: legacyId });
      const { data, error } = await request.maybeSingle();
      if (error) throw error;
      const location = data as { location_id: string; location_name: string; recovery_email: string | null } | null;
      if (!location) return null;
      // WhatsApp is an optional enhancement. If that lookup fails, the help
      // form still loads and guests can submit normally.
      const contactRequest = slug
        ? supabase.rpc('get_property_help_whatsapp', { p_slug: slug })
        : supabase.rpc('get_guest_help_whatsapp', { p_mode: mode, p_target_id: legacyId });
      // So is the photo.
      const photoRequest = slug
        ? supabase.rpc('get_property_help_photo', { p_slug: slug })
        : supabase.rpc('get_guest_property_photo', { p_mode: mode, p_target_id: legacyId });
      // The printed page tells Airbnb guests to use the Airbnb app, but only at
      // a property that takes them (lib/bookingSites). Unknown counts as yes,
      // as it did before the host could say.
      const airbnbRequest = mode !== 'property' ? null : slug
        ? supabase.rpc('get_property_help_takes_airbnb', { p_slug: slug })
        : supabase.rpc('get_guest_property_takes_airbnb', { p_mode: mode, p_target_id: legacyId });
      const [{ data: contactData }, { data: photoData }, airbnb] = await Promise.all([
        contactRequest.maybeSingle(), photoRequest.maybeSingle(),
        airbnbRequest ? airbnbRequest.maybeSingle() : Promise.resolve(null),
      ]);
      const contact = contactData as { whatsapp_phone?: string | null } | null;
      const photo = photoData as { photo_path?: string | null } | null;
      const takesAirbnb = (airbnb?.data as { takes_airbnb?: boolean } | null | undefined)?.takes_airbnb !== false;
      return { ...location, whatsapp_phone: contact?.whatsapp_phone ?? null, photo_url: propertyPhotoUrl(photo?.photo_path), takes_airbnb: takesAirbnb };
    },
  });
  const id = slug ? context.data?.location_id : legacyId;
  return (
    <main className="min-h-screen bg-canvas px-4 pb-10 pt-4 sm:pt-10">
      <div className="mx-auto max-w-md space-y-4">
        {id && context.data ? (
          <>
          <PropertyHero compact title="What can we help with?" name={context.data.location_name} photoUrl={context.data.photo_url} />
          <ReportForm
            key={mode + id}
            mode={mode}
            id={id}
            name={context.data.location_name}
            contact={context.data.recovery_email}
            whatsappPhone={context.data.whatsapp_phone}
            takesAirbnb={context.data.takes_airbnb}
            preview={params.get('preview') === '1'}
          />
          {mode === 'request' && <StopMessagesLink requestId={legacyId} />}
          </>
        ) : (
          <p role="status">
            {context.isError ? (
              <button onClick={() => void context.refetch()}>
                Couldn’t load this property. Try again
              </button>
            ) : (slug || legacyId) && context.isPending ? (
              'Loading property…'
            ) : (
              'This help link is unavailable.'
            )}
          </p>
        )}
      </div>
    </main>
  );
}
function ReportForm({
  mode,
  id,
  name,
  contact,
  whatsappPhone,
  takesAirbnb = true,
  preview,
}: {
  mode: Mode;
  id: string;
  name: string;
  contact: string | null;
  whatsappPhone: string | null | undefined;
  takesAirbnb?: boolean;
  preview: boolean;
}) {
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const [openIssueCategory, setOpenIssueCategory] = useState<string | null>(null);
  const [quickChoiceNotice, setQuickChoiceNotice] = useState('');
  const attempt = useRef<string | null>(null);
  const sending = useRef(false);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const selectedIssueCategory = ISSUE_CATEGORIES.find(category => category.id === openIssueCategory) || null;
  function addStarter(starter: string) {
    if (message.includes(starter)) {
      setQuickChoiceNotice('That starter is already in your message.');
      return;
    }
    const next = message.trim() ? `${message.trimEnd()}\n\n${starter}` : starter;
    if (next.length > 4000) {
      setQuickChoiceNotice('Your message is at its limit. Edit it before adding another starter.');
      return;
    }
    setQuickChoiceNotice('');
    setMessage(next);
    messageField.current?.focus();
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (sending.current || !message.trim()) return;
    if (preview) {
      setSaved(true);
      return;
    }
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      attempt.current ??= crypto.randomUUID();
      const result = await supabase.rpc('report_stay_issue', {
        p_mode: mode,
        p_target_id: id,
        p_submission_id: attempt.current,
        p_message: message.trim(),
        // Never asked for: Airbnb bars hosts from asking its guests for contact
        // details, and a printed code can't tell who booked where.
        p_email: null,
      });
      const outcome = readFeedbackOutcome(result.error ? null : result.data, attempt.current);
      setSaved(outcome.saved);
      setUncertain(outcome.uncertain);
      setError(outcome.error || '');
      if (!outcome.uncertain) attempt.current = null;
    } catch {
      setUncertain(true);
      setError('We couldn’t confirm receipt. Retry to check the same report.');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  // The printed code is seen by every guest, Airbnb's too. Airbnb wants its
  // guests to reach the host in the Airbnb app (help article 4169). A property
  // whose host doesn't take Airbnb guests doesn't mention Airbnb at all.
  const airbnbNote = mode === 'property' && takesAirbnb;
  const directHelp = mode === 'property'
    ? (airbnbNote ? 'Not booked on Airbnb? Contact your host directly:' : 'Contact your host directly:')
    : 'Need direct help?';
  return (
    <section className="space-y-5 rounded-2xl border border-line bg-card p-4 shadow-sm sm:p-8">
      {airbnbNote && (
        <p role="note" className="rounded-lg bg-brand-50 p-3 text-sm font-medium text-brand-700">
          Booked on Airbnb? Message your host in the Airbnb app.
        </p>
      )}
      {preview && (
        <p className="text-sm text-ink-muted">Guest preview · reports here are simulated.</p>
      )}
      {saved ? (
        <div role="status">
          <CheckCircle2 className="mb-3 text-positive" />
          <h2 className="text-xl font-semibold">
            {preview ? 'Preview complete' : 'Your host has your message'}
          </h2>
          <p className="mt-2 text-sm text-ink-muted">
            {preview
              ? 'Guests will see a confirmation here.'
              // A stay link belongs to a booking with the guest's details; the
              // printed code has none, so say plainly where an answer comes from.
              : mode === 'request'
                ? 'They can see it now, and can reach you with the contact details from your booking.'
                : `They can see it now, but they can’t reply on this page. If you need an answer, contact them ${contact || whatsappPhone ? 'directly below' : 'the way you booked'}.`}
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-3">
            <div className="space-y-2">
              <label htmlFor="issue-category" className="block text-sm font-medium">Quick start</label>
              <select id="issue-category" value={openIssueCategory || ''} disabled={busy || uncertain}
                onChange={event => setOpenIssueCategory(event.target.value || null)}
                className="min-h-11 w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 disabled:opacity-50">
                <option value="">Choose a category…</option>
                {ISSUE_CATEGORIES.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}
              </select>
              <p className="text-xs text-ink-muted">Tap what fits to add it to your message. You can pick more than one.</p>
            </div>
            {selectedIssueCategory && (
              <div className="rounded-xl border border-line bg-canvas p-2 sm:p-3">
                <h2 className="mb-2 text-sm font-semibold">What’s happening?</h2>
                {openIssueCategory === 'safety' && (
                  <p role="note" className="mb-3 rounded-lg bg-critical-soft p-3 text-sm font-medium text-critical">If anyone is in immediate danger, contact local emergency services now.</p>
                )}
                <div className="grid gap-2" role="group" aria-label={`${selectedIssueCategory.label} issue choices`}>
                  {selectedIssueCategory.options.map(([label, starter]) => (
                    <button key={label} type="button" disabled={busy || uncertain}
                      onClick={() => addStarter(starter)}
                      className="min-h-11 rounded-lg border border-line bg-card px-3 py-2 text-left text-sm text-ink hover:border-brand-500 hover:text-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 disabled:opacity-50">
                      {label}
                    </button>
                  ))}
                  {selectedIssueCategory.id !== 'other' && (
                    <button type="button" disabled={busy || uncertain}
                      onClick={() => addStarter(`I need help with a different issue related to ${ISSUE_CATEGORY_TOPICS[selectedIssueCategory.id]}: `)}
                      className="min-h-11 rounded-lg border border-dashed border-line bg-transparent px-3 py-2 text-left text-sm font-medium text-brand-700 hover:border-brand-500 hover:bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 disabled:opacity-50">
                      Something else in this category
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
          <div className="block text-sm font-medium">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="stay-help-message">Your message</label>
              <span aria-hidden="true" className="text-xs font-normal text-ink-muted">{message.length} / 4,000</span>
            </div>
            <textarea
              id="stay-help-message"
              ref={messageField}
              required
              maxLength={4000}
              rows={5}
              readOnly={uncertain || busy}
              value={message}
              onChange={(e) => { setMessage(e.target.value); setQuickChoiceNotice(''); }}
              placeholder="Describe what you need help with. You can edit a quick start above."
              className="mt-2 block w-full rounded-lg border border-line bg-canvas p-3 text-base"
            />
          </div>
          {quickChoiceNotice && <p aria-live="polite" className="text-xs text-ink-muted">{quickChoiceNotice}</p>}
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <Button size="lg" block disabled={busy || !message.trim()}>
            {busy ? 'Sending…' : uncertain ? 'Retry same report' : 'Send to host'}
          </Button>
          {mode === 'property' && <p className="text-center text-xs text-ink-muted">No contact details needed.</p>}
        </form>
      )}
      {contact && (
        <div className="border-t border-line pt-4 text-sm">
          <p className="mb-2">{directHelp}</p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <a href={'mailto:' + contact} className="break-all text-brand-700 underline">Email the host</a>
            <WhatsAppLink phone={whatsappPhone} message={`Hi, I’m staying at ${name} and need help.`} />
          </div>
        </div>
      )}
      {!contact && whatsappPhone && (
        <div className="border-t border-line pt-4 text-sm">
          <p className="mb-2">{directHelp}</p>
          <WhatsAppLink phone={whatsappPhone} message={`Hi, I’m staying at ${name} and need help.`} />
        </div>
      )}
    </section>
  );
}
