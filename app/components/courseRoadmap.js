// Shared learner roadmap presentation.
//
// Preferred input is the additive `/api/progress` summary.courseState contract.
// Older accounts/builds still render from summary.path.curriculum and, on
// Today, the saved plan + lesson-progress map. This keeps rollout additive:
// a missing courseState never turns a previously working path into an empty UI.

import { getLang, t } from '/i18n/index.js';

const TOPIC_STATES = new Set([
  'locked',
  'available',
  'in_progress',
  'current',
  'repair',
  'mastery_ready',
  'review_due',
  'mastered',
]);

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function number(value, fallback = 0) {
  const out = Number(value);
  return Number.isFinite(out) ? out : fallback;
}

function clampPct(value) {
  return Math.max(0, Math.min(100, Math.round(number(value))));
}

function legacyCompletionPct(value) {
  const numeric = number(value);
  return clampPct(numeric >= 0 && numeric <= 1 ? numeric * 100 : numeric);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function topicTitle(topic) {
  return topic?.learnerCopy?.title || topic?.title || topic?.topicId || '';
}

function topicCanDo(topic) {
  return topic?.learnerCopy?.canDo
    || (Array.isArray(topic?.canDo) ? topic.canDo[0] : topic?.canDo)
    || '';
}

function topicCanDos(topic) {
  const values = [
    topic?.learnerCopy?.canDo,
    ...(Array.isArray(topic?.canDo) ? topic.canDo : [topic?.canDo]),
  ];
  return [...new Set(values
    .map((value) => (
      value && typeof value === 'object'
        ? value.text || value.label || value.outcome || ''
        : value
    ))
    .map((value) => String(value || '').trim())
    .filter(Boolean))].slice(0, 3);
}

function normalizedTopic(topic, index = 0) {
  const source = asObject(topic);
  const lessons = asObject(source.lessons);
  const status = TOPIC_STATES.has(source.status)
    ? source.status
    : source.unlocked
      ? 'mastered'
      : number(source.masteryScore) > 0
        ? 'in_progress'
        : index === 0
          ? 'available'
          : 'locked';
  return {
    ...source,
    topicId: String(source.topicId || `topic-${index + 1}`),
    order: number(source.order, index + 1),
    status,
    masteryScore: clampPct(source.masteryScore),
    lessons: {
      completed: Math.max(0, number(lessons.completed)),
      total: Math.max(0, number(lessons.total)),
    },
  };
}

function deriveTopicsFromPlan(plan, lessonProgress = {}) {
  const groups = [];
  const byId = new Map();
  let currentLesson = null;
  let completedLessons = 0;
  let totalLessons = 0;

  asArray(plan?.units).forEach((unit, unitIndex) => {
    asArray(unit?.lessons).forEach((lesson, lessonIndex) => {
      totalLessons += 1;
      const id = String(lesson?.id || `u${unitIndex}l${lessonIndex}`);
      const state = lessonProgress?.[id]?.status || '';
      if (state === 'completed') completedLessons += 1;
      if (!currentLesson && state !== 'completed') {
        currentLesson = {
          id,
          unitIndex,
          lessonIndex,
          unitTitle: unit?.title || '',
          title: lesson?.title || '',
          learnerCopy: lesson?.learnerCopy || lesson?.curriculum?.learnerCopy || null,
          type: lesson?.type || '',
          topicId: lesson?.topicId || lesson?.curriculum?.topicId || '',
          status: state || 'available',
        };
      }

      const curriculum = asObject(lesson?.curriculum);
      const topicId = String(lesson?.topicId || curriculum.topicId || `unit-${unitIndex + 1}`);
      let topic = byId.get(topicId);
      if (!topic) {
        topic = {
          topicId,
          title: curriculum.topicTitle || unit?.title || lesson?.title || '',
          learnerCopy: curriculum.learnerCopy || lesson?.learnerCopy || null,
          level: curriculum.level || plan?.level || '',
          order: groups.length + 1,
          canDo: curriculum.canDo || [],
          skillTargets: curriculum.skillTargets || lesson?.skillTargets || [],
          masteryScore: 0,
          status: 'locked',
          lessons: { completed: 0, total: 0 },
        };
        groups.push(topic);
        byId.set(topicId, topic);
      }
      topic.lessons.total += 1;
      if (state === 'completed') topic.lessons.completed += 1;
    });
  });

  let foundCurrent = false;
  groups.forEach((topic) => {
    const done = topic.lessons.completed;
    const total = topic.lessons.total;
    topic.masteryScore = total ? Math.round((done / total) * 100) : 0;
    if (total > 0 && done >= total) {
      topic.status = 'mastered';
    } else if (!foundCurrent) {
      topic.status = done > 0 ? 'in_progress' : 'available';
      foundCurrent = true;
    }
  });

  return { topics: groups, currentLesson, completedLessons, totalLessons };
}

function legacyCourseState(legacyPath = {}) {
  const path = asObject(legacyPath);
  const curriculum = asObject(path.curriculum || path.path?.curriculum);
  const current = curriculum.currentTopic ? normalizedTopic(curriculum.currentTopic, 0) : null;
  const upcoming = curriculum.upcomingTopic ? normalizedTopic(curriculum.upcomingTopic, 1) : null;
  if (upcoming && upcoming.status === 'available') upcoming.status = 'locked';
  const topics = [current, upcoming].filter(Boolean);
  return {
    status: topics.length ? 'in_progress' : 'no_plan',
    level: current?.level || '',
    completedLessons: Math.max(0, number(path.completedCount)),
    totalLessons: Math.max(0, number(path.total)),
    completionPct: legacyCompletionPct(path.completionPct),
    masteredTopics: topics.filter((topic) => topic.status === 'mastered').length,
    totalTopics: topics.length,
    currentTopicId: current?.topicId || '',
    currentLesson: path.nextLesson || null,
    currentTopic: current,
    nextRequirement: curriculum.nextRepair || current?.repair || null,
    levelReadiness: null,
    reviewDue: [],
    topics,
    source: 'legacy',
  };
}

export function normalizeCourseRoadmap({
  courseState = null,
  legacyPath = null,
  plan = null,
  lessonProgress = {},
} = {}) {
  const source = asObject(courseState);
  const hasCourseState = number(source.schemaVersion) >= 1
    || asArray(source.topics).length > 0
    || source.status === 'no_plan';

  if (hasCourseState) {
    const topics = asArray(source.topics).map(normalizedTopic);
    const currentTopic = source.currentTopic
      ? normalizedTopic(source.currentTopic, Math.max(0, topics.findIndex((topic) => topic.topicId === source.currentTopicId)))
      : topics.find((topic) => topic.topicId === source.currentTopicId)
        || topics.find((topic) => ['available', 'in_progress', 'current', 'repair', 'mastery_ready', 'review_due'].includes(topic.status))
        || null;
    return {
      schemaVersion: number(source.schemaVersion, 1),
      status: source.status || (topics.length ? 'in_progress' : 'no_plan'),
      level: source.level || currentTopic?.level || '',
      completedLessons: Math.max(0, number(source.completedLessons)),
      totalLessons: Math.max(0, number(source.totalLessons)),
      completionPct: clampPct(source.completionPct),
      masteredTopics: Math.max(0, number(source.masteredTopics, topics.filter((topic) => topic.status === 'mastered').length)),
      totalTopics: Math.max(0, number(source.totalTopics, topics.length)),
      currentTopicId: source.currentTopicId || currentTopic?.topicId || '',
      currentLessonId: source.currentLessonId || source.currentLesson?.id || '',
      currentTopic,
      currentLesson: source.currentLesson || null,
      nextRequirement: source.nextRequirement || null,
      levelReadiness: source.levelReadiness || null,
      reviewDue: asArray(source.reviewDue),
      topics,
      source: 'courseState',
    };
  }

  const legacy = legacyCourseState(legacyPath);
  if (legacy.topics.length || !plan) return legacy;

  const derived = deriveTopicsFromPlan(plan, lessonProgress);
  const currentTopic = derived.topics.find((topic) => ['available', 'in_progress'].includes(topic.status)) || null;
  const completionPct = derived.totalLessons
    ? Math.round((derived.completedLessons / derived.totalLessons) * 100)
    : 0;
  return {
    status: derived.totalLessons
      ? derived.completedLessons >= derived.totalLessons ? 'level_complete' : derived.completedLessons ? 'in_progress' : 'not_started'
      : 'no_plan',
    level: plan?.level || currentTopic?.level || '',
    completedLessons: derived.completedLessons,
    totalLessons: derived.totalLessons,
    completionPct,
    masteredTopics: derived.topics.filter((topic) => topic.status === 'mastered').length,
    totalTopics: derived.topics.length,
    currentTopicId: currentTopic?.topicId || '',
    currentLessonId: derived.currentLesson?.id || '',
    currentTopic,
    currentLesson: derived.currentLesson,
    nextRequirement: null,
    levelReadiness: null,
    reviewDue: [],
    topics: derived.topics,
    source: 'plan',
  };
}

function statusLabel(status) {
  const keys = {
    no_plan: ['roadmap.statusNoPlan', 'Build your course'],
    not_started: ['roadmap.statusNotStarted', 'Ready to start'],
    in_progress: ['roadmap.statusInProgress', 'Course in progress'],
    checkpoint_ready: ['roadmap.statusCheckpointReady', 'Band checkpoint ready'],
    level_complete: ['roadmap.statusComplete', 'Level complete'],
  };
  const [key, fallback] = keys[status] || keys.in_progress;
  return t(key) || fallback;
}

function topicStatusLabel(status) {
  const keys = {
    locked: ['roadmap.topicLocked', 'Locked'],
    available: ['roadmap.topicAvailable', 'Ready'],
    in_progress: ['roadmap.topicCurrent', 'Current'],
    current: ['roadmap.topicCurrent', 'Current'],
    repair: ['roadmap.requirementRepair', 'Needs practice'],
    mastery_ready: ['roadmap.requirementMastery', 'Ready for mastery check'],
    review_due: ['roadmap.topicReview', 'Review due'],
    mastered: ['roadmap.topicMastered', 'Mastered'],
  };
  const [key, fallback] = keys[status] || keys.locked;
  return t(key) || fallback;
}

function requirementLabel(requirement = {}) {
  const type = requirement.type || '';
  const labels = {
    mission: ['roadmap.requirementMission', 'Complete the next mission'],
    mastery_check: ['roadmap.requirementMastery', 'Start mastery check'],
    review: ['roadmap.requirementReview', 'Review this topic'],
    review_scheduled: ['roadmap.requirementScheduled', 'Review scheduled'],
    repair: ['roadmap.requirementRepair', 'Practice weak skill'],
    band_checkpoint: ['roadmap.requirementBandCheckpoint', 'Start band checkpoint'],
    band_checkpoint_repair: ['roadmap.requirementBandRepair', 'Retry band checkpoint'],
  };
  const [key, fallback] = labels[type] || ['roadmap.requirementContinue', 'Continue course'];
  return t(key) || fallback;
}

function topicItems(model, compact) {
  const topics = model.topics;
  if (!compact || topics.length <= 4) return topics;
  const currentIndex = Math.max(0, topics.findIndex((topic) => topic.topicId === model.currentTopicId));
  const start = Math.max(0, Math.min(topics.length - 4, currentIndex - 1));
  return topics.slice(start, start + 4);
}

const MISSION_SURFACES = {
  lesson: 'plan',
  talk: 'talk',
  voice: 'talk',
  practice: 'practice',
  games: 'games',
  vocab: 'vocab',
  masteryCheck: 'mastery_check',
};

const MISSION_ICONS = {
  lesson: 'fa-book-open',
  talk: 'fa-comments',
  voice: 'fa-microphone',
  practice: 'fa-puzzle-piece',
  games: 'fa-gamepad',
  vocab: 'fa-brain',
  masteryCheck: 'fa-circle-check',
};

function missionLabel(mission = {}) {
  const key = String(mission.key || '');
  return t(`progress.courseMission.${key}`)
    || mission.label
    || key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (value) => value.toUpperCase());
}

