let onboardingPromptPending = false;

export function queueOnboardingSupportPrompt() {
  onboardingPromptPending = true;
}

export function consumeOnboardingSupportPrompt() {
  const pending = onboardingPromptPending;
  onboardingPromptPending = false;
  return pending;
}
