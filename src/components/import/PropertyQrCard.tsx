import { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { QrCode, Copy, Check, Download } from 'lucide-react';
import { propertyHelpPath } from '../../lib/propertyHelpLink';

/**
 * The property's printed help code: any guest can report a problem during the
 * stay. Every guest sees it, Airbnb's too, so the page it opens asks for no
 * contact details and sends Airbnb guests to the Airbnb app (lib/airbnb). Only
 * a host who takes Airbnb guests is told not to share the link there.
 */
export default function PropertyQrCard({
  locationId,
  locationName,
  publicHelpSlug,
  headingLevel = 'h3',
  takesAirbnb = true,
}: {
  locationId: string | null; locationName: string; publicHelpSlug?: string | null;
  /** Whether the host takes Airbnb guests (lib/bookingSites); unanswered counts as yes. */
  takesAirbnb?: boolean;
  /** h4 inside a titled settings group, whose own title is the h3. */
  headingLevel?: 'h3' | 'h4';
}) {
  const Heading = headingLevel;
  const [pngUrl, setPngUrl] = useState('');
  const [copied, setCopied] = useState(false);

  const path = propertyHelpPath(locationId, publicHelpSlug);
  const link = path ? `${window.location.origin}${path}` : '';

  useEffect(() => {
    if (!link) {
      setPngUrl('');
      return;
    }
    // Rendered locally rather than via a QR web service: the link identifies
    // the property, and there's no reason to hand that to a third party.
    let active = true;
    setPngUrl('');
    QRCode.toDataURL(link, { width: 512, margin: 2, errorCorrectionLevel: 'M' })
      .then(url => { if(active) setPngUrl(url); })
      .catch(err => console.error('Could not render QR code:', err));
    return () => { active=false; };
  }, [link]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard is blocked in some embedded browsers; the link is on screen
      // and selectable either way.
    }
  };

  const downloadPng = () => {
    if (!pngUrl) return;
    const link_ = document.createElement('a');
    link_.href = pngUrl;
    link_.download = `${locationName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'property'}-help-qr.png`;
    link_.click();
  };

  if (!locationId) return null;

  return (
    <div className="property-help-card bg-card rounded-xl border border-line p-6">
      <Heading className="text-lg font-semibold text-ink mb-1 flex items-center gap-2">
        <QrCode size={20} className="text-brand-500" />
        Guest help link
      </Heading>
      <p className="text-sm text-ink-muted mb-4">
        Print this code for your property, so guests can report a problem as soon as they arrive.{takesAirbnb && ' Don’t share this link in Airbnb messages.'}
      </p>

      <div className="flex flex-col sm:flex-row gap-5 items-start">
        {pngUrl ? (
          <img
            src={pngUrl}
            alt={`QR code linking to guest help for ${locationName}`}
            className="w-36 h-36 rounded-lg border border-line bg-white p-2 shrink-0"
          />
        ) : (
          <div className="w-36 h-36 rounded-lg border border-line bg-canvas shrink-0" />
        )}

        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <p className="text-xs font-medium text-ink-muted uppercase tracking-wide mb-1">
              Your guest help link
            </p>
            <code className="block text-xs text-ink bg-canvas border border-line rounded-lg px-3 py-2 break-all">
              {link}
            </code>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button" onClick={copyLink}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-ink border border-line rounded-lg hover:bg-canvas transition-colors"
            >
              {copied ? <Check size={15} className="text-positive" /> : <Copy size={15} />}
              {copied ? 'Copied' : 'Copy guest link'}
            </button>
            <button
              type="button" onClick={downloadPng}
              disabled={!pngUrl}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-brand-600 bg-brand-50 rounded-lg hover:bg-brand-100 disabled:opacity-50 transition-colors"
            >
              <Download size={15} /> Save QR
            </button>
            <button type="button" disabled={!pngUrl} onClick={() => window.print()} className="text-sm font-medium text-brand-700 pointer-coarse:min-h-11">Print QR code</button>
            <a href={link+'?preview=1'} target="_blank" rel="noreferrer" className="inline-flex items-center text-sm font-medium text-brand-700 pointer-coarse:min-h-11">Preview as guest</a>
          </div>

          <p className="text-xs text-ink-faint">
            The same code works forever — print it once.
          </p>
        </div>
      </div>
    </div>
  );
}