function topicEstimateMinutes(topic = {}) {
  const explicit = number(
    topic.estimatedMinutes
    || topic.durationMinutes
    || topic.timeEstimateMinutes,
  );
  if (explicit > 0) return Math.max(5, Math.round(explicit));
  const lessonTotal = Math.max(1, number(topic.lessons?.total, 4));
  const missionTotal = asArray(topic.missionChecklist)
    .reduce((sum, mission) => sum + Math.max(0, number(mission.required)), 0);
  return Math.max(20, Math.round((lessonTotal * 8) + (missionTotal * 2)));
}

function firestoreDate(value) {
  if (!value) return null;
  if (typeof value?.toDate === 'function') return value.toDate();
  const epoch = number(value?._seconds ?? value?.seconds ?? value);
  const date = new Date(epoch > 0 && epoch < 100000000000 ? epoch * 1000 : epoch);
  return Number.isNaN(date.getTime()) ? null : date;
}

function reviewDetail(topic = {}) {
  const review = asObject(topic.review);
  if (!Object.keys(review).length) return '';
  if (review.repair) return t('mastery.repair.reason') || 'A short repair review is next.';
  if (review.due) return t('course.review_due') || 'Spaced review is due now.';
  const due = firestoreDate(review.dueAt);
  if (due) {
    let date = '';
    try {
      date = new Intl.DateTimeFormat(getLang?.() || undefined, {
        month: 'short',
        day: 'numeric',
      }).format(due);
    } catch {
      date = due.toLocaleDateString();
    }
    return t('roadmap.reviewScheduledFor', { date }) || `Next review: ${date}`;
  }
  return '';
}

