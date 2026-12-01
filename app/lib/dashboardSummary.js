function finiteNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function courseCompletionPercent(progress = {}) {
  const coursePercent = finiteNumber(progress?.courseState?.completionPct);
  if (coursePercent !== null) return clampPercent(coursePercent);

  const pathPercent = finiteNumber(progress?.path?.completionPct);
  if (pathPercent === null) return 0;
  return clampPercent(pathPercent <= 1 ? pathPercent * 100 : pathPercent);
}

export function dueCourseReviewCount(progress = {}) {
  const rows = Array.isArray(progress?.courseState?.reviewDue)
    ? progress.courseState.reviewDue
    : [];
  const uniqueTopics = new Set();
  rows.forEach((row, index) => {
    const topicId = typeof row === 'string'
      ? row
      : row?.topicId || row?.chapterId || row?.id;
    uniqueTopics.add(String(topicId || `review-${index}`));
  });
  return uniqueTopics.size;
}
