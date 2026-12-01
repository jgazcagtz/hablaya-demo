function validRequiredChecks(requiredChecks) {
  return Array.isArray(requiredChecks)
    && requiredChecks.length > 0
    && requiredChecks.every((check) => typeof check === 'string' && check.length > 0);
}

function reviewIssues(review) {
  return Array.isArray(review?.unresolvedIssues) ? review.unresolvedIssues : null;
}

function checkValuesAvailable(review, requiredChecks) {
  return review?.checks
    && typeof review.checks === 'object'
    && requiredChecks.every((check) => [null, true, false].includes(review.checks[check]));
}

export function cleanAudioApprovalBlocker({
  review,
  requiredChecks,
  competenceAttested,
} = {}) {
  if (competenceAttested !== true) return 'Attest the assigned language competence before using sequential approval.';
  if (!review || typeof review !== 'object') return 'This audio review is unavailable.';
  if (review.listened !== true) return 'Complete playback is required before sequential approval.';
  if (review.status !== 'pending') return 'Sequential approval is available only for a pending recording.';
  if (!validRequiredChecks(requiredChecks) || !checkValuesAvailable(review, requiredChecks)) {
    return 'The listening checks are unavailable or malformed.';
  }
  if (requiredChecks.some((check) => review.checks[check] === false)) {
    return 'A listening check is marked Issue. Use the manual decision controls.';
  }
  const issues = reviewIssues(review);
  if (!issues) return 'The unresolved-issues record is unavailable.';
  if (issues.length) return 'Resolve the recorded listening issues before sequential approval.';
  return '';
}

export function confirmCleanAudioApproval(options = {}) {
  const blocker = cleanAudioApprovalBlocker(options);
  if (blocker) return { ok: false, reason: blocker };
  const { review, requiredChecks } = options;
  for (const check of requiredChecks) review.checks[check] = true;
  review.status = 'approved';
  return { ok: true, reason: '' };
}

export function cleanCurriculumApprovalBlocker({
  review,
  requiredChecks,
  competenceAttested,
} = {}) {
  if (competenceAttested !== true) return 'Attest the assigned language competence before using sequential approval.';
  if (!review || typeof review !== 'object') return 'This curriculum review is unavailable.';
  if (review.decision !== 'pending') return 'Sequential approval is available only for a pending curriculum scope.';
  if (!validRequiredChecks(requiredChecks) || !checkValuesAvailable(review, requiredChecks)) {
    return 'The curriculum checks are unavailable or malformed.';
  }
  if (requiredChecks.some((check) => review.checks[check] === false)) {
    return 'A curriculum check is marked Issue. Use the manual decision controls.';
  }
  const issues = reviewIssues(review);
  if (!issues) return 'The unresolved-issues record is unavailable.';
  if (issues.length) return 'Resolve the recorded curriculum issues before sequential approval.';
  return '';
}

export function confirmCleanCurriculumApproval(options = {}) {
  const blocker = cleanCurriculumApprovalBlocker(options);
  if (blocker) return { ok: false, reason: blocker };
  const { review, requiredChecks } = options;
  for (const check of requiredChecks) review.checks[check] = true;
  review.decision = 'approved';
  return { ok: true, reason: '' };
}

export function restoreReviewSnapshot(review, snapshot) {
  if (!review || typeof review !== 'object' || !snapshot || typeof snapshot !== 'object') return false;
  for (const key of Object.keys(review)) delete review[key];
  Object.assign(review, structuredClone(snapshot));
  return true;
}

export function nextIncompleteReviewId({ items, currentId, isComplete } = {}) {
  if (!Array.isArray(items) || typeof isComplete !== 'function') return null;
  const currentIndex = items.findIndex((item) => item?.id === currentId);
  if (currentIndex < 0) return null;
  const ordered = [
    ...items.slice(currentIndex + 1),
    ...items.slice(0, currentIndex),
  ];
  return ordered.find((item) => item?.id && !isComplete(item))?.id || null;
}