function repairDetail(topic = {}) {
  if (topic.status !== 'repair' && !topic.repair) return '';
  const skillId = topic.repair?.skill || topic.weakSkill || '';
  const skill = skillId ? (t(`progress.skill.${skillId}`) || skillId) : '';
  return skill
    ? `${t('home.next.repairCta') || 'Practice repair'}: ${skill}`
    : (t('mastery.repair.reason') || 'A short repair activity will strengthen this topic.');
}

function prerequisiteDetail(topic = {}, model = {}) {
  const ids = asArray(topic.prerequisites).map(String).filter(Boolean);
  if (!ids.length) return t('roadmap.unlockReady') || 'No prerequisite topics.';
  const titles = ids.map((topicId) => {
    const prerequisite = model.topics.find((candidate) => candidate.topicId === topicId);
    return topicTitle(prerequisite) || topicId;
  });
  if (topic.prerequisiteMet) {
    return t('roadmap.unlockComplete') || 'Prerequisites complete.';
  }
  return t('roadmap.unlockAfter', { topics: titles.join(', ') })
    || `Unlocks after ${titles.join(', ')}`;
}

function checkpointDetail(topic = {}) {
  const checkpoint = asObject(topic.checkpoint);
  if (checkpoint.code === 'passed') return t('chat.lesson.checkPassed') || 'Band checkpoint passed';
  if (checkpoint.code === 'ready' || checkpoint.ready) return t('roadmap.requirementMastery') || 'Checkpoint ready';
  const needs = asArray(checkpoint.needs)
    .map((need) => {
      if (need === 'mastery_check') return t('chat.lesson.check') || 'mastery check';
      if (need === 'spaced_review') return t('vocab.subtitle') || 'spaced review';
      if (need === 'mission_checklist') return t('progress.courseMissions') || 'topic missions';
      return String(need || '').replace(/_/g, ' ');
    })
    .filter(Boolean);
  if (needs.length) {
    return `${t('common.next') || 'Next'}: ${needs.join(', ')}`;
  }
  return t('practice.recommendedBody') || 'Keep building evidence for the checkpoint.';
}

