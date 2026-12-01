// Shared by classic public scripts, the app and the read-only cohort report.
// Only bounded, consent-permitted session context is stored; never tokens or prompts.
(function (root) {
  const VERSION = 'acquisition-v2';
  const TTL_MS = 30 * 60 * 1000;
  const PENDING_KEY = 'habla.acquisition.pendingSignup.v1';
  const AVAILABILITY_KEY = 'habla.acquisition.signupAvailability.v1';
  const ASSIST_KEY = 'habla.acquisition.aiAssist.v1';
  const LANGS = new Set(['en', 'es', 'fr', 'ko', 'de', 'pt', 'it', 'ja', 'zh', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru']);
  const ALIASES = Object.freeze({
    chatgpt: 'chatgpt', 'chatgpt.com': 'chatgpt', 'chat.openai.com': 'chatgpt',
    perplexity: 'perplexity', 'perplexity.ai': 'perplexity',
    gemini: 'gemini', 'gemini.google.com': 'gemini',
    copilot: 'copilot', 'copilot.com': 'copilot', 'copilot.microsoft.com': 'copilot',
    claude: 'claude', 'claude.ai': 'claude', poe: 'poe', 'poe.com': 'poe', doubao: 'doubao', 'doubao.com': 'doubao',
    google: 'google', 'google.com': 'google', 'com.google.android.googlequicksearchbox': 'google', bing: 'bing', 'bing.com': 'bing',
    duckduckgo: 'duckduckgo', 'duckduckgo.com': 'duckduckgo',
    yahoo: 'yahoo', 'search.yahoo.com': 'yahoo', 'mx.search.yahoo.com': 'yahoo', 'es.search.yahoo.com': 'yahoo',
    'fr.search.yahoo.com': 'yahoo', 'de.search.yahoo.com': 'yahoo', 'uk.search.yahoo.com': 'yahoo', 'ca.search.yahoo.com': 'yahoo',
    'br.search.yahoo.com': 'yahoo', 'it.search.yahoo.com': 'yahoo', 'search.yahoo.co.jp': 'yahoo', baidu: 'baidu', 'baidu.com': 'baidu',
    yandex: 'yandex', 'yandex.com': 'yandex', 'yandex.ru': 'yandex',
  });
  const AI = new Set(['chatgpt', 'perplexity', 'gemini', 'copilot', 'claude', 'poe', 'doubao']);
  const SEARCH = new Set(['google', 'bing', 'duckduckgo', 'yahoo', 'baidu', 'yandex']);
  const GOOGLE_SUFFIXES = new Set(['com', 'co.uk', 'com.mx', 'com.br', 'ca', 'de', 'fr', 'es', 'it', 'pt', 'co.jp', 'co.kr', 'co.in', 'com.au', 'co.nz', 'nl', 'pl', 'com.tr', 'co.id', 'ru', 'ae', 'com.sa', 'co.za', 'ie', 'ch', 'at', 'be', 'se', 'no', 'dk', 'fi', 'com.ar', 'cl', 'com.co', 'com.pe', 'com.hk', 'com.tw', 'com.sg', 'com.my', 'co.th', 'com.vn', 'com.ph']);

  function token(value, max = 100) {
    const valueString = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return valueString.length <= max && /^[a-z0-9()._ -]*$/.test(valueString) ? valueString : '';
  }
  function canonicalSource(value) {
    if (value === 'android-app://com.google.android.googlequicksearchbox') return 'google';
    const source = token(value).replace(/^www\./, '');
    if (source.startsWith('google.') && GOOGLE_SUFFIXES.has(source.slice(7))) return 'google';
    return ALIASES[source] || source;
  }
  function classifyAcquisitionSource(rawSource, rawMedium) {
    let source = canonicalSource(rawSource);
    let medium = token(rawMedium, 40);
    if (source === 'hablaya.cloud') source = '(direct)';
    if (source === 'openai' && ['ai-assistant', 'ai_referral'].includes(medium)) source = 'chatgpt';
    if (!medium) medium = AI.has(source) ? 'ai_referral' : SEARCH.has(source) ? 'organic' : source === '(direct)' ? '(none)' : source ? 'referral' : '';
    const channel = AI.has(source) && ['referral', 'ai_referral', 'ai-assistant'].includes(medium) ? 'ai_referral'
      : SEARCH.has(source) && medium === 'organic' ? 'organic_search'
        : source === '(direct)' && medium === '(none)' ? 'direct'
          : !source || source === '(not set)' || source === '(unattributed)' ? 'unknown'
            : medium === 'referral' ? 'referral' : 'campaign';
    return { source, medium, channel, classification_version: VERSION };
  }
  function channelFromContext(context = {}) {
    const explicitSource = token(context.utm_source);
    const explicitMedium = token(context.utm_medium, 40);
    const source = explicitSource || token(context.referrer_host).replace(/^www\./, '') || '(direct)';
    const result = classifyAcquisitionSource(source, explicitMedium);
    // Unknown source-only campaigns must not be silently treated as referrals.
    if (explicitSource && !explicitMedium && !AI.has(result.source) && !SEARCH.has(result.source)) {
      result.medium = 'campaign'; result.channel = 'campaign';
    }
    return result;
  }
  function parseEntry(input, base) {
    try {
      const origin = new URL(base || root.location?.href || 'https://hablaya.cloud/');
      const url = new URL(input, origin);
      if (url.origin !== origin.origin) return null;
      const [route, hashQuery = ''] = url.hash.slice(1).split('?');
      const canonical = ['/', '/index.html'].includes(url.pathname) && url.searchParams.get('entry') === 'onboarding' && ['signup', 'register'].includes(route);
      const legacy = url.pathname === '/app.html' && route === 'onboarding';
      if (!canonical && !legacy) return null;
      const hashParams = new URLSearchParams(hashQuery);
      const params = canonical ? url.searchParams : hashParams;
      const language = (value) => LANGS.has(String(value || '').toLowerCase()) ? String(value).toLowerCase() : '';
      const practice = params.get('practice') || '';
      return { target: language(params.get('target')), lang: language(url.searchParams.get('lang') || hashParams.get('lang')), practice: /^[a-z0-9][a-z0-9-]{0,79}$/.test(practice) ? practice : '' };
    } catch { return null; }
  }
  function denied() {
    return root.navigator?.globalPrivacyControl === true || root.navigator?.doNotTrack === '1';
  }
  function remove(key) { try { root.sessionStorage?.removeItem(key); } catch {} }
  function read(key, now = Date.now()) {
    if (denied()) { remove(key); return null; }
    try {
      const value = JSON.parse(root.sessionStorage?.getItem(key) || 'null');
      if (!value || !Number.isFinite(value.created_at) || !Number.isFinite(value.expires_at) || value.expires_at <= now || value.created_at > now || value.expires_at - value.created_at > TTL_MS) {
        remove(key); return null;
      }
      return value;
    } catch { return null; }
  }
  function write(key, value) { if (!denied()) { try { root.sessionStorage?.setItem(key, JSON.stringify(value)); } catch {} } }
  function ownerKey(owner) {
    let hash = 0x811c9dc5;
    let secondary = 0x9e3779b9;
    for (const character of String(owner || '')) {
      hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193);
      secondary = Math.imul(secondary ^ character.charCodeAt(0), 0x85ebca6b);
    }
    return owner ? `account-${(hash >>> 0).toString(36)}-${(secondary >>> 0).toString(36)}` : '';
  }
  function rememberSignup(event, owner, now = Date.now()) {
    if (denied() || !owner || event?.type !== 'sign_up' || !event.id) return;
    const existing = read(PENDING_KEY, now);
    if (existing?.owner === ownerKey(owner)) return; // Retries do not extend retention.
    write(PENDING_KEY, { owner: ownerKey(owner), event, created_at: now, expires_at: now + TTL_MS });
  }
  function pendingSignup(owner, now = Date.now()) {
    const value = read(PENDING_KEY, now);
    if (value && owner && value.owner !== ownerKey(owner)) { remove(PENDING_KEY); return null; }
    return value && ownerKey(owner) === value.owner && value.event?.type === 'sign_up' ? value.event : null;
  }
  function acknowledgeSignup(id, owner) {
    const value = read(PENDING_KEY);
    if (value?.owner === ownerKey(owner) && value.event?.id === id) remove(PENDING_KEY);
  }
  function pendingSignupAvailability(owner, now = Date.now()) {
    const value = read(AVAILABILITY_KEY, now);
    if (value && value.owner !== ownerKey(owner)) { remove(AVAILABILITY_KEY); return null; }
    return owner && value?.owner === ownerKey(owner) && ['available', 'unavailable'].includes(value.availability)
      ? { version: 1, availability: value.availability } : null;
  }
  function captureSignupAvailability(owner, now = Date.now()) {
    if (denied() || !owner) { remove(AVAILABILITY_KEY); return null; }
    const pending = pendingSignupAvailability(owner, now);
    if (pending) return pending;
    try {
      // An inaccessible/disallowed session is unobserved, not unavailable or denied.
      const storage = root.sessionStorage;
      if (!storage?.getItem || !storage?.setItem) return null;
      const rawContext = storage.getItem('habla.acquisition.v1');
      let context = null;
      try { context = JSON.parse(rawContext || 'null'); } catch {}
      const available = context && Number.isFinite(context.started_at) && context.started_at <= now
        && Number.isFinite(context.expires_at) && context.expires_at > now
        // Landing/app context uses the established sliding inactivity expiry;
        // its original started_at is intentionally retained across navigation.
        && context.expires_at - now <= TTL_MS
        && typeof context.landing_path === 'string' && context.landing_path.startsWith('/');
      const value = { owner: ownerKey(owner), availability: available ? 'available' : 'unavailable', created_at: now, expires_at: now + TTL_MS };
      storage.setItem(AVAILABILITY_KEY, JSON.stringify(value));
      return pendingSignupAvailability(owner, now);
    } catch { return null; }
  }
  function acknowledgeSignupAvailability(owner) {
    const value = read(AVAILABILITY_KEY);
    if (owner && value?.owner === ownerKey(owner)) remove(AVAILABILITY_KEY);
  }
  function signupEvent(meta, owner, now = Date.now()) {
    if (denied() || !owner) return null;
    const pending = pendingSignup(owner, now);
    if (pending) return pending;
    const uuid = root.crypto?.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.floor(Math.random() * 16); return (c === 'x' ? r : (r & 3) | 8).toString(16);
    });
    const event = { id: 'evt_' + uuid, type: 'sign_up', meta, ts: new Date(now).toISOString(), accountScope: ownerKey(owner) };
    rememberSignup(event, owner, now);
    return event;
  }
  function recordAiOutbound(provider, now = Date.now()) {
    const canonical = canonicalSource(provider);
    if (!AI.has(canonical) || denied()) return;
    write(ASSIST_KEY, { provider: canonical, created_at: now, expires_at: now + TTL_MS });
  }
  function aiAssistance(referrer, now = Date.now()) {
    const marker = read(ASSIST_KEY, now);
    const provider = canonicalSource(referrer);
    return marker && marker.provider === provider && AI.has(provider)
      ? { ai_assistance: 'known_return', ai_provider: provider } : {};
  }
  root.HablaAcquisition = Object.freeze({ classifyAcquisitionSource, channelFromContext, parseEntry, signupEvent, rememberSignup, pendingSignup, acknowledgeSignup, captureSignupAvailability, pendingSignupAvailability, acknowledgeSignupAvailability, recordAiOutbound, aiAssistance, matchesSignupOwner: (event, owner) => !!owner && event?.accountScope === ownerKey(owner), clearAiOutbound: () => remove(ASSIST_KEY), clearPendingSignup: () => { remove(PENDING_KEY); remove(AVAILABILITY_KEY); } });
})(typeof window === 'undefined' ? globalThis : window);
