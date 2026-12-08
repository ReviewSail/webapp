/**
 * The email a host gets about private feedback. It says what happened and where
 * to read it. The guest's words, name and address stay in the inbox.
 */

export type AlertDetails = {
  property: string;
  inboxUrl: string;
  issueId?: string | null;
  kind?: string | null;
  rating?: number | null;
  canReply?: boolean | null;
};

const BUTTON_COLOURS = 'background-color:#0071c2;'
  + 'background-image:linear-gradient(105deg,#65baf2 0%,#0071c2 65%,#004aa4 100%);'
  + 'text-shadow:0 1px 2px rgba(0,40,100,0.35)';
const HAS_ADDRESS = 'Their email address is with the note.';
const NO_ADDRESS = 'No email address was left. Reply through your booking site.';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function wording({ issueId, kind, rating, canReply }: AlertDetails) {
  if (issueId) {
    return { subject: 'A guest needs help', headline: 'A guest needs help', detail: 'Open the report to see what’s wrong.', action: 'Open the report' };
  }
  const contact = canReply === true ? HAS_ADDRESS : canReply === false ? NO_ADDRESS : 'A private note is waiting for you.';
  const note = { detail: contact, action: 'Read the note' };
  if (kind === 'recovery') {
    const headline = canReply ? 'A guest wants a reply' : 'A guest added to their note';
    return { ...note, subject: headline, headline };
  }
  if (typeof rating === 'number' && Number.isInteger(rating) && rating >= 1 && rating <= 5) {
    return { ...note, subject: `${rating}-star rating from a guest`, headline: `A ${rating}-star stay`, rating };
  }
  return { ...note, subject: 'New guest feedback', headline: 'New guest feedback' };
}

export function composeOwnerAlert(details: AlertDetails): { subject: string; text: string; html: string } {
  const copy: { subject: string; headline: string; detail: string; action: string; rating?: number } = wording(details);
  const url = details.issueId ? `${details.inboxUrl}?issue=${encodeURIComponent(details.issueId)}` : details.inboxUrl;
  const footer = ['The guest has not been sent a reply.', 'Turn alerts off in your ReviewSail inbox.'];

  const text = [
    `${copy.headline} at ${details.property}`,
    copy.rating ? `${copy.rating} out of 5 stars` : '',
    copy.detail,
    `${copy.action}: ${url}`,
    footer.join('\n'),
  ].filter(Boolean).join('\n\n');

  // Plain characters, so the stars show even where pictures are blocked.
  const stars = copy.rating
    ? `<p role="img" aria-label="${copy.rating} out of 5 stars" style="margin:0 0 8px;font-size:34px;line-height:1.2;letter-spacing:4px">`
      + `<span style="color:#f59e0b">${'★'.repeat(copy.rating)}</span><span style="color:#d1d5db">${'☆'.repeat(5 - copy.rating)}</span></p>`
    : '';

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>`
    + `<body style="margin:0;padding:24px 16px;background-color:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#111827">`
    + `<div style="max-width:440px;margin:0 auto;text-align:center">`
    + `<p style="margin:0 0 16px;font-size:15px;font-weight:700;color:#0071c2">ReviewSail</p>`
    + `<div style="background-color:#ffffff;border:1px solid #e5e7eb;border-radius:18px;padding:32px 24px">`
    + `<p style="margin:0 0 20px;font-size:14px;color:#6b7280">${escapeHtml(details.property)}</p>`
    + stars
    + `<p style="margin:0 0 8px;font-size:22px;line-height:1.3;font-weight:700">${copy.headline}</p>`
    + `<p style="margin:0 0 24px;color:#4b5563">${copy.detail}</p>`
    + `<a href="${escapeHtml(url)}" style="display:block;${BUTTON_COLOURS};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 24px;border-radius:10px">${copy.action}</a>`
    + `</div>`
    + `<p style="margin:16px 0 0;font-size:13px;color:#6b7280">${footer.join('<br>')}</p>`
    + `</div></body></html>`;

  return { subject: copy.subject, text, html };
}