export function roadmapTopicAction(topic = {}, model = {}) {
  const active = topic.topicId === model.currentTopicId;
  const authoritative = model.nextRequirement?.topicId === topic.topicId
    ? model.nextRequirement
    : asArray(model.reviewDue).find((review) => review.topicId === topic.topicId) || null;
  const withCourseContext = (requirement) => {
    const lessonId = authoritative?.lessonId
      || topic.lessonAnchorId
      || (active ? model.currentLesson?.id : '')
      || '';
    return {
      ...requirement,
      ...(authoritative || {}),
      topicId: topic.topicId,
      lessonId: authoritative?.lessonId || lessonId || null,
      canDoId: authoritative?.canDoId || (lessonId ? `${topic.topicId}:can-do:1` : null),
      courseRunId: authoritative?.courseRunId || (lessonId ? `course:${topic.topicId}:${lessonId}` : ''),
      source: authoritative?.source || 'course_roadmap',
    };
  };
  if (topic.status === 'locked') {
    return {
      kind: 'locked',
      disabled: true,
      label: t('roadmap.topicLocked') || 'Locked',
      requirement: null,
    };
  }
  if (topic.status === 'review_due') {
    return {
      kind: 'requirement',
      label: t('vocab.startReview') || 'Review now',
      requirement: withCourseContext({ type: 'review', surface: 'vocab' }),
    };
  }
  if (topic.status === 'repair') {
    return {
      kind: 'requirement',
      label: t('home.next.repairCta') || 'Repair now',
      requirement: withCourseContext({
        type: 'repair',
        surface: topic.repair?.surface || 'practice',
        skill: topic.repair?.skill || topic.weakSkill || null,
        repairCode: topic.repair?.code || null,
      }),
    };
  }
  if (topic.status === 'mastery_ready') {
    return {
      kind: 'requirement',
      label: t('roadmap.requirementMastery') || 'Start mastery check',
      requirement: withCourseContext({ type: 'mastery_check', surface: 'mastery_check' }),
    };
  }
  if (topic.status === 'mastered') {
    return {
      kind: 'requirement',
      label: t('roadmap.requirementReview') || 'Review topic',
      requirement: withCourseContext({ type: 'review_scheduled', surface: 'vocab' }),
    };
  }

  const missing = asArray(topic.missionChecklist).find((mission) => !mission.complete);
  if (active && model.currentLesson && (!missing || missing.key === 'lesson')) {
    return {
      kind: 'continue',
      label: t('roadmap.continue') || 'Continue topic',
      requirement: null,
    };
  }
  if (missing) {
    const type = missing.key === 'masteryCheck' ? 'mastery_check' : 'mission';
    return {
      kind: 'requirement',
      label: type === 'mastery_check'
        ? (t('roadmap.requirementMastery') || 'Start mastery check')
        : (t('roadmap.requirementMission') || `Do ${missionLabel(missing)}`),
      requirement: withCourseContext({
        type,
        surface: MISSION_SURFACES[missing.key] || 'practice',
        missionKey: missing.key,
      }),
    };
  }
  return {
    kind: 'requirement',
    label: t('roadmap.continue') || 'Continue topic',
    requirement: withCourseContext({ type: 'mission', surface: 'practice' }),
  };
}

