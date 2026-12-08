import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { decodeShortId } from '../lib/shortLink';
import { readFeedbackOutcome } from '../lib/feedbackSubmission';
import { supabase } from '../integrations/supabase/client';
import { WhatsAppLink } from '../components/WhatsAppLink';
import { PropertyHero } from '../components/guest/PropertyHero';
import { propertyPhotoUrl } from '../lib/propertyPhoto';

type Mode = 'property' | 'request';
const ISSUE_CATEGORIES = [
  {
    id: 'access', label: 'Getting in',
    options: [
      ['Keypad or door code isn’t working', 'The keypad or door code isn’t working. Could you help me get in?'],
      ['Key or lock is sticking', 'The key or lock is sticking and I’m having trouble opening the door.'],
      ['I’m locked out', 'I’m locked out and need help getting into the property.'],
      ['I can’t find the entrance', 'I’m having trouble finding the right entrance. Could you guide me?'],
      ['Gate, fob, or building access', 'I’m having trouble with the gate, fob, or building access.'],
      ['Stairs, elevator, or access route', 'I’m having trouble with the stairs, elevator, or access route.'],
    ],
  },
  {
    id: 'bathroom', label: 'Bathroom & plumbing',
    options: [
      ['Toilet flush is weak or slow', 'The toilet flush is weak and slow. Could you please advise or help?'],
      ['Toilet won’t flush or seems blocked', 'The toilet won’t flush or seems blocked. Could you please help?'],
      ['Toilet keeps running after flushing', 'The toilet keeps running after flushing. Could you please help?'],
      ['Toilet or pipe is leaking', 'I noticed a leak around the toilet or a pipe. Could you help?'],
      ['Low water pressure', 'The water pressure is low at the shower or taps.'],
      ['Shower has little or no water', 'The shower has very little water or no water.'],
      ['No hot water', 'There is no hot water at the shower or taps.'],
      ['Water is too hot or temperature changes', 'The water temperature is too hot or changes unexpectedly.'],
      ['Hot water runs out quickly', 'The hot water runs out quickly. Could you let me know what to do?'],
      ['Sink or shower drains slowly', 'The sink or shower is draining slowly. Could you please help?'],
      ['Tap won’t turn off or is leaking', 'A tap won’t turn off fully or is leaking.'],
      ['No running water', 'There is no running water at the property.'],
      ['Water is leaking or pooling', 'I noticed water leaking or pooling. Please contact me as soon as possible.'],
    ],
  },
  {
    id: 'wifi_tv', label: 'Wi-Fi, TV & devices',
    options: [
      ['Can’t connect to Wi-Fi', 'I can’t connect to the Wi-Fi. Could you check the network details?'],
      ['Wi-Fi is slow or keeps dropping', 'The Wi-Fi is slow or keeps disconnecting.'],
      ['TV won’t turn on or has no signal', 'The TV won’t turn on or isn’t receiving a signal.'],
      ['Streaming or casting isn’t working', 'I’m having trouble with streaming or casting on the TV.'],
      ['Remote is missing or not working', 'The TV remote is missing or not working.'],
      ['Device won’t connect or charge', 'I’m having trouble connecting or charging a device.'],
    ],
  },
  {
    id: 'temperature', label: 'Heating & cooling',
    options: [
      ['Room is too cold', 'The room is too cold and I can’t get the heating to warm it up.'],
      ['Room is too warm', 'The room is too warm and I can’t cool it down.'],
      ['Heating won’t turn on', 'The heating won’t turn on. Could you help me check it?'],
      ['Air conditioning won’t turn on', 'The air conditioning won’t turn on. Could you help me check it?'],
      ['Thermostat or controls are unclear', 'I’m not sure how to use the heating or air-conditioning controls.'],
      ['Temperature changes unexpectedly', 'The temperature keeps changing unexpectedly.'],
      ['Fan or ventilation isn’t working', 'The fan or ventilation isn’t working as expected.'],
    ],
  },
  {
    id: 'cleanliness', label: 'Cleanliness & supplies',
    options: [
      ['Room or bathroom needs attention', 'The room or bathroom needs additional cleaning.'],
      ['Sheets or towels are missing or unclean', 'Some sheets or towels are missing or need replacing.'],
      ['I need an extra towel, pillow, or blanket', 'Could I please get an extra towel, pillow, or blanket?'],
      ['Toilet paper, soap, or essentials are missing', 'I’m missing basic supplies such as toilet paper, soap, or toiletries.'],
      ['Kitchen or dishes need attention', 'The kitchen or dishes need additional cleaning.'],
      ['Bin or rubbish needs attention', 'The rubbish bin is full or needs attention.'],
      ['Unpleasant smell or pest concern', 'I noticed an unpleasant smell or a pest and would appreciate help.'],
      ['Something else needs cleaning', 'I noticed a cleanliness issue: '],
    ],
  },
  {
    id: 'kitchen', label: 'Kitchen & appliances',
    options: [
      ['Fridge or freezer isn’t cooling', 'The fridge or freezer doesn’t seem to be cooling properly.'],
      ['Oven, hob, or stove isn’t working', 'I’m having trouble with the oven, hob, or stove.'],
      ['Dishwasher isn’t working', 'The dishwasher isn’t working as expected.'],
      ['Coffee maker or kettle isn’t working', 'The coffee maker or kettle isn’t working as expected.'],
      ['Microwave isn’t working', 'The microwave isn’t working as expected.'],
      ['Washer or dryer isn’t working', 'I’m having trouble with the washer or dryer.'],
      ['Kitchen item or utensil is missing', 'I can’t find a kitchen item or utensil I need.'],
    ],
  },
  {
    id: 'power', label: 'Power, lights & utilities',
    options: [
      ['Power is out', 'The power appears to be out in the property.'],
      ['Lights aren’t working', 'One or more lights aren’t working.'],
      ['An outlet or switch isn’t working', 'An outlet or switch doesn’t seem to be working.'],
      ['Breaker or fuse may have tripped', 'Some power or an appliance stopped working; a breaker or fuse may have tripped.'],
      ['Smoke or carbon monoxide alarm is sounding', 'A smoke or carbon monoxide alarm is sounding. Please contact me urgently.'],
      ['I need help with another utility', 'I need help with another utility at the property.'],
    ],
  },
  {
    id: 'comfort', label: 'Bed & furniture',
    options: [
      ['Bed or mattress is uncomfortable', 'The bed or mattress is uncomfortable. Could you advise if there is another option?'],
      ['Furniture is damaged or unstable', 'A piece of furniture is damaged or unstable.'],
      ['Window, curtain, or blind isn’t working', 'A window, curtain, or blind isn’t working as expected.'],
      ['I can’t find an item in the property', 'I can’t find an item I need in the property: '],
    ],
  },
  {
    id: 'amenities', label: 'Sauna, pool, gym & amenities',
    options: [
      ['Sauna isn’t heating', 'The sauna isn’t heating up. Could you help me check it?'],
      ['Hot tub isn’t warm or bubbling', 'The hot tub isn’t warm or the jets aren’t working. Could you please help?'],
      ['Pool is closed, cold, or unclean', 'The pool is closed, too cold, or needs cleaning.'],
      ['Gym equipment isn’t working', 'Some of the gym equipment isn’t working as expected.'],
      ['BBQ or outdoor area needs attention', 'The BBQ or outdoor area needs attention.'],
      ['I don’t know how to use something', 'Could you explain how to use this: '],
      ['An advertised amenity is missing or not working', 'An amenity I expected to use is missing or not working.'],
    ],
  },
  {
    id: 'noise', label: 'Noise, parking & surroundings',
    options: [
      ['Noise from neighbors or nearby', 'There is disruptive noise from nearby. Could you advise or help?'],
      ['Traffic or construction noise', 'There is disruptive traffic or construction noise nearby.'],
      ['Noise from equipment or the building', 'There is unusual noise from equipment or the building.'],
      ['Parking space is missing or blocked', 'I’m having trouble finding or accessing the parking space.'],
      ['Directions or local access are unclear', 'I’m having trouble with directions or local access.'],
      ['Something outside needs attention', 'I noticed an issue outside the property that needs attention.'],
    ],
  },
  {
    id: 'safety', label: 'Safety or urgent concern',
    options: [
      ['Smoke, fire, or burning smell', 'I noticed smoke, fire, or a burning smell. Please contact me urgently.'],
      ['Gas smell or fumes', 'I smell gas or fumes at the property. Please contact me urgently.'],
      ['Electrical sparks or exposed wiring', 'I noticed electrical sparks or exposed wiring. Please contact me urgently.'],
      ['Door, window, or property security concern', 'I have a concern about a door, window, or the property’s security.'],
      ['Privacy concern', 'I have a privacy concern at the property. Please contact me promptly.'],
      ['Other immediate safety concern', 'I have an immediate safety concern: '],
    ],
  },
  {
    id: 'other', label: 'Something else',
    options: [
      ['I have a different question or request', 'I need help with: '],
    ],
  },
] as const;
const ISSUE_CATEGORY_TOPICS: Record<string, string> = {
  access: 'getting into the property',
  bathroom: 'the bathroom or plumbing',
  wifi_tv: 'Wi-Fi, TV, or devices',
  temperature: 'heating or cooling',
  cleanliness: 'cleanliness or supplies',
  kitchen: 'the kitchen or an appliance',
  power: 'power, lighting, or utilities',
  comfort: 'the bed or furniture',
  amenities: 'the sauna, pool, gym, or other amenities',
  noise: 'noise, parking, or the surroundings',
  safety: 'safety or security',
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
      const [{ data: contactData }, { data: photoData }] = await Promise.all([
        contactRequest.maybeSingle(), photoRequest.maybeSingle(),
      ]);
      const contact = contactData as { whatsapp_phone?: string | null } | null;
      const photo = photoData as { photo_path?: string | null } | null;
      return { ...location, whatsapp_phone: contact?.whatsapp_phone ?? null, photo_url: propertyPhotoUrl(photo?.photo_path) };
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
            preview={params.get('preview') === '1'}
          />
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
  preview,
}: {
  mode: Mode;
  id: string;
  name: string;
  contact: string | null;
  whatsappPhone: string | null | undefined;
  preview: boolean;
}) {
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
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
        p_email: email.trim() || null,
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
  return (
    <section className="space-y-5 rounded-2xl border border-line bg-card p-6 shadow-sm sm:p-8">
      {preview && (
        <p className="text-sm text-ink-muted">Guest preview · reports here are simulated.</p>
      )}
      {saved ? (
        <div role="status">
          <CheckCircle2 className="mb-3 text-positive" />
          <h2 className="text-2xl font-semibold">
            {preview ? 'Preview complete' : 'Your report was received'}
          </h2>
          <p className="mt-2 text-sm text-ink-muted">
            {preview
              ? 'Guests will see a confirmation here.'
              : 'Your property team can now see your message.'}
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
              <p className="text-xs text-ink-muted">Choose a symptom to add editable text. You can select more than one, including from different categories.</p>
            </div>
            {selectedIssueCategory && (
              <div className="rounded-xl border border-line bg-canvas p-3">
                <h2 className="mb-2 text-sm font-semibold">What’s happening with {selectedIssueCategory.label.toLowerCase()}?</h2>
                <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label={`${selectedIssueCategory.label} issue choices`}>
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
                {openIssueCategory === 'safety' && (
                  <p role="note" className="mt-3 rounded-lg border border-line p-3 text-xs text-ink-muted">If anyone is in immediate danger, contact local emergency services now.</p>
                )}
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
          {mode === 'property' && (
            <label className="block text-sm font-medium">
              Email where your host can reach you
              <input
                required
                type="email"
                autoComplete="email"
                maxLength={320}
                readOnly={uncertain || busy}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-2 block w-full rounded-lg border border-line bg-canvas p-3 text-base"
              />
            </label>
          )}
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <button disabled={busy || !message.trim()} className="btn-primary min-h-11 w-full">
            {busy ? 'Sending…' : uncertain ? 'Retry same report' : 'Send to host'}
          </button>
        </form>
      )}
      {contact && (
        <div className="border-t border-line pt-4 text-sm">
          <p className="mb-2">Need direct help?</p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <a href={'mailto:' + contact} className="break-all text-brand-700 underline">Email the host</a>
            <WhatsAppLink phone={whatsappPhone} message={`Hi, I’m staying at ${name} and need help.`} />
          </div>
        </div>
      )}
      {!contact && whatsappPhone && (
        <div className="border-t border-line pt-4 text-sm">
          <p className="mb-2">Need direct help?</p>
          <WhatsAppLink phone={whatsappPhone} message={`Hi, I’m staying at ${name} and need help.`} />
        </div>
      )}
    </section>
  );
}
