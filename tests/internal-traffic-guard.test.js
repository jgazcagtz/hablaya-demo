// Regression coverage for the internal-traffic guard.
//
// Symptom this guards: GA4 recorded `127.0.0.1` and a `translate.goog` proxy as
// hostnames on the production property, so local development sessions wrote
// into the real analytics collector and skewed every downstream metric.
//
// Both predicates are extracted from the shipped source and executed, so this
// test fails when the logic changes rather than when a comment moves.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const landing = readFileSync('script.js', 'utf8');
const appAnalytics = readFileSync('app/lib/analytics.js', 'utf8');

function between(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  if (startAt === -1 || endAt === -1) throw new Error(`missing source boundary: ${start} -> ${end}`);
  return source.slice(startAt, endAt);
}

function loadLandingGate(hostname) {
  const source = between(landing, 'function landingInternalTraffic', 'function landingDeviceCategory');
  return new Function('window', `${source}\nreturn landingInternalTraffic;`)({ location: { hostname } });
}

function loadAppGate(hostname) {
  const source = between(appAnalytics, 'function isInternalTrafficHost', 'function scheduleFlush');
  return new Function('location', `${source}\nreturn isInternalTrafficHost;`)({ hostname });
}

describe('internal traffic is excluded from the production collector', () => {
  it('flags every loopback host on the landing page', () => {
    for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '::1', '[::1]', 'app.localhost']) {
      expect(loadLandingGate(host)(), `landing gate should flag ${host}`).toBe(true);
    }
  });

  it('flags every loopback host inside the app shell', () => {
    for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '::1', '[::1]', 'app.localhost']) {
      expect(loadAppGate(host)(), `app gate should flag ${host}`).toBe(true);
    }
  });

  it('never flags a real production or preview host', () => {
    for (const host of ['hablaya.cloud', 'www.hablaya.cloud', 'hablayaia.vercel.app',
      'hablayaia-git-main-jorges-projects.vercel.app', 'hablaya-cloud.translate.goog', '']) {
      expect(loadLandingGate(host)(), `landing gate should allow ${host}`).toBe(false);
      expect(loadAppGate(host)(), `app gate should allow ${host}`).toBe(false);
    }
  });

  it('does not treat a lookalike host as internal', () => {
    // Guards against a naive substring check matching "localhost" anywhere.
    for (const host of ['localhost.example.com', 'notlocalhost', '127.0.0.1.example.com']) {
      expect(loadLandingGate(host)()).toBe(false);
      expect(loadAppGate(host)()).toBe(false);
    }
  });

  it('guards every collector sink on the landing page', () => {
    const gate = between(landing, 'function landingInternalTraffic', 'function landingDeviceCategory');
    expect(gate).toContain('landingInternalTraffic()');

    const trackEvent = between(landing, 'function trackEvent(type, meta)', 'function translateElement');
    expect(trackEvent).toContain('landingInternalTraffic()');
    // The guard must short-circuit before anything is enqueued.
    expect(trackEvent.indexOf('landingInternalTraffic()'))
      .toBeLessThan(trackEvent.indexOf('enqueueLandingServerEvent'));

    const sendGa4 = between(landing, 'function sendLandingGa4', 'async function landingDeliveryQueue');
    expect(sendGa4).toContain('landingInternalTraffic()');

    const gtagLoader = between(landing, 'function loadLandingGtag()', 'function sendLandingGa4');
    expect(gtagLoader).toContain('landingInternalTraffic()');
    // Skipping the guard would let the gtag script load and start collecting.
    expect(gtagLoader.indexOf('landingInternalTraffic()'))
      .toBeLessThan(gtagLoader.indexOf('googletagmanager.com'));
  });

  it('guards the app shell collector and its gtag loader', () => {
    const trackEvent = between(appAnalytics, 'export function trackEvent', 'if (typeof window !== \'undefined\')');
    expect(trackEvent).toContain('isInternalTrafficHost()');
    expect(trackEvent.indexOf('isInternalTrafficHost()'))
      .toBeLessThan(trackEvent.indexOf('enqueueEvent'));

    const loader = between(appAnalytics, 'function scheduleGaLoader()', 'function devWarn');
    expect(loader).toContain('isInternalTrafficHost()');
    expect(loader.indexOf('isInternalTrafficHost()'))
      .toBeLessThan(loader.indexOf('googletagmanager.com'));
  });
});