function renderMissionChecklist(topic = {}) {
  const missions = asArray(topic.missionChecklist);
  if (!missions.length) return '';
  return `
    <div class="course-roadmap-topic-section course-roadmap-missions">
      <h3>${escapeHtml(t('progress.courseMissions') || 'Required missions')}</h3>
      <ul aria-label="${escapeHtml(t('progress.courseMissions') || 'Required topic missions')}">
        ${missions.map((mission) => {
          const required = Math.max(1, number(mission.required, 1));
          const done = Math.min(required, Math.max(0, number(mission.done)));
          return `
            <li class="${mission.complete ? 'is-complete' : ''}">
              <i class="fa-solid ${mission.complete ? 'fa-check' : (MISSION_ICONS[mission.key] || 'fa-circle')}" aria-hidden="true"></i>
              <span>${escapeHtml(missionLabel(mission))}</span>
              <strong aria-label="${done}/${required}">${done}/${required}</strong>
            </li>`;
        }).join('')}
      </ul>
    </div>`;
}

function renderTopicDetails(topic, model) {
  const outcomes = topicCanDos(topic);
  const review = reviewDetail(topic);
  const repair = repairDetail(topic);
  const action = roadmapTopicAction(topic, model);
  const title = topicTitle(topic);
  const estimate = topicEstimateMinutes(topic);
  return `
    ${outcomes.length ? `
      <div class="course-roadmap-topic-section course-roadmap-outcomes">
        <h3>${escapeHtml(t('practice.mixed.nextCanDo') || 'Can-do outcomes')}</h3>
        <ul>${outcomes.map((outcome) => `<li>${escapeHtml(outcome)}</li>`).join('')}</ul>
      </div>` : ''}
    ${renderMissionChecklist(topic)}
    <div class="course-roadmap-topic-evidence">
      <span><i class="fa-regular fa-clock" aria-hidden="true"></i>${escapeHtml(t('topicQuest.minutes', { n: estimate }) || `${estimate} min`)}</span>
      <span><i class="fa-solid ${topic.prerequisiteMet === false ? 'fa-lock' : 'fa-lock-open'}" aria-hidden="true"></i>${escapeHtml(prerequisiteDetail(topic, model))}</span>
      <span><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i>${escapeHtml(checkpointDetail(topic))}</span>
      ${review ? `<span class="is-review"><i class="fa-solid fa-rotate" aria-hidden="true"></i>${escapeHtml(review)}</span>` : ''}
      ${repair ? `<span class="is-repair"><i class="fa-solid fa-screwdriver-wrench" aria-hidden="true"></i>${escapeHtml(repair)}</span>` : ''}
    </div>
    <button type="button" class="btn ${action.disabled ? 'btn-ghost' : 'btn-primary'} btn-sm course-roadmap-topic-cta"
            data-roadmap-act="topic" data-topic-id="${escapeHtml(topic.topicId)}"
            aria-label="${escapeHtml(`${action.label}: ${title}`)}" ${action.disabled ? 'disabled' : ''}>
      <span>${escapeHtml(action.label)}</span>
      ${action.disabled ? '<i class="fa-solid fa-lock" aria-hidden="true"></i>' : '<i class="fa-solid fa-arrow-right" aria-hidden="true"></i>'}
    </button>`;
}

