import { describe, expect, it } from 'vitest';
import { classifyAcquisitionSource } from '../lib/acquisition-channel.js';
import { createAcquisitionReport, renderAcquisitionReport } from '../scripts/report-acquisition.mjs';
import { reportChannel, reportLandingPath, reportLocale, reportSourceMedium } from '../scripts/lib/acquisition-report-dimensions.mjs';

describe('acquisition export dimension privacy', () => {
  it.each([
    ['google.com.mx', 'organic'], ['chat.openai.com', 'ai-assistant'], ['perplexity.ai', 'referral'],
    ['google', 'cpc'], ['private-customer-123', 'paid_social'], ['private-customer-123', 'referral'],
    ['private-customer-123', 'private-medium-123'], ['(direct)', '(none)'], ['', ''], ['openai', 'referral'],
  ])('keeps channel classification while projecting %s / %s', (source, medium) => {
    const before = classifyAcquisitionSource(source, medium);
    const safe = reportSourceMedium(source, medium);
    expect(classifyAcquisitionSource(safe.source, safe.medium).channel).toBe(before.channel);
    expect(JSON.stringify(safe)).not.toContain('private-');
  });

  // WS4: the registration rollup answers "organic vs direct vs AI-referral vs
  // rest" through the same classifier live sessions use.
  it.each([
    ['google.com.mx', 'organic', 'organic_search'],
    ['(direct)', '(none)', 'direct'],
    ['chat.openai.com', 'ai-assistant', 'ai_referral'],
    ['perplexity.ai', 'referral', 'ai_referral'],
    ['reddit.com', 'referral', 'referral'],
    ['google', 'cpc', 'campaign'],
    ['private-customer-123', 'referral', 'referral'],
    ['', '', 'unknown'],
  ])('maps signup context %s / %s to rollup channel %s', (source, medium, channel) => {
    expect(reportChannel(source, medium)).toBe(channel);
  });

  it('accepts current owned paths and languages but buckets forged page names', () => {
    for (const lang of ['en', 'es', 'fr', 'ko', 'de', 'pt', 'it', 'ja', 'zh', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru']) {
      expect(reportLocale(lang)).toBe(lang);
      expect(reportLandingPath(`/learn/${lang}/`)).toBe(`/learn/${lang}/`);
      expect(reportLandingPath(`/blog/${lang}/ai-speaking-partner/?email=private`)).toBe(`/blog/${lang}/ai-speaking-partner/`);
    }
    expect(reportLandingPath('/blog/en/customer-123/')).toBe('(other page)');
    expect(reportLandingPath('/blog/xx/ai-speaking-partner/')).toBe('(other page)');
    expect(reportLandingPath('/learn/alice/')).toBe('(other page)');
    expect(reportLandingPath('(other page)')).toBe('(other page)');
    expect(reportLocale('alice.smith')).toBe('(not set)');
  });

  it('removes identifying dimension values from both report layers without dropping qualified channels', async () => {
    const createdAt = new Date('2026-09-04T12:00:00Z');
    const qualifiedAt = new Date('2026-09-04T13:00:00Z');
    const metas = {
      'private-user-a': { landing_path: '/learn/en/', source: '5215512345678', medium: 'referral',
        content_locale: 'alice.smith', content_type: 'customer-123', device_category: 'private-device',
        ai_assistance: 'known_return', ai_provider: 'private-provider' },
      'private-user-b': { landing_path: '/blog/en/customer-456/', source: 'google.com.mx', medium: 'organic',
        content_locale: 'en', content_type: 'blog_article', device_category: 'mobile' },
      'private-user-c': { landing_path: '/blog/fr/ai-speaking-partner/?private-query=discarded', source: 'chat.openai.com',
        medium: 'ai-assistant', content_locale: 'fr', content_type: 'blog_article', device_category: 'desktop' },
    };
    const receipt = (uid) => ({ type: 'qualified_practice_v1', policyVersion: 1, qualifiedAt, recordedAt: qualifiedAt,
      targetLanguage: uid === 'private-user-a' ? 'private-target' : uid === 'private-user-b' ? 'en' : 'fr' });
    const firestore = {
      doc: path => ({ path }),
      getAll: async (...refs) => refs.map(({ path }) => {
        const uid = path.split('/')[1];
        const signup = path.endsWith('acquisition_sign_up_v1');
        const first = path.endsWith('first_qualified_practice_v1');
        return { exists: signup || first, createTime: createdAt,
          data: () => signup ? { ts: createdAt, meta: metas[uid] } : receipt(uid) };
      }),
      collection: path => {
        const query = { where: () => query, select: () => query,
          get: async () => ({ docs: [{ data: () => receipt(path.split('/')[1]) }] }) };
        return query;
      },
    };
    const auth = { listUsers: async () => ({ users: Object.keys(metas).map(uid => ({ uid,
      email: `${uid}@example.com`, metadata: { creationTime: createdAt.toISOString() } })) }) };
    const report = await createAcquisitionReport(auth, { days: 1, timeZone: 'UTC',
      now: new Date('2026-09-05T18:00:00Z'), qualifiedSince: new Date('2026-09-04T00:00:00Z'), firestore });
    const exported = JSON.stringify(report) + renderAcquisitionReport(report);
    for (const token of ['5215512345678', 'alice.smith', 'customer-123', 'customer-456', 'private-', '@example.com', 'discarded']) {
      expect(exported).not.toContain(token);
    }
    expect(report.dimensionPolicyVersion).toBe('acquisition-dimensions-v1');
    expect(report.attributedRegistrations).toBe(3);
    expect(report.segments).toEqual(expect.arrayContaining([
      expect.objectContaining({ landingPath: '/learn/en/', source: '(other)', medium: 'referral', contentLocale: '(not set)', aiProvider: '(not set)' }),
      expect.objectContaining({ landingPath: '(other page)', source: 'google', medium: 'organic' }),
      expect.objectContaining({ landingPath: '/blog/fr/ai-speaking-partner/', source: 'chatgpt', medium: 'ai_referral', contentLocale: 'fr' }),
    ]));
    expect(report.qualifiedAcquisition.organicAndAi.qualified24hUsers).toBe(2);
    expect(report.qualifiedAcquisition.allChannels.qualified24hUsers).toBe(3);
    expect(report.qualifiedAcquisition.segments).toEqual(expect.arrayContaining([
      expect.objectContaining({ channel: 'referral', targetLanguage: '(not set)' }),
      expect.objectContaining({ channel: 'organic_search', landingPath: '(other page)', targetLanguage: 'en' }),
      expect.objectContaining({ channel: 'ai_referral', targetLanguage: 'fr' }),
    ]));
  });
});
