import { useState } from 'react';
import { AIRBNB_FAQ, airbnbMessages, type MessageLanguage } from '../../lib/airbnbMessages';

const LANGUAGES: Array<[MessageLanguage, string]> = [['en', 'English'], ['sv', 'Svenska']];

/** Ready-made messages for Airbnb guests, to paste into Airbnb (lib/airbnbMessages). */
export function AirbnbMessages({ locationName }: { locationName: string }) {
  const [language, setLanguage] = useState<MessageLanguage>('en');
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied(current => (current === id ? null : current)), 2000);
    } catch {
      // Clipboard is blocked in some embedded browsers; the text is on screen and selectable.
    }
  };
  return (
    <div className="space-y-3 text-sm">
      <p className="text-ink-muted">Paste these into Airbnb’s messages, or save them in Airbnb as scheduled messages. They have no links and ask for no contact details, as Airbnb requires.</p>
      <div role="radiogroup" aria-label="Message language" className="inline-flex rounded-lg border border-line p-0.5">
        {LANGUAGES.map(([value, label]) => (
          <button key={value} type="button" role="radio" aria-checked={language === value} onClick={() => setLanguage(value)}
            className={`rounded-md px-3 py-1 text-xs font-medium pointer-coarse:min-h-11 ${language === value ? 'bg-brand-50 text-brand-700' : 'text-ink-muted hover:text-ink'}`}>
            {label}
          </button>
        ))}
      </div>
      {airbnbMessages(locationName, language).map(message => (
        <div key={message.id} className="rounded-lg border border-line bg-card p-3">
          <div className="flex items-center justify-between gap-3">
            <h4 className="text-xs font-medium text-ink-muted">{message.when}</h4>
            <button type="button" onClick={() => copy(message.id, message.text)}
              aria-label={copied === message.id ? 'Copied' : `Copy the ${message.when.toLowerCase()} message`}
              className="text-xs font-medium text-brand-700 hover:underline pointer-coarse:min-h-11 pointer-coarse:min-w-11">
              {copied === message.id ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p lang={language} className="mt-1.5 leading-relaxed text-ink">{message.text}</p>
        </div>
      ))}
    </div>
  );
}

/** Three plain answers about Airbnb guests. */
export function AirbnbFaq() {
  return (
    <div className="divide-y divide-line rounded-lg border border-line bg-card text-sm">
      {AIRBNB_FAQ.map(({ q, a }) => (
        <details key={q} className="group px-3 py-2">
          <summary className="cursor-pointer font-medium text-ink pointer-coarse:py-3">{q}</summary>
          <p className="mt-1.5 leading-relaxed text-ink-muted">{a}</p>
        </details>
      ))}
    </div>
  );
}
