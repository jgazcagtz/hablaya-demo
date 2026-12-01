const ICONS = {
  google: {
    viewBox: '0 0 18 18',
    body: `
      <path fill="#4285f4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"/>
      <path fill="#34a853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.72H.94v2.33A9 9 0 0 0 9 18Z"/>
      <path fill="#fbbc05" d="M3.96 10.7A5.41 5.41 0 0 1 3.68 9c0-.59.1-1.16.28-1.7V4.97H.94A9 9 0 0 0 0 9c0 1.45.34 2.82.94 4.03l3.02-2.33Z"/>
      <path fill="#ea4335" d="M9 3.58c1.32 0 2.5.46 3.44 1.35l2.59-2.59A8.68 8.68 0 0 0 9 0 9 9 0 0 0 .94 4.97L3.96 7.3C4.67 5.16 6.66 3.58 9 3.58Z"/>`,
  },
  book: { body: `<path d="M5 4.5h6a3 3 0 0 1 3 3v9.5H8a3 3 0 0 0-3 3V4.5Zm14 0h-6a3 3 0 0 0-3 3v9.5h6a3 3 0 0 1 3 3V4.5Z"/>` },
  calendar: { body: `<path d="M7 3v4M17 3v4M4 9h20M6 5h18v18H6z"/><path d="M10 13h3v3h-3zM16 13h3v3h-3zM10 18h3v3h-3z"/>` },
  plane: { body: `<path d="M4 13 24 5l-8 20-4-9-8-3Z"/><path d="m12 16 5-5"/>` },
  food: { body: `<path d="M8 3v10M12 3v10M6 3v5a4 4 0 0 0 8 0V3M18 3v22M18 12h5a5 5 0 0 0-5-5"/>` },
  film: { body: `<rect x="4" y="5" width="20" height="18" rx="2"/><path d="M8 5v18M20 5v18M4 10h4M4 18h4M20 10h4M20 18h4M8 14h12"/>` },
  briefcase: { body: `<path d="M10 7V5h8v2M5 8h23v16H5zM5 14h23M14 14v3h4v-3"/>` },
  music: { body: `<path d="M11 6v14a3 3 0 1 1-2-2.83V8l12-3v12a3 3 0 1 1-2-2.83V6.5L11 8.5"/>` },
  family: { body: `<circle cx="10" cy="9" r="3"/><circle cx="20" cy="9" r="3"/><path d="M5 24v-2a6 6 0 0 1 12 0v2M15 24v-2a6 6 0 0 1 9-5.2"/>` },
  soccer: { body: `<circle cx="14" cy="14" r="11"/><path d="m14 8 5 4-2 6h-6l-2-6 5-4ZM9 12l-4-2M19 12l4-2M11 18l-2 4M17 18l2 4"/>` },
  cafe: { body: `<path d="M6 9h14v6a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6V9Z"/><path d="M20 11h2a3 3 0 0 1 0 6h-2M9 5c0 1-1 1.2-1 2M14 4c0 1-1 1.2-1 2M18 5c0 1-1 1.2-1 2"/>` },
  market: { body: `<path d="M6 10h22l-2-5H8l-2 5ZM8 10v16h18V10M12 26v-8h6v8M20 15h3"/>` },
  school: { body: `<path d="m4 10 12-6 12 6-12 6-12-6Z"/><path d="M8 13v6c3 3 13 3 16 0v-6"/>` },
  home: { body: `<path d="m4 14 12-10 12 10"/><path d="M8 13v13h8v-7h4v7h8V13"/>` },
  doctor: { body: `<path d="M10 8V5h12v3M6 8h20v18H6z"/><path d="M16 12v10M11 17h10"/>` },
  festival: { body: `<path d="M6 24 12 8l6 16M18 24l6-16 4 16M9 16h15"/><path d="M5 5h4M22 4h5M15 3v4"/>` },
  rain: { body: `<path d="M9 18h14a5 5 0 0 0 0-10 8 8 0 0 0-15 3 4 4 0 0 0 1 7Z"/><path d="m10 22-1 3M16 22l-1 3M22 22l-1 3"/>` },
  sparkles: { body: `<path d="M14 3l2.2 6.2L22 11l-5.8 1.8L14 19l-2.2-6.2L6 11l5.8-1.8L14 3ZM6 18l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3ZM23 3l.8 2.2L26 6l-2.2.8L23 9l-.8-2.2L20 6l2.2-.8L23 3Z"/>` },
  party: { body: `<path d="m7 25 6-18 11 11-17 7Z"/><path d="M14 8c2 4 4 6 8 8M19 4h5M24 8l3-3M8 6 6-3"/>` },
  translate: { body: `<path d="M5 6h12M11 4v2M8 6c1 5 4 8 9 10M16 6c-1 4-4 7-9 10M17 25l5-12 5 12M19 20h5"/>` },
  explain: { body: `<path d="M14 4a8 8 0 0 0-4 15v4h8v-4a8 8 0 0 0-4-15Z"/><path d="M11 25h6M12 11a2 2 0 1 1 3.4 1.4c-.9.8-1.4 1.2-1.4 2.6M14 18h.01"/>` },
  correct: { body: `<path d="M5 23h6l15-15-6-6L5 17v6Z"/><path d="m17 5 6 6M4 27h24"/>` },
  success: { body: `<circle cx="14" cy="14" r="11"/><path d="m9 14 3 3 7-7"/>` },
  error: { body: `<circle cx="14" cy="14" r="11"/><path d="m10 10 8 8M18 10l-8 8"/>` },
  warning: { body: `<path d="M14 4 27 25H1L14 4Z"/><path d="M14 11v7M14 22h.01"/>` },
  fire: { body: `<path d="M15 26c5-2 7-5 7-9 0-4-2-7-5-10 0 3-1 5-3 7 0-4-2-7-5-10 1 6-5 8-5 14 0 4 3 8 9 8Z"/>` },
  globe: { body: `<circle cx="14" cy="14" r="11"/><path d="M3 14h22M14 3a16 16 0 0 1 0 22M14 3a16 16 0 0 0 0 22"/>` },
  language: { body: `<path d="M5 7h11M10 4v3M7 7c1 5 4 8 9 10M15 7c-1 4-4 7-9 10M17 25l4-10 4 10M18.5 21h6"/>` },
  keyboard: { body: `<rect x="3" y="6" width="22" height="16" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M19 10h.01M7 14h.01M11 14h.01M15 14h.01M19 14h.01M7 18h10"/>` },
  microphone: { body: `<rect x="10" y="3" width="8" height="14" rx="4"/><path d="M6 13a8 8 0 0 0 16 0M14 21v4M10 25h8"/>` },
  route: { body: `<circle cx="6" cy="21" r="3"/><circle cx="22" cy="7" r="3"/><path d="M9 21h4a5 5 0 0 0 5-5V7M18 7h1"/>` },
  layers: { body: `<path d="m4 9 10-5 10 5-10 5-10-5ZM4 14l10 5 10-5M4 19l10 5 10-5"/>` },
  close: { body: `<path d="m7 7 14 14M21 7 7 21"/>` },
  fallback: { body: `<circle cx="14" cy="14" r="10"/><path d="M10 14h8M14 10v8"/>` },
};

