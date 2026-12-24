import type { ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { EXAMPLE_GUEST, type MailPreview } from '../../lib/guestPreview';

/**
 * The iPhone in setup, and what a guest sees on it. Where there is room it is
 * drawn as a phone; in a narrow column only the message is left, as a card
 * (.guest-phone in index.css). Nothing on it can be pressed.
 */
export function GuestPhone({ dark = false, children }: {
  /** White status bar, for the lock screen's wallpaper. */
  dark?: boolean; children: ReactNode;
}) {
  return (
    <div className="guest-phone" data-dark={dark || undefined}>
      {(['action', 'up', 'down', 'side'] as const).map(key => <span key={key} className={`gp-key gp-key-${key}`} aria-hidden="true" />)}
      <div className="gp-metal">
        <div className="gp-bezel">
          <div className="gp-screen">
            <span className="gp-island" aria-hidden="true" />
            <StatusBar />
            {children}
            <span className="gp-home" aria-hidden="true" />
          </div>
        </div>
      </div>
    </div>
  );
}

function StatusBar() {
  return (
    <div className="gp-status" aria-hidden="true">
      <span>9:41</span>
      <span className="flex items-center gap-[4.6px]">
        <svg width="13.8" height="9.2" viewBox="0 0 18 12" fill="currentColor">
          <rect x="0" y="8" width="3" height="4" rx="1" /><rect x="5" y="5.5" width="3" height="6.5" rx="1" /><rect x="10" y="3" width="3" height="9" rx="1" /><rect x="15" y="0" width="3" height="12" rx="1" />
        </svg>
        <svg width="13" height="9.2" viewBox="0 0 16 11.5" fill="currentColor">
          <path d="M8 2.6c2.2 0 4.2.9 5.7 2.3l1.1-1.2A9.9 9.9 0 0 0 8 1a9.9 9.9 0 0 0-6.8 2.7l1.1 1.2A8.2 8.2 0 0 1 8 2.6zM8 6.1c1.2 0 2.3.5 3.2 1.3l1.1-1.2A6.3 6.3 0 0 0 8 4.5a6.3 6.3 0 0 0-4.3 1.7l1.1 1.2c.9-.8 2-1.3 3.2-1.3zM8 8c-.8 0-1.5.3-2 .8l2 2.2 2-2.2c-.5-.5-1.2-.8-2-.8z" />
        </svg>
        <svg width="20.7" height="10" viewBox="0 0 27 13">
          <rect x="0.5" y="0.5" width="23" height="12" rx="3.8" fill="none" stroke="currentColor" strokeOpacity="0.45" />
          <rect x="2" y="2" width="20" height="9" rx="2.5" fill="currentColor" />
          <path d="M25 4.5v4c.8-.3 1.4-1.1 1.4-2s-.6-1.7-1.4-2z" fill="currentColor" fillOpacity="0.5" />
        </svg>
      </span>
    </div>
  );
}

/** One line icon of a phone app's own buttons. */
const Glyph = ({ d, size = 17 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);
const BACK = 'M12 4l-6 6 6 6';

/** An open email in Mail. */
export function MailScreen({ mail, place, photoUrl }: { mail: MailPreview; place: string; photoUrl?: string }) {
  const lines = (blocks: string[]) => blocks.map((block, index) => <p key={index} className="whitespace-pre-line">{block}</p>);
  return (
    <GuestPhone>
      <div className="gp-bar gp-bar-top" aria-hidden="true">
        <span className="gp-glass w-[34px]"><Glyph d={BACK} /></span>
        <span className="gp-glass gap-3.5 px-3"><Glyph d="M4 12.5l6-6 6 6" size={16} /><Glyph d="M4 7.5l6 6 6-6" size={16} /></span>
      </div>
      <div className="gp-from">
        <span className="gp-avatar" aria-hidden="true">{[...place][0]?.toUpperCase()}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2"><span className="gp-sender">{place}</span><span className="gp-quiet" aria-hidden="true">09:41</span></span>
          <span className="gp-quiet block">To: {EXAMPLE_GUEST}</span>
        </span>
      </div>
      <div className="gp-mail">
        <p className="gp-subject">{mail.subject}</p>
        {photoUrl && <img src={photoUrl} alt="" className="gp-photo" />}
        {lines(mail.before)}
        {mail.question && <p className="gp-question">{mail.question}</p>}
        {lines(mail.offer)}
        <span className="gp-button">{mail.button}</span>
        <div className="gp-extra">{lines(mail.after)}</div>
        {mail.unsubscribe && <p className="gp-extra gp-unsubscribe">Unsubscribe</p>}
      </div>
      <div className="gp-bar gp-bar-bottom" aria-hidden="true">
        <span className="gp-glass h-9 gap-6 px-4">
          <Glyph size={18} d="M4 5.5h12M8 5.5V3.5h4v2M5.5 5.5l.8 11h7.4l.8-11M8.5 8.5v5M11.5 8.5v5" />
          <Glyph size={18} d="M2.5 15.5v-11h5l1.5 2h8.5v9z" />
          <Glyph size={18} d="M8 4L3 9l5 5M3 9h7c4 0 6.5 2 7 6" />
        </span>
        <span className="gp-glass h-9 w-9"><Glyph size={18} d="M15.5 10.5v6h-12v-12h6M8 12l.6-2.6L15.5 2.5l2 2-6.9 6.9z" /></span>
      </div>
    </GuestPhone>
  );
}

/** ReviewSail's guest page once a rating is sent (pages/FeedbackGate), in Safari. */
export function ReviewScreen({ place, google }: { place: string; google: boolean }) {
  return (
    <GuestPhone>
      <div className="gp-page">
        <p className="gp-place">{place}</p>
        <p className="gp-sent"><CheckCircle2 className="h-[18px] w-[18px]" aria-hidden="true" />Sent to your host</p>
        <p className="gp-quiet">It’s in your host’s private inbox.</p>
        <p className="gp-headline">Help the next guest</p>
        <p className="-mt-2">Tell them honestly how your stay was.</p>
        {google
          ? <span className="gp-google">Review us on Google Maps</span>
          : <span className="gp-google-missing">Your Google button goes here</span>}
      </div>
      <div className="gp-bar gp-bar-bottom gap-2" aria-hidden="true">
        <span className="gp-glass w-[34px] shrink-0"><Glyph d={BACK} size={16} /></span>
        <span className="gp-glass min-w-0 flex-1 text-[12.5px] font-medium">app.reviewsail.com</span>
        <span className="gp-glass w-[34px] shrink-0">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="13" cy="8" r="1.4" /></svg>
        </span>
      </div>
    </GuestPhone>
  );
}

type Message = { when: string; what: string; detail?: string };

/** The lock screen, with one notification for each message; none of them means a quiet phone. */
export function LockScreen({ place, messages }: { place: string; messages: Message[] }) {
  return (
    <GuestPhone dark>
      <Lake />
      <div className="gp-clock" aria-hidden="true">
        <span className="block text-[15px] font-semibold">{new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}</span>
        <span className="block text-[74px] font-semibold leading-[1.05] tracking-[-0.03em]">9:41</span>
      </div>
      <Notes place={place} messages={messages} />
      <div className="gp-lock-keys" aria-hidden="true">
        <span><Glyph size={18} d="M7 3h6v3l-1.5 2.5V17h-3V8.5L7 6zM7 6h6" /></span>
        <span><Glyph size={18} d="M3 6.5h3L7.5 4.5h5L14 6.5h3v9H3zM10 8.2a2.7 2.7 0 1 0 .01 0" /></span>
      </div>
    </GuestPhone>
  );
}

function Notes({ place, messages }: { place: string; messages: Message[] }) {
  if (!messages.length) return null;
  return (
    <ol className="gp-notes">
      {messages.map(({ when, what, detail }) => (
        <li key={when} className="gp-note">
          <svg width="34" height="34" viewBox="0 0 34 34" className="shrink-0" aria-hidden="true">
            <rect width="34" height="34" rx="8" fill="#1a7fe8" /><rect x="6.5" y="9.5" width="21" height="15" rx="2.5" fill="#fff" />
            <path d="M7.5 11l9.5 7.5 9.5-7.5" fill="none" stroke="#1a7fe8" strokeWidth="1.6" />
          </svg>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2"><span className="gp-sender text-[13px]">{place}</span><span className="shrink-0 text-[11.5px] text-[#4c4f58]">{when}</span></span>
            <span className={`block text-[13px] leading-[1.3] ${detail ? 'font-semibold' : ''}`}>{what}</span>
            {detail && <span className="block text-[13px] leading-[1.3]">{detail}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** A holiday home by a lake at dusk: the wallpaper. */
function Lake() {
  return (
    <svg className="gp-wallpaper" viewBox="0 0 308 670" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="gp-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0c2447" /><stop offset="0.55" stopColor="#2f5f8f" /><stop offset="1" stopColor="#e3a77c" /></linearGradient>
        <linearGradient id="gp-lake" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#b98a75" /><stop offset="0.35" stopColor="#3d6388" /><stop offset="1" stopColor="#0a1d39" /></linearGradient>
      </defs>
      <rect width="308" height="400" fill="url(#gp-sky)" />
      <path d="M0 372c40-26 72-40 108-22s60 6 92-14 72-22 108 4v62H0z" fill="#3b5677" />
      <path d="M0 390l14-16 10 10 12-20 12 18 12-12 16 18 20-8 22 12 34-4 40 4 28-10 14-16 10 14 14-22 12 20 12-14 12 18 14-8v32H0z" fill="#132a45" />
      <rect y="398" width="308" height="272" fill="url(#gp-lake)" />
      <g opacity="0.3" transform="matrix(1 0 0 -0.55 0 625)"><House /></g>
      <path d="M308 392c-60-4-130-2-206 12 60 6 140 6 206 4z" fill="#0d2036" />
      <House />
      <path d="M20 420h70M34 434h40M12 450h64M104 430h62M116 446h50M96 464h84M196 470h70M262 446h40M284 424h22M236 458h38" stroke="#ffd9b8" strokeOpacity="0.55" strokeWidth="1.5" strokeLinecap="round" />
      <Jetty />
    </svg>
  );
}

/** The same lake drawn wide, with calm water and hills on the left for words. Its foot is the panel's own blue. */
export function WideLake() {
  return (
    <svg viewBox="-360 232 672 222" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="wide-sky" gradientUnits="userSpaceOnUse" x1="0" y1="206" x2="0" y2="400"><stop offset="0" stopColor="#0c2447" /><stop offset="0.66" stopColor="#2f5f8f" /><stop offset="1" stopColor="#e3a77c" /></linearGradient>
        <linearGradient id="wide-lake" gradientUnits="userSpaceOnUse" x1="0" y1="398" x2="0" y2="454"><stop offset="0" stopColor="#8d7f83" /><stop offset="0.4" stopColor="#315a84" /><stop offset="1" stopColor="#00306b" /></linearGradient>
      </defs>
      <rect x="-800" y="-400" width="1112" height="606" fill="#0c2447" />
      <rect x="-800" y="206" width="1112" height="194" fill="url(#wide-sky)" />
      <path d="M-800 330h440c40-8 70-34 120-32s74 38 122 44 70-2 118 26l108-18c32-12 60 6 92-14s72-22 108 4l8 3v59H-800z" fill="#2c4a6e" />
      <path d="M-800 366h440l14-20 10 13 13-25 14 22 11-16 15 21 16-11 13 17 18-6 12-17 11 15 15-22 13 21 16 7 15-12 11 14 18 3 12-15 10 11 14-19 13 20 20 7 18-4 14 12 22 2 24-8 20 9 44 4 28-10 14-16 10 14 14-22 12 20 12-14 12 18 14-8h8v32H-800z" fill="#132a45" />
      <rect x="-800" y="398" width="1112" height="456" fill="url(#wide-lake)" />
      <g opacity="0.3" transform="matrix(1 0 0 -0.55 0 625)"><House /></g>
      <path d="M312 392c-60-4-134-2-210 12 60 6 144 6 210 4z" fill="#0d2036" />
      <House />
      <path d="M-20 412h46M20 422h70M104 430h62M284 424h22M-70 424h38" stroke="#ffd9b8" strokeOpacity="0.45" strokeWidth="1.4" strokeLinecap="round" />
      <Jetty />
    </svg>
  );
}

/** The jetty in front of the house, with a rowing boat tied to it. */
function Jetty() {
  return (
    <>
      <path d="M198 404h20l9 38h-38z" fill="#5a4a48" /><path d="M196.5 411h23M194.5 419h27M192.5 427h31M190.5 435h35" stroke="#2c2a33" strokeWidth="1.2" />
      <path d="M224 422l12 5" stroke="#d9cbb8" strokeWidth="0.9" /><path d="M236 439c14 3 32 3 44 0" stroke="#0d2036" strokeOpacity="0.55" strokeWidth="4" strokeLinecap="round" />
      <path d="M233 425q25 7 51-1l-8 14q-17 3-35 0z" fill="#f7f1e8" /><path d="M233 425q25 7 51-1l-2 4q-24 6-47 1z" fill="#9b2d22" /><path d="M250 428l3-3h12l2 3" fill="none" stroke="#7a5a45" strokeWidth="2" />
    </>
  );
}

const RED = '#9b2d22', WHITE = '#f7f1e8', TILES = '#b65c3f', LIT = '#ffd98f';
/** Upright lines from x to end, one every step. */
const boards = (x: number, end: number, y: number, height: number, step = 4.5) =>
  Array.from({ length: Math.floor((end - x) / step) + 1 }, (_, i) => `M${x + i * step} ${y}v${height}`).join('');

/** A Swedish cottage: Falu red boards, white corners and porch, clay tiles, and a pennant on the flagpole. */
function House() {
  const window = (x: number, y: number) => (
    <g key={x}>
      <rect x={x - 2} y={y - 2} width="19" height="28" fill={WHITE} />
      <rect x={x} y={y} width="15" height="24" fill={LIT} />
      <path d={`M${x + 7.5} ${y}v24M${x} ${y + 8}h15M${x} ${y + 16}h15`} stroke={WHITE} strokeWidth="1.5" />
    </g>
  );
  return (
    <g>
      <path d="M113.5 404V250" stroke={WHITE} strokeWidth="1.8" /><circle cx="113.5" cy="249" r="2" fill="#e9c46a" />
      <path d="M114.5 254l36 6.5-36 0z" fill="#3d9bee" /><path d="M114.5 260.5h36l-36 5.5z" fill="#f2c230" />
      {[156, 248].map(x => <g key={x}><rect x={x} y="268" width="13" height="26" fill="#8d4a3b" /><rect x={x - 1.5} y="266" width="16" height="4" fill="#54343a" /></g>)}
      <rect x="130" y="334" width="156" height="65" fill={RED} />
      <path d={boards(134, 284, 336, 63)} stroke="#7d2119" strokeWidth="0.9" />
      <rect x="128" y="398" width="160" height="6" fill="#77747a" />
      <path d="M120 337l12-50h152l12 50z" fill={TILES} />
      <path d="M130 296h156M128 304.5h160M126 313h164M124 321.5h168M122 330h172" stroke="#8f4330" strokeWidth="1.3" />
      <path d="M119 337.5h178" stroke={WHITE} strokeWidth="3" />
      <path d="M132 339v60M284 339v60" stroke={WHITE} strokeWidth="5" />
      {window(141, 353)}{window(164, 353)}{window(237, 353)}{window(260, 353)}
      <path d="M184 340v-30l24-24 24 24v30z" fill={RED} />
      <path d="M188.5 307v32M193 302v37M197.5 298v41M202 293v46M206.5 289v50M211 290v49M215.5 294v45M220 299v40M224.5 303v36M229 308v31" stroke="#7d2119" strokeWidth="0.9" />
      <path d="M179.5 314.5L208 285l28.5 29.5" fill="none" stroke={WHITE} strokeWidth="4.5" strokeLinejoin="round" />
      <rect x="198.5" y="306" width="19" height="22" fill={WHITE} /><rect x="200.5" y="308" width="15" height="18" fill={LIT} /><path d="M208 308v18M200.5 317h15" stroke={WHITE} strokeWidth="1.5" />
      <rect x="190" y="352" width="36" height="47" fill="#6f1f1a" />
      <rect x="200" y="358" width="16" height="41" fill="#2f5f8f" /><rect x="203" y="361" width="10" height="12" fill={LIT} /><path d="M208 361v12" stroke={WHITE} strokeWidth="1.2" />
      <path d="M190 387h9M217 387h9M190 380h9M217 380h9" stroke={WHITE} strokeWidth="1.5" />
      <path d="M190 352v47M226 352v47" stroke={WHITE} strokeWidth="3.5" />
      <path d="M182 354l26-17 26 17z" fill={TILES} stroke={WHITE} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M188 401.5h40" stroke="#96939a" strokeWidth="5" />
    </g>
  );
}