function renderLevelReadiness(model, compact = false) {
  const readiness = asObject(model.levelReadiness);
  if (!Object.keys(readiness).length) return '';
  const checkpoint = asObject(readiness.checkpoint);
  const status = checkpoint.status || (readiness.promoted ? 'passed' : 'locked');
  if (compact && !['ready', 'repair', 'passed'].includes(status)) return '';
  const level = readiness.level || model.level || '';
  const title = status === 'repair'
    ? `${level} · ${t('roadmap.requirementBandRepair') || 'Band checkpoint repair'}`
    : status === 'passed'
      ? `${level} · ${t('chat.lesson.checkPassed') || 'Checkpoint passed'}`
      : `${level} · ${t('roadmap.requirementBandCheckpoint') || 'Band checkpoint'}`;
  const body = status === 'repair'
    ? (t('mastery.repair.reason') || 'Repair the weakest skill, then confirm your readiness again.')
    : status === 'passed'
      ? (t('chat.lesson.checkPassed') || 'The level checkpoint is complete.')
      : status === 'ready'
        ? (t('course.mastery_check') || 'All core topics are mastered. Confirm the whole band to advance.')
        : (t('roadmap.requirementContinue') || 'Master the core topics to unlock this checkpoint.');
  const mastered = Math.max(0, number(readiness.coreTopicsMastered));
  const total = Math.max(0, number(readiness.coreTopicCount));
  const score = Number.isFinite(Number(checkpoint.score01))
    ? Math.round(Math.max(0, Math.min(1, Number(checkpoint.score01))) * 100)
    : null;
  return `
    <section class="course-roadmap-level-checkpoint is-${escapeHtml(status)}" aria-label="${escapeHtml(title)}">
      <span class="course-roadmap-level-icon" aria-hidden="true"><i class="fa-solid ${status === 'passed' ? 'fa-award' : status === 'repair' ? 'fa-screwdriver-wrench' : 'fa-flag-checkered'}"></i></span>
      <div>
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(body)}</p>
        <small>${escapeHtml(t('roadmap.topicProgress', { completed: mastered, total }) || `${mastered}/${total} topics`)}${score != null ? ` · ${score}%` : ''}</small>
      </div>
    </section>`;
}

