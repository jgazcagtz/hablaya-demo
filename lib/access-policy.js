export const ACCESS_POLICY = Object.freeze({
  version: 3,
  freeTargetLanguageCount: 1,
  allFeaturesIncludedInFreeLanguage: false,
  allAiPracticeFeaturesIncludedInFreeLanguage: true,
  supporterUnlocksAllLanguages: false,
  supporterUnlocksAllAiPracticeLanguages: true,
  initialPlacementFree: true,
  supporterUnlocksPlacementRetakes: true,
  structuredCoursesIncludedInAllLanguages: false,
  supporterMinimumUsdCents: 100,
  supporterPaymentType: 'one_time',
  subscriptions: false,
  trials: false,
});

export function publicAccessPolicy({ supportedLanguages = [], minimumCents = 100, currency = 'usd' } = {}) {
  return {
    ...ACCESS_POLICY,
    supportedLanguageCount: supportedLanguages.length,
    supportedLanguages: [...supportedLanguages],
    supporterMinimumCents: Math.max(ACCESS_POLICY.supporterMinimumUsdCents, Number(minimumCents) || 100),
    supporterCurrency: String(currency || 'usd').toLowerCase(),
  };
}

export const ACCESS_POLICY_COPY = Object.freeze({
  short: 'AI practice and your first placement test are free in one target language. A one-time US$1+ contribution unlocks AI practice in all 16 languages, language switching, and placement retakes. Structured course availability is separate.',
  noSubscription: 'No subscription, trial, or credit card is required for your free language.',
});
