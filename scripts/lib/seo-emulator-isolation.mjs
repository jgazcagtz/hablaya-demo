// This policy applies only to the loopback, demo-Firebase QA proxy. Keep the
// built application and its consent-aware /api/track behavior unchanged.
const ANALYTICS_HOST = /(?:^|\.)(?:googletagmanager\.com|google-analytics\.com|analytics\.google\.com)$/i;
const LOOPBACK_HTTP = ['http://127.0.0.1:*', 'http://localhost:*'];
const LOOPBACK_WS = ['ws://127.0.0.1:*', 'ws://localhost:*'];

function isAnalyticsSource(source) {
  try { return ANALYTICS_HOST.test(new URL(source.replace('://*.', '://')).hostname); }
  catch { return false; }
}

export function seoEmulatorIsolationPolicy(productionPolicy) {
  if (!productionPolicy) throw new Error('Production CSP is required for isolated QA');
  const directives = String(productionPolicy).split(';').map(value => value.trim()).filter(Boolean)
    .map(value => value.split(/\s+/)).filter(([name]) => name !== 'upgrade-insecure-requests');
  for (const directive of directives) {
    const [name, ...sources] = directive;
    directive.splice(1, directive.length, ...sources.filter(source => !isAnalyticsSource(source)));
    if (['script-src', 'connect-src', 'frame-src'].includes(name)) directive.push(...LOOPBACK_HTTP);
    if (name === 'connect-src') directive.push(...LOOPBACK_WS);
    // A future broad production allowlist must not silently re-enable GA in QA.
    if (['script-src', 'connect-src'].includes(name)
      && directive.some(source => ['*', 'https:', 'http:'].includes(source))) {
      throw new Error('QA analytics isolation requires explicit CSP hosts');
    }
  }
  if (!directives.some(([name]) => name === 'script-src') || !directives.some(([name]) => name === 'connect-src')) {
    throw new Error('QA analytics isolation requires script and connection policies');
  }
  return directives.map(parts => [...new Set(parts)].join(' ')).join('; ');
}