export function renderCourseRoadmap(model, { compact = false } = {}) {
  if (model.status === 'no_plan' && !model.topics.length) {
    return `
      <div class="course-roadmap-empty">
        <i class="fa-solid fa-route" aria-hidden="true"></i>
        <div>
          <h2>${escapeHtml(t('roadmap.emptyTitle') || 'Build your learning roadmap')}</h2>
          <p>${escapeHtml(t('roadmap.emptyBody') || 'Finish setup to unlock a level-by-level course.')}</p>
        </div>
        <a class="btn btn-primary" href="#onboarding">${escapeHtml(t('roadmap.emptyCta') || 'Create my course')}</a>
      </div>`;
  }

  const current = model.currentTopic;
  const currentTitle = topicTitle(current) || t('roadmap.currentFallback') || 'Your current topic';
  const lessonTitle = model.currentLesson?.learnerCopy?.title || model.currentLesson?.title || '';
  const completion = clampPct(model.completionPct);
  const lessonsText = t('roadmap.lessonProgress', {
    completed: model.completedLessons,
    total: model.totalLessons,
  }) || `${model.completedLessons}/${model.totalLessons} lessons`;
  const topicsText = t('roadmap.topicProgress', {
    completed: model.masteredTopics,
    total: model.totalTopics,
  }) || `${model.masteredTopics}/${model.totalTopics} topics`;

  return `
    <div class="course-roadmap-summary">
      <div class="course-roadmap-copy">
        <span class="course-roadmap-eyebrow"><i class="fa-solid fa-route" aria-hidden="true"></i>${escapeHtml(t('roadmap.eyebrow') || 'Your course')}</span>
        <h2>${escapeHtml(currentTitle)}</h2>
        ${topicCanDo(current) ? `<p>${escapeHtml(topicCanDo(current))}</p>` : ''}
      </div>
      <span class="course-roadmap-status" data-status="${escapeHtml(model.status)}">${escapeHtml(statusLabel(model.status))}</span>
    </div>
    <div class="course-roadmap-meter" role="progressbar"
         aria-label="${escapeHtml(t('roadmap.progressLabel') || 'Course completion')}"
         aria-valuemin="0" aria-valuemax="100" aria-valuenow="${completion}">
      <span style="transform:scaleX(${(completion / 100).toFixed(3)})"></span>
    </div>
    <div class="course-roadmap-stats">
      <span><strong>${escapeHtml(`${completion}%`)}</strong>${escapeHtml(t('roadmap.complete') || 'complete')}</span>
      <span aria-label="${escapeHtml(lessonsText)}"><strong>${escapeHtml(`${model.completedLessons}/${model.totalLessons}`)}</strong>${escapeHtml(t('roadmap.lessons') || 'Lessons')}</span>
      <span aria-label="${escapeHtml(topicsText)}"><strong>${escapeHtml(`${model.masteredTopics}/${model.totalTopics}`)}</strong>${escapeHtml(t('roadmap.topics') || 'Topics')}</span>
    </div>
    ${renderLevelReadiness(model, compact)}
    <ol class="course-roadmap-topics" aria-label="${escapeHtml(t('roadmap.topicList') || 'Course topics')}">
      ${topicItems(model, compact).map((topic) => {
        const active = topic.topicId === model.currentTopicId;
        return `
          <li class="course-roadmap-topic is-${escapeHtml(topic.status)}" ${active ? 'data-roadmap-current tabindex="-1" aria-current="step"' : ''}>
            <span class="course-roadmap-topic-marker" aria-hidden="true"><i class="fa-solid ${topic.status === 'mastered' ? 'fa-check' : topic.status === 'locked' ? 'fa-lock' : topic.status === 'review_due' ? 'fa-rotate' : 'fa-circle'}"></i></span>
            <span class="course-roadmap-topic-copy">
              <strong>${escapeHtml(topicTitle(topic))}</strong>
              <small>${escapeHtml(topicStatusLabel(topic.status))}${topic.lessons.total ? ` · ${topic.lessons.completed}/${topic.lessons.total}` : ''}</small>
              ${compact ? '' : renderTopicDetails(topic, model)}
            </span>
          </li>`;
      }).join('')}
    </ol>
    <div class="course-roadmap-actions">
      ${model.currentLesson ? `
        <button type="button" class="btn btn-primary" data-roadmap-act="continue">
          <i class="fa-solid fa-play" aria-hidden="true"></i>
          <span>${escapeHtml(lessonTitle ? (t('roadmap.continueLesson', { lesson: lessonTitle }) || `Continue ${lessonTitle}`) : (t('roadmap.continue') || 'Continue course'))}</span>
        </button>` : ''}
      ${model.nextRequirement ? `
        <button type="button" class="btn btn-ghost" data-roadmap-act="requirement">
          <i class="fa-solid ${String(model.nextRequirement.type || '').startsWith('band_checkpoint') ? 'fa-flag-checkered' : 'fa-bullseye'}" aria-hidden="true"></i>
          <span>${escapeHtml(requirementLabel(model.nextRequirement))}</span>
        </button>` : ''}
      ${compact ? `
        <button type="button" class="btn btn-ghost" data-roadmap-act="open">
          <i class="fa-solid fa-map" aria-hidden="true"></i>
          <span>${escapeHtml(t('roadmap.viewFull') || 'View full roadmap')}</span>
        </button>` : ''}
    </div>`;
}

