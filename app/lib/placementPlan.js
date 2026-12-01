// Placement retakes update the active language-track level before this helper
// runs. Regenerate with only the track identity so /api/plan preserves goals,
// weekly hours, dialect, and other existing preferences by omission.
export function placementPlanRegenerationRequest(targetLanguage) {
  const language = String(targetLanguage || '').trim();
  if (!language) {
    const error = new Error('target_language_required');
    error.code = 'target_language_required';
    throw error;
  }
  return {
    method: 'POST',
    body: { targetLanguage: language },
    timeoutMs: 60_000,
  };
}

export async function regeneratePlacementPlan(apiClient, targetLanguage) {
  if (typeof apiClient !== 'function') {
    throw new TypeError('api_client_required');
  }
  return apiClient('/api/plan', placementPlanRegenerationRequest(targetLanguage));
}
