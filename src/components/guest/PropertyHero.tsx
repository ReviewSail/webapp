import { useState } from 'react';

type Props = {
  name: string; title: string; photoUrl?: string;
  /** Shorter, for pages where the form matters more than the picture. */
  compact?: boolean;
};

/** The top of a guest page: the property's photo, or a drawn evening when there is none. */
export function PropertyHero({ name, title, photoUrl, compact }: Props) {
  const [failed, setFailed] = useState('');
  const showPhoto = !!photoUrl && failed !== photoUrl;
  return (
    <header className={`relative overflow-hidden rounded-2xl text-white shadow-lg ${compact ? 'aspect-[2/1]' : 'aspect-[3/2]'}`}>
      {showPhoto
        ? <img src={photoUrl} alt={`Photo of ${name}`} onError={() => setFailed(photoUrl)}
            className="absolute inset-0 h-full w-full object-cover" />
        : <StayScene />}
      <div className="guest-scrim absolute inset-0" aria-hidden="true" />
      <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6">
        <h1 className={`text-balance font-semibold tracking-tight ${compact ? 'text-xl min-[360px]:text-2xl' : 'text-2xl min-[360px]:text-3xl'}`}>{title}</h1>
        <p className="mt-1 break-words text-lg text-white/90">{name}</p>
      </div>
    </header>
  );
}

const PINE = 'M0-60 12-38H6L18-17H10L25 8H-25L-10-17H-18L-6-38H-12Z';
const FAR = [[14, 262, 0.7], [48, 254, 0.9], [86, 264, 0.65], [122, 258, 0.8], [176, 266, 0.6], [214, 256, 0.85], [252, 266, 0.65], [296, 260, 0.75], [520, 250, 0.9], [556, 262, 0.7], [592, 254, 0.85]];
const NEAR = [[-4, 300, 1.5], [52, 306, 1.1], [296, 296, 1.15], [534, 298, 1.6], [586, 312, 1.25]];
const STARS = [[54, 46, 1.4], [118, 92, 1], [176, 34, 1.2], [262, 70, 0.9], [338, 30, 1.3], [404, 96, 0.9], [486, 52, 1.1], [552, 104, 1]];

function StayScene() {
  return (
    <svg data-testid="stay-scene" viewBox="0 0 600 400" preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="scene-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0a1c46" />
          <stop offset="0.36" stopColor="#2c4a86" />
          <stop offset="0.54" stopColor="#8a6c90" />
          <stop offset="0.66" stopColor="#f0a877" />
        </linearGradient>
        <radialGradient id="scene-sun">
          <stop offset="0" stopColor="#ffe2ae" stopOpacity="0.9" />
          <stop offset="1" stopColor="#ffe2ae" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="scene-lamp">
          <stop offset="0" stopColor="#ffcf73" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ffcf73" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="scene-ground" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1d3a4c" />
          <stop offset="1" stopColor="#07121f" />
        </linearGradient>
      </defs>

      <rect width="600" height="400" fill="url(#scene-sky)" />
      {STARS.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} fill="#fff" opacity="0.7" />)}
      <ellipse cx="190" cy="252" rx="230" ry="120" fill="url(#scene-sun)" />
      <path d="M0 238C80 206 150 226 230 218S380 196 452 214s112 6 148-4v190H0Z" fill="#4a5684" />
      <g fill="#2d4069">{FAR.map(([x, y, s]) => <path key={x} d={PINE} transform={`translate(${x} ${y}) scale(${s})`} />)}</g>
      <path d="M0 270c96-22 190-2 270-8s88-30 154-30 112 20 176 10v158H0Z" fill="url(#scene-ground)" />
      <g fill="#122844">{NEAR.map(([x, y, s]) => <path key={x} d={PINE} transform={`translate(${x} ${y}) scale(${s})`} />)}</g>

      {/* Up on a rise, clear of the heading that sits along the bottom. */}
      <g transform="translate(424 236) scale(0.78) translate(-424 -290)">
      <ellipse cx="424" cy="262" rx="150" ry="90" fill="url(#scene-lamp)" />
      <path d="M352 232 424 180l72 52v58H352Z" fill="#7a3f33" />
      <path d="M424 180l72 52v58h-72Z" fill="#000" opacity="0.14" />
      <path d="M458 192v-22h14v32Z" fill="#33202a" />
      <path d="M336 240 424 176l88 64-7 9-81-58-81 58Z" fill="#2a1c27" />
      <g fill="#ffd27a">
        <rect x="412" y="206" width="24" height="22" rx="2" />
        <rect x="366" y="246" width="26" height="24" rx="2" />
        <rect x="456" y="246" width="26" height="24" rx="2" />
        <rect x="414" y="252" width="22" height="38" rx="2" />
      </g>
      <path d="M424 206v22M412 217h24M379 246v24M366 258h26M469 246v24M456 258h26" stroke="#7a3f33" strokeWidth="2" />
      <path d="M414 290h22l30 110h-92Z" fill="#ffd27a" opacity="0.13" />
      </g>
    </svg>
  );
}
