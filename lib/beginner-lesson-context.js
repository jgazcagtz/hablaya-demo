import { activityAttemptRef, attemptExpiryMs } from './activity-attempts.js';
import { beginnerTeaching } from './beginner-teaching.js';

export async function resolveBeginnerLessonContext({ uid, language, nativeLanguage, level, courseContext = {}, trustedCourse = null }) {
  // Structured lesson identity comes only from the API's gated course lookup.
  // Raw routes may identify a legacy model, but never provide a V3 topic,
  // kind, phrase, or step when that lookup fails.
  const lessonId = String(trustedCourse?.lessonId || courseContext?.lessonId || '');
  const modelContext = { level, language, nativeLanguage, lessonId,
    ...(trustedCourse ? { topicId: trustedCourse.topicId, lessonKind: trustedCourse.lessonKind } : {}) };
  const fallback = beginnerTeaching(modelContext);
  if (!fallback || (!trustedCourse && !/^(a0-[a-z-]+)-(core|guided|mission|transfer)$/.test(lessonId))) return fallback;
  const id = String(courseContext?.lessonAttemptId || '');
  if (!/^[a-zA-Z0-9._:-]{1,120}$/.test(id)) return fallback;
  let snap;
  try { snap = await activityAttemptRef(uid, language, id).get(); }
  catch { return fallback; } // Keep the taught model available during a transient read failure.
  const attempt = snap.exists ? snap.data() : null;
  if (!attempt || attempt.uid !== uid || attempt.language !== language || attempt.type !== 'lesson'
    || attempt.sourceId !== lessonId || attempt.status !== 'open' || attemptExpiryMs(attempt) <= Date.now()
    || attempt.metadata?.contentRevision !== fallback.revision
    || (trustedCourse && (attempt.metadata?.contentId !== trustedCourse.contentId
      || attempt.metadata?.contentVersion !== trustedCourse.contentVersion))) return fallback;
  const item = (attempt.items || []).find((candidate) => {
    const answer = attempt.answers?.[candidate.id] || {};
    return !answer.correct && !answer.settledByAlternative && (answer.attempts || []).length < 2;
  });
  const step = !item ? 'recall' : ['use', 'recall'].includes(item.scaffoldStage) ? item.scaffoldStage
    : item.responseType === 'audio_recording' ? 'repeat'
      : item.responseType === 'single_choice' ? 'choose' : 'copy';
  return beginnerTeaching({ ...modelContext, step });
}