export function createCourseRoadmap(options = {}) {
  const root = document.createElement('div');
  root.className = `course-roadmap${options.compact ? ' is-compact' : ''}`;
  root.dataset.courseRoadmap = '';
  let currentOptions = { ...options };
  let model = normalizeCourseRoadmap(currentOptions);

  function paint() {
    model = normalizeCourseRoadmap(currentOptions);
    root.innerHTML = renderCourseRoadmap(model, currentOptions);
    root.dataset.roadmapSource = model.source || 'none';
    root.dataset.roadmapStatus = model.status || 'no_plan';
  }

  root.addEventListener('click', (event) => {
    const action = event.target.closest('[data-roadmap-act]')?.dataset.roadmapAct;
    if (action === 'continue') currentOptions.onContinue?.(model.currentLesson, model);
    if (action === 'requirement') currentOptions.onRequirement?.(model.nextRequirement, model);
    if (action === 'open') currentOptions.onOpen?.(model);
    if (action === 'topic') {
      const topicId = event.target.closest('[data-topic-id]')?.dataset.topicId;
      const topic = model.topics.find((candidate) => candidate.topicId === topicId);
      if (!topic) return;
      const topicAction = roadmapTopicAction(topic, model);
      if (topicAction.disabled) return;
      if (topicAction.kind === 'continue') {
        currentOptions.onContinue?.(model.currentLesson, model, topic);
        return;
      }
      if (currentOptions.onTopicAction) {
        currentOptions.onTopicAction(topic, topicAction.requirement, model);
        return;
      }
      currentOptions.onRequirement?.(topicAction.requirement, model, topic);
    }
  });

  paint();

  return {
    el: root,
    get model() { return model; },
    update(next = {}) {
      currentOptions = { ...currentOptions, ...next };
      root.classList.toggle('is-compact', currentOptions.compact === true);
      paint();
    },
    focusCurrent({ scroll = true } = {}) {
      const target = root.querySelector('[data-roadmap-current]') || root;
      if (target === root) root.setAttribute('tabindex', '-1');
      try { target.focus({ preventScroll: true }); } catch { target.focus?.(); }
      if (scroll) {
        const reduced = document.documentElement.dataset.motion === 'reduced'
          || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        target.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
      }
    },
  };
}
