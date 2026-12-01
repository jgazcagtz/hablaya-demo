import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ANALYTICS_EVENT_TYPES,
  classifyFirebaseAuthError,
  createAnalyticsDeliveryQueue,
  createAnalyticsEventId,
  createScopedAnalyticsMarkerKey,
  isAllowedAnalyticsEvent,
  sanitizeAnalyticsEventId,
  sanitizeCampaignValue,
  sanitizeAnalyticsMeta,
  shouldForwardToGa4,
} from '../lib/analytics-events.js';

const CLIENT_ROOTS = ['script.js', 'app'];

function jsFiles(path) {
  if (path.endsWith('.js')) return [path];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    if (entry.isDirectory()) return jsFiles(child);
    return entry.name.endsWith('.js') ? [child] : [];
  });
}

function clientTrackEventLiterals() {
  const literals = new Set();
  for (const file of CLIENT_ROOTS.flatMap(jsFiles)) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/\btrackEvent\(\s*(['"])([a-zA-Z][a-zA-Z0-9_]*)\1/g)) {
      literals.add(match[2]);
    }
  }
  return [...literals].sort();
}

describe('analytics event registry', () => {
  it('allows every literal client trackEvent call', () => {
    const missing = clientTrackEventLiterals().filter((type) => !isAllowedAnalyticsEvent(type));
    expect(missing).toEqual([]);
  });

  it('includes activation and growth events in the shared contract', () => {
    for (const type of [
      'acquisition_entry',
      'ask_llm_prompt_opened',
      'auth_error',
      'blog_cta_click',
      'chat_turn_start',
      'first_practice_start',
      'learn_hub_cta_click',
      'onboarding_step_view',
      'placement_abandoned',
      'placement_answered',
      'placement_completed',
      'placement_completion_unknown',
      'placement_prompt_shown',
      'placement_prompt_retake_click',
      'placement_prompt_completed',
      'placement_stage_reached',
      'placement_started',
      'public_cta_click',
      'retention_challenge_queued',
      'returning_user_resume',
      'sign_up',
      'signup_start',
      'signup_sync_result',
      'support_claim_failed',
      'web_vital',
    ]) {
      expect(ANALYTICS_EVENT_TYPES).toContain(type);
    }
  });

  it('allows the privacy-safe Learn and Library interaction events', () => {
    for (const type of [
      'learn_lesson_opened',
      'learn_library_collection_changed',
      'learn_library_filter_changed',
      'learn_library_filters_cleared',
      'learn_tab_selected',
    ]) {
      expect(isAllowedAnalyticsEvent(type)).toBe(true);
    }
  });

  it('keeps GA4 forwarding curated', () => {
    expect(shouldForwardToGa4('acquisition_entry')).toBe(true);
    expect(shouldForwardToGa4('public_cta_click')).toBe(true);
    expect(shouldForwardToGa4('sign_up')).toBe(true);
    expect(shouldForwardToGa4('signup_start')).toBe(true);
    expect(shouldForwardToGa4('signup_sync_result')).toBe(true);
    expect(shouldForwardToGa4('auth_error')).toBe(true);
    expect(shouldForwardToGa4('onboarding_plan_generate_success')).toBe(true);
    expect(shouldForwardToGa4('placement_started')).toBe(true);
    expect(shouldForwardToGa4('placement_completed')).toBe(true);
    expect(shouldForwardToGa4('placement_abandoned')).toBe(true);
    expect(shouldForwardToGa4('retention_challenge_queued')).toBe(true);
    expect(shouldForwardToGa4('placement_answered')).toBe(false);
    expect(shouldForwardToGa4('placement_stage_reached')).toBe(false);
    expect(shouldForwardToGa4('home_tip_shown')).toBe(false);
  });

  // WS5: the full revenue funnel reaches GA4 — ask impression at the voice
  // summary, checkout start/completion/abandonment, and the previously
  // GA4-silent claim failure.
  it('forwards the complete revenue funnel to GA4', () => {
    expect(shouldForwardToGa4('voice_summary_donate')).toBe(true);
    expect(shouldForwardToGa4('voice_summary_donate_click')).toBe(true);
    expect(shouldForwardToGa4('checkout_started')).toBe(true);
    expect(shouldForwardToGa4('checkout_completed')).toBe(true);
    expect(shouldForwardToGa4('checkout_abandoned')).toBe(true);
    expect(shouldForwardToGa4('support_claim_failed')).toBe(true);
    expect(isAllowedAnalyticsEvent('voice_summary_donate')).toBe(true);
    expect(isAllowedAnalyticsEvent('checkout_started')).toBe(true);
    expect(isAllowedAnalyticsEvent('checkout_completed')).toBe(true);
    expect(isAllowedAnalyticsEvent('checkout_abandoned')).toBe(true);
  });

  it('sanitizes metadata down to primitive non-PII fields', () => {
    const safe = sanitizeAnalyticsMeta({
      email: 'learner@example.com',
      prompt: 'please talk about my trip',
      message: 'free text',
      writing: 'private learner writing',
      transcript: 'private learner transcript',
      audio: 'private learner audio',
      audioBase64: 'cHJpdmF0ZSBsZWFybmVyIGF1ZGlv',
      nested: { bad: true },
      source_path: '/blog/en/free-ai-conversation-tutor/',
      step: 2,
      goal_count: 3,
      result: true,
    });

    expect(safe).toEqual({
      source_path: '/blog/en/free-ai-conversation-tutor/',
      step: '2',
      goal_count: '3',
      result: 'true',
    });
  });

  it('applies a stricter metadata subset for GA4', () => {
    expect(sanitizeAnalyticsMeta({
      landing_path: '/learn/en/',
      content_type: 'learn_hub',
      content_locale: 'en',
      target_language: 'en',
      referrer_host: 'chatgpt.com',
      source: 'chatgpt',
      medium: 'ai_referral',
      utm_source: 'chatgpt.com',
      utm_content: 'language-recommendation',
      source_path: '/learn/en/',
      lang: 'en',
      debug_flag: 'drop me',
      targetLanguage: 'en',
      flow: 'signup',
      method: 'email',
      status: 'success',
      error_code: 'network',
      profile_created: true,
      email: 'private@example.com',
    }, { forGa4: true })).toEqual({
      landing_path: '/learn/en/',
      content_type: 'learn_hub',
      content_locale: 'en',
      target_language: 'en',
      referrer_host: 'chatgpt.com',
      source: 'chatgpt',
      medium: 'ai_referral',
      utm_source: 'chatgpt.com',
      utm_content: 'language-recommendation',
      source_path: '/learn/en/',
      lang: 'en',
      targetLanguage: 'en',
      flow: 'signup',
      method: 'email',
      status: 'success',
      error_code: 'network',
      profile_created: 'true',
    });
  });

  it('reduces Firebase auth failures to a small non-PII category set', () => {
    expect(classifyFirebaseAuthError('auth/email-already-in-use')).toBe('account_exists');
    expect(classifyFirebaseAuthError('auth/network-request-failed')).toBe('network');
    expect(classifyFirebaseAuthError('auth/account-exists-with-different-credential')).toBe('provider_conflict');
    expect(classifyFirebaseAuthError('private@example.com')).toBe('other');
  });

  it('keeps auth-readiness retries bounded and delivery IDs deduplicated', () => {
    const queue = createAnalyticsDeliveryQueue({ maxSize: 2, maxAttempts: 2, maxAgeMs: 1_000 });
    const first = { id: 'evt_11111111-1111-4111-8111-111111111111', type: 'sign_up', meta: { method: 'email' } };
    const second = { id: 'evt_22222222-2222-4222-8222-222222222222', type: 'sign_up', meta: { method: 'google' } };

    expect(queue.enqueue(first, 1_000)).toBe(true);
    expect(queue.enqueue(first, 1_000)).toBe(false);
    expect(queue.enqueue(second, 1_000)).toBe(true);
    const batch = queue.take(2, 1_000);
    expect(batch.map((event) => event.id)).toEqual([first.id, second.id]);
    expect(queue.enqueue(first, 1_000)).toBe(false);
    expect(queue.retry(batch, 1_100)).toBe(2);
    const retry = queue.take(2, 1_100);
    expect(retry.every((event) => event.attempts === 1)).toBe(true);
    expect(queue.retry(retry, 1_200)).toBe(0);
    expect(queue.size).toBe(0);
    expect(queue.reservedSize).toBe(0);

    const generated = createAnalyticsEventId(1_000, () => 0.25);
    expect(sanitizeAnalyticsEventId(generated)).toBe(generated);
    expect(sanitizeAnalyticsEventId('learner@example.com')).toBe('');
  });

  it('scopes activation markers per account without persisting the raw UID', () => {
    const first = createScopedAnalyticsMarkerKey(
      'habla.activation.firstPracticeStart',
      'firebase-user-alpha',
    );
    const same = createScopedAnalyticsMarkerKey(
      'habla.activation.firstPracticeStart',
      'firebase-user-alpha',
    );
    const second = createScopedAnalyticsMarkerKey(
      'habla.activation.firstPracticeStart',
      'firebase-user-beta',
    );

    expect(first).toBe(same);
    expect(first).not.toBe(second);
    expect(first).toMatch(/^habla\.activation\.firstPracticeStart\.v1\.[a-z0-9]+-[a-z0-9]+$/);
    expect(first).not.toContain('firebase-user-alpha');
    expect(createScopedAnalyticsMarkerKey('habla.activation.firstPracticeStart', '')).toBe('');
  });

  it('accepts campaign slugs while rejecting PII and token-shaped UTM values', () => {
    for (const value of ['chatgpt.com', 'ai_referral', 'summer-2026', 'language recommendation']) {
      expect(sanitizeCampaignValue(value)).toBe(value);
    }
    for (const value of [
      'private@example.com',
      'token_AbCdEf1234567890ZyXw',
      '550e8400-e29b-41d4-a716-446655440000',
      'headerpayload1.signaturetoken2.secretpayload3',
      'campaign?email=private@example.com',
      'A7sD9fG2hJ4kL6mN8pQ1rT3v',
    ]) {
      expect(sanitizeCampaignValue(value)).toBe('');
      expect(sanitizeAnalyticsMeta({ utm_source: value })).toEqual({});
      expect(sanitizeAnalyticsMeta({ utm_source: value }, { forGa4: true })).toEqual({});
    }
  });
});