const TOPIC_ALIASES = {
  weekend_plans: 'calendar',
  travel: 'plane',
  food: 'food',
  movies: 'film',
  work: 'briefcase',
  music: 'music',
  family: 'family',
  sports: 'soccer',
  cafe: 'cafe',
  airport: 'plane',
  market: 'market',
  first_day: 'school',
  family_dinner: 'food',
  roommates: 'home',
  job_interview: 'briefcase',
  doctor_visit: 'doctor',
  street_fair: 'festival',
  rainy_day: 'rain',
  sparkles: 'sparkles',
  party: 'party',
};

const PERSONA_LABELS = {
  sophia: 'S',
  marco: 'M',
  yuki: 'Y',
  lucas: 'L',
  nina: 'N',
};

function escapeText(value) {
  return String(value ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function safeName(name) {
  return String(name || 'fallback').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
}

function badgeBody(text) {
  const label = escapeText(String(text || '?').slice(0, 3).toUpperCase());
  return `
    <rect x="4" y="4" width="24" height="24" rx="8" fill="currentColor" opacity=".14" stroke="none"/>
    <text x="16" y="19" text-anchor="middle" font-size="8.5" font-weight="800" fill="currentColor" stroke="none">${label}</text>`;
}

function resolveIcon(name) {
  const key = safeName(name);
  if (ICONS[key]) return { ...ICONS[key], key };
  if (key.startsWith('language-')) {
    return { key, viewBox: '0 0 32 32', body: badgeBody(key.replace('language-', '')) };
  }
  if (key.startsWith('persona-')) {
    return { key, viewBox: '0 0 32 32', body: badgeBody(PERSONA_LABELS[key.replace('persona-', '')] || 'T') };
  }
  if (key.startsWith('league-')) {
    return { key, viewBox: '0 0 32 32', body: badgeBody(key.replace('league-', '').slice(0, 2)) };
  }
  if (key.startsWith('topic-')) {
    const topic = key.replace('topic-', '');
    const mapped = TOPIC_ALIASES[topic] || 'fallback';
    return { ...ICONS[mapped], key: `topic-${topic}` };
  }
  return { ...ICONS.fallback, key: 'fallback' };
}

export function svgIcon(name, { className = '', size = 20 } = {}) {
  const icon = resolveIcon(name);
  const viewBox = icon.viewBox || '0 0 28 28';
  const classes = ['svg-icon', `svg-icon-${icon.key}`, className].filter(Boolean).join(' ');
  const paintAttrs = icon.key === 'google' ? '' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  return `<svg class="${classes}" width="${size}" height="${size}" viewBox="${viewBox}" ${paintAttrs} aria-hidden="true" focusable="false">${icon.body}</svg>`;
}

export function googleIcon(className = 'google-icon') {
  return svgIcon('google', { className, size: 18 });
}

export function languageIcon(code, className = 'lang-icon') {
  return svgIcon(`language-${code || 'xx'}`, { className, size: 24 });
}

export function personaIcon(id, className = 'persona-icon') {
  return svgIcon(`persona-${id || 'tutor'}`, { className, size: 24 });
}

export function topicIcon(id, className = 'topic-icon') {
  return svgIcon(`topic-${id || 'fallback'}`, { className, size: 24 });
}

export function leagueIcon(id, className = 'league-icon') {
  return svgIcon(`league-${id || 'bronze'}`, { className, size: 24 });
}
