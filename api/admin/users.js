// Node runtime - master admin dashboard API.
//
// Reads Firebase Auth + Firestore student records and exposes carefully scoped
// admin actions. Every path requires a Firebase ID token whose email is in
// HABLAYA_ADMIN_EMAILS; optionally set HABLAYA_ADMIN_REQUIRE_CLAIM=1 and use
// scripts/provision-admin-user.mjs to require the custom admin claim too.

import { requireUser, corsHeaders, jsonResponse, handleError, AuthError } from '../../lib/auth-node.js';
import { db, adminAuth } from '../../lib/firebase-admin.js';
import { adminAccessDeniedReason, assertAdminUid } from '../../lib/admin.js';
import { consumeIPSafe, IPRateLimitError } from '../../lib/ratelimit-ip.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../../lib/http.js';
import { FieldValue } from 'firebase-admin/firestore';
import { ALLOWED_LANGS } from '../../lib/languages.js';
import { sanitizeSupporterStatus } from '../../lib/support.js';
import { trackCollectionPath, trackDocPath, trackSubdocPath } from '../../lib/languageTracks.js';
import { HABLAYA_LEVELS } from '../../lib/levels.js';
import { attachCurriculumToPlan } from '../../lib/curriculum.js';
import { summarizeCurriculumProgress } from '../../lib/curriculumProgress.js';

const LIST_LIMIT_DEFAULT = 50;
const LIST_LIMIT_MAX = 100;
const SEARCH_SCAN_LIMIT = 1000;
const LEVELS = new Set(HABLAYA_LEVELS);
const ALLOWED_SORTS = new Set(['attention', 'xp', 'activity', 'signup', 'name']);
const ALLOWED_DIRECTIONS = new Set(['asc', 'desc']);
const STATUS_LIST = new Set(['active', 'onboarding', 'inactive', 'disabled', 'supporter', 'errors']);
const ATTENTION_BUCKETS = {
  needs_profile: 'needs-profile',
  needs_language: 'needs-language',
  needs_level: 'needs-level',
  needs_plan: 'needs-plan',
  ready_inactive: 'ready-inactive',
  active: 'active',
  disabled: 'disabled',
  errors: 'errors',
  data_warning: 'errors',
  warnings: 'warnings',
};
const ATTENTION_BUCKET_PRIORITIES = [
  'errors',
  'disabled',
  'needs-profile',
  'needs-language',
  'needs-level',
  'needs-plan',
  'ready-inactive',
  'active',
];
const ATTENTION_SORT_SCORE = {
  'errors': 140,
  'disabled': 130,
  'needs-profile': 120,
  'needs-language': 110,
  'needs-level': 100,
  'needs-plan': 90,
  'ready-inactive': 70,
  'active': 20,
  warnings: 60,
};
const USER_SUBCOLLECTIONS = [
  'conversations',
  'plan',
  'progress',
  'lessonProgress',
  'vocab',
  'wordsLearned',
  'placementSessions',
  'placements',
  'badges',
  'devices',
  'voice2Sessions',
  'dailyXp',
  'events',
  'curriculumProgress',
];
const APP_COUNT_COLLECTIONS = [
  { id: 'users', label: 'User profiles' },
  { id: 'admin_audit_logs', label: 'Admin actions' },
  { id: 'pending_persists', label: 'Pending persists' },
  { id: 'persist_failures', label: 'Persist failures' },
  { id: 'dataExportJobs', label: 'Data export jobs' },
  { id: 'privacyDeletionJobs', label: 'Privacy deletion jobs' },
  { id: 'opsEvents', label: 'Operational events' },
];
const APP_COUNT_GROUPS = [
  { id: 'conversations', label: 'Conversations' },
  { id: 'lessonProgress', label: 'Lesson records' },
  { id: 'vocab', label: 'Vocab cards' },
  { id: 'placementSessions', label: 'Placement sessions' },
  { id: 'placements', label: 'Placement results' },
  { id: 'badges', label: 'Badges' },
  { id: 'events', label: 'Activity events' },
  { id: 'dailyXp', label: 'Daily XP records' },
  { id: 'curriculumProgress', label: 'Curriculum progress' },
  { id: 'devices', label: 'Push devices' },
  { id: 'voice2Sessions', label: 'Voice sessions' },
];
const API_SURFACES = [
  { name: 'Identity', endpoints: ['/api/config', '/api/me', '/api/post-signin', '/api/delete-account', '/api/data-export'] },
  { name: 'Learning plan', endpoints: ['/api/plan', '/api/lessons', '/api/progress', '/api/gamification'] },
  { name: 'Tutor chat', endpoints: ['/api/chat', '/api/conversations', '/api/explain', '/api/translate'] },
  { name: 'Voice', endpoints: ['/api/stt', '/api/tts', '/api/pronunciation', '/api/karaoke'] },
  { name: 'Practice', endpoints: ['/api/drills', '/api/vocab', '/api/story', '/api/cafe'] },
  { name: 'Placement', endpoints: ['/api/placement/start', '/api/placement/answer', '/api/placement/complete', '/api/placement/cleanup'] },
  { name: 'Support and ops', endpoints: ['/api/support/claim', '/api/push/register', '/api/track', '/api/health', '/api/admin/users', '/api/admin-diag'] },
];
const TRACK_SCOPED_SUBCOLLECTIONS = new Set([
  'conversations',
  'plan',
  'progress',
  'lessonProgress',
  'vocab',
  'wordsLearned',
  'placementSessions',
  'placements',
  'badges',
  'dailyXp',
  'curriculumProgress',
]);

function clamp(n, min, max, fallback) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, Math.round(v)));
}

function normalizeSort(value) {
  const sort = String(value || '').trim().toLowerCase();
  return ALLOWED_SORTS.has(sort) ? sort : 'attention';
}

function normalizeDirection(value) {
  const direction = String(value || '').trim().toLowerCase();
  return ALLOWED_DIRECTIONS.has(direction) ? direction : 'desc';
}

function normalizeStatus(value) {
  const status = String(value || '').trim().toLowerCase();
  return STATUS_LIST.has(status) ? status : '';
}

function primaryAttentionBucket(userHealth = []) {
  const health = new Set(userHealth || []);
  for (const bucket of ATTENTION_BUCKET_PRIORITIES) {
    const marker = Object.entries(ATTENTION_BUCKETS).find(([, value]) => value === bucket)?.[0];
    if (marker && health.has(marker)) return bucket;
    if (bucket === 'errors' && health.has('data_warning')) return bucket;
    if (bucket === 'disabled' && health.has('disabled')) return bucket;
    if (bucket === 'active' && health.has('active')) return bucket;
  }
  if (health.size) return 'warnings';
  return 'warnings';
}

function attentionSortScore(user = {}) {
  const bucket = user.attentionBucket || primaryAttentionBucket(user.health);
  let score = ATTENTION_SORT_SCORE[bucket] || 0;
  score += Math.min(10, new Set(user.health || []).size);
  return score;
}

function sortUsers(users, sort, direction) {
  const dir = direction === 'asc' ? 1 : -1;
  const aToNum = (value) => Number(value || 0);
  return users.slice().sort((left, right) => {
    const a = left || {};
    const b = right || {};
    let diff = 0;
    if (sort === 'xp') {
      diff = aToNum(a.progress?.xp) - aToNum(b.progress?.xp);
    } else if (sort === 'activity') {
      diff = (toMillis(a.lastActivityAt) || 0) - (toMillis(b.lastActivityAt) || 0);
    } else if (sort === 'signup') {
      diff = aToNum(a.signup?.percent) - aToNum(b.signup?.percent);
    } else if (sort === 'name') {
      const aName = String(a.displayName || a.email || a.uid || '').toLowerCase();
      const bName = String(b.displayName || b.email || b.uid || '').toLowerCase();
      diff = aName.localeCompare(bName);
    } else {
      diff = attentionSortScore(a) - attentionSortScore(b);
    }
    if (diff !== 0) return diff * dir;
    const aFallback = String(a.signup?.label || ' ').localeCompare(String(b.signup?.label || ' '));
    return aFallback * dir;
  });
}

function toIso(v) {
  if (!v) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return new Date(v).toISOString();
  if (typeof v.toDate === 'function') {
    try { return v.toDate().toISOString(); } catch { return null; }
  }
  if (typeof v.toMillis === 'function') {
    try { return new Date(v.toMillis()).toISOString(); } catch { return null; }
  }
  return null;
}

async function readDocResult(path) {
  try {
    const snap = await db().doc(path).get();
    return { path, data: cleanDocData(snap), error: null };
  } catch (err) {
    return {
      path,
      data: null,
      error: {
        path,
        code: err?.code || null,
        message: err?.message || String(err),
      },
    };
  }
}

async function readCurriculumRows(uid, language) {
  if (!language) return [];
  try {
    const snap = await db().collection(trackCollectionPath(uid, language, 'curriculumProgress')).get();
    return (snap.docs || []).map((doc) => ({
      id: doc.id,
      topicId: doc.id,
      ...serializeValue(doc.data() || {}),
    }));
  } catch {
    return [];
  }
}

function pickCurriculumSummary(plan, rows = []) {
  const enrichedPlan = plan ? attachCurriculumToPlan(plan, { level: plan.level }) : null;
  const summary = summarizeCurriculumProgress(rows, enrichedPlan);
  return {
    curriculumVersion: summary.curriculumVersion,
    currentTopic: summary.currentTopic ? {
      topicId: summary.currentTopic.topicId,
      title: summary.currentTopic.title,
      masteryScore: summary.currentTopic.masteryScore,
      weakSkill: summary.currentTopic.weakSkill,
      repair: summary.currentTopic.repair,
    } : null,
    stuckTopics: summary.stuckTopics.slice(0, 5).map((topic) => ({
      topicId: topic.topicId,
      title: topic.title,
      masteryScore: topic.masteryScore,
      weakSkill: topic.weakSkill,
      repair: topic.repair,
    })),
    weakSkill: summary.weakSkill || null,
    nextRepair: summary.nextRepair || null,
    topicCount: summary.topics.length,
  };
}

function collectReadErrors(...results) {
  return results
    .filter(Boolean)
    .map((item) => item.error)
    .filter(Boolean);
}

function toMillis(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof v.toMillis === 'function') {
    try { return v.toMillis(); } catch { return 0; }
  }
  if (typeof v.toDate === 'function') {
    try { return v.toDate().getTime(); } catch { return 0; }
  }
  return 0;
}

function serializeValue(v) {
  if (v == null) return v;
  if (typeof v?.toDate === 'function') return toIso(v);
  if (Array.isArray(v)) return v.map(serializeValue);
  if (typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = serializeValue(val);
    return out;
  }
  return v;
}

function cleanDocData(snap) {
  return snap?.exists ? serializeValue(snap.data() || {}) : null;
}

function isAllowedLanguage(code) {
  return typeof code === 'string' && ALLOWED_LANGS.includes(code);
}

function activeTrackLanguage(profile = {}) {
  return [profile?.activeTargetLanguage, profile?.targetLanguage]
    .find((code) => isAllowedLanguage(code)) || null;
}

function compactAdminTrack(code, track = {}) {
  if (!code && !track?.targetLanguage) return null;
  return {
    targetLanguage: isAllowedLanguage(track.targetLanguage) ? track.targetLanguage : code,
    nativeLanguage: isAllowedLanguage(track.nativeLanguage) ? track.nativeLanguage : null,
    cefrLevel: LEVELS.has(track.cefrLevel) ? track.cefrLevel : null,
    cefrSource: track.cefrSource || null,
    updatedAt: toIso(track.updatedAt),
  };
}

function authSummary(record) {
  if (!record) return null;
  return {
    uid: record.uid,
    email: record.email || null,
    displayName: record.displayName || null,
    photoURL: record.photoURL || null,
    disabled: !!record.disabled,
    emailVerified: !!record.emailVerified,
    providers: (record.providerData || []).map((p) => p.providerId).filter(Boolean),
    createdAt: toIso(record.metadata?.creationTime),
    lastSignInAt: toIso(record.metadata?.lastSignInTime),
    lastRefreshAt: toIso(record.metadata?.lastRefreshTime),
    customClaims: record.customClaims || null,
  };
}

function pickPlanSummary(plan) {
  if (!plan) return { exists: false };
  return {
    exists: true,
    title: plan.title || null,
    curriculumVersion: plan.curriculumVersion || null,
    schemaVersion: plan.schemaVersion || null,
    targetLanguage: plan.targetLanguage || null,
    nativeLanguage: plan.nativeLanguage || null,
    level: plan.level || null,
    provider: plan.provider || null,
    model: plan.model || null,
    generatedAt: toIso(plan.generatedAt),
    staleAt: toIso(plan.staleAt),
    placementStartPoint: plan.placementBridge?.startTopicId || null,
    placementExplanation: plan.placementBridge?.explanation || null,
    weeklyHours: plan.weeklySyllabus?.hoursPerWeek || plan.hoursPerWeek || null,
    unitCount: Array.isArray(plan.units) ? plan.units.length : 0,
    lessonCount: Array.isArray(plan.units)
      ? plan.units.reduce((sum, u) => sum + (Array.isArray(u.lessons) ? u.lessons.length : 0), 0)
      : 0,
  };
}

function pickProgressSummary(progress) {
  const d = progress || {};
  return {
    xp: d.xp || 0,
    level: d.level || null,
    streak: d.streak || 0,
    dailyXp: d.dailyXp || 0,
    dailyGoalXp: d.dailyGoalXp || 50,
    wordsLearned: d.wordsLearned || 0,
    sessions: d.sessions || 0,
    chatTurns: d.chatTurns || 0,
    voiceTurns: d.voiceTurns || 0,
    lessonsCompleted: d.lessonsCompleted || 0,
    hoursThisWeek: d.hoursThisWeek || 0,
    hoursTotal: d.hoursTotal || 0,
    lastActiveDay: d.lastActiveDay || null,
    updatedAt: toIso(d.updatedAt),
  };
}

function signupProgress({ profile, progress, plan, auth }) {
  const steps = [
    { id: 'account', label: 'Account', done: !!(auth?.createdAt || profile?.createdAt) },
    { id: 'profile', label: 'Profile', done: !!profile },
    { id: 'languages', label: 'Languages', done: !!(profile?.nativeLanguage && profile?.targetLanguage) },
    { id: 'level', label: 'Level', done: !!profile?.cefrLevel },
    { id: 'plan', label: 'Plan', done: !!plan },
    {
      id: 'activity',
      label: 'First activity',
      done: !!(
        (progress?.xp || 0) > 0
        || (progress?.chatTurns || 0) > 0
        || (progress?.voiceTurns || 0) > 0
        || (progress?.lessonsCompleted || 0) > 0
        || progress?.updatedAt
      ),
    },
  ];
  const completed = steps.filter((s) => s.done).length;
  let label = 'Signed up';
  if (!steps[1].done) label = 'Needs profile sync';
  else if (!steps[2].done) label = 'Needs onboarding';
  else if (!steps[3].done) label = 'Needs level';
  else if (!steps[4].done) label = 'Needs plan';
  else if (!steps[5].done) label = 'Ready, inactive';
  else label = 'Active';
  return {
    label,
    completed,
    total: steps.length,
    percent: Math.round((completed / steps.length) * 100),
    steps,
  };
}

function studentHealth({ profile, progress, plan, auth, supporter, readErrors = [] }) {
  const health = [];
  const healthReasons = [];
  const signup = signupProgress({ profile, progress, plan, auth });
  if (auth?.disabled) {
    health.push('disabled');
    healthReasons.push('Account is disabled in Firebase Auth.');
  }
  if (!profile) {
    health.push('needs_profile');
    healthReasons.push('Missing Firestore profile document.');
  } else {
    if (!profile.nativeLanguage || !profile.targetLanguage) {
      health.push('needs_language');
      healthReasons.push('Native or target language is missing.');
    }
    if (!profile.cefrLevel) {
      health.push('needs_level');
      healthReasons.push('CEFR level is missing.');
    }
  }
  if (!plan) {
    health.push('needs_plan');
    healthReasons.push('Learning plan is missing.');
  }
  if (signup.label === 'Ready, inactive') {
    health.push('ready_inactive');
    healthReasons.push('Signup is complete but no learning activity has started.');
  }
  if (signup.label === 'Active') {
    health.push('active');
    healthReasons.push('Learner has completed setup and has activity.');
  }
  if (supporter?.active) {
    health.push('supporter');
    healthReasons.push('Learner has active supporter status.');
  }
  if (auth?.error || readErrors?.length) {
    health.push('data_warning');
    healthReasons.push('One or more admin data reads returned an error.');
  }
  if (readErrors?.length) {
    const errorSummary = readErrors
      .slice(0, 1)
      .map((error) => `${error.path || 'unknown'}:${error.code || error.message || 'error'}`)
      .join(' | ');
    health.push('data_warning');
    healthReasons.push(`Read errors: ${errorSummary}`);
  }
  const uniqueHealth = [...new Set(health)];
  const attentionBucket = primaryAttentionBucket(uniqueHealth);
  return {
    health: uniqueHealth,
    healthReasons: [...new Set(healthReasons)],
    attentionBucket,
    attentionScore: ATTENTION_SORT_SCORE[attentionBucket] + Math.min(8, uniqueHealth.length),
  };
}

function lastActivityIso({ auth, profile, progress, plan }) {
  const candidates = [
    auth?.lastSignInAt,
    profile?.lastLogin,
    profile?.updatedAt,
    progress?.updatedAt,
    plan?.generatedAt,
  ].map(toMillis).filter(Boolean);
  if (!candidates.length) return null;
  return new Date(Math.max(...candidates)).toISOString();
}

async function readCore(uid) {
  const [profileResult, legacyProgressResult, legacyPlanResult] = await Promise.all([
    readDocResult(`users/${uid}`),
    readDocResult(`users/${uid}/progress/summary`),
    readDocResult(`users/${uid}/plan/current`),
  ]);
  const profile = profileResult.data;
  const language = activeTrackLanguage(profile);
  let activeTrack = null;
  let trackProgress = null;
  let trackPlan = null;
  let trackCurriculumRows = [];
  let trackResult = null;
  let trackProgressResult = null;
  let trackPlanResult = null;
  if (language) {
    [trackResult, trackProgressResult, trackPlanResult, trackCurriculumRows] = await Promise.all([
      readDocResult(trackDocPath(uid, language)),
      readDocResult(trackSubdocPath(uid, language, 'progress', 'summary')),
      readDocResult(trackSubdocPath(uid, language, 'plan', 'current')),
      readCurriculumRows(uid, language),
    ]);
    activeTrack = compactAdminTrack(language, trackResult.data || profile || {});
    trackProgress = trackProgressResult.data;
    trackPlan = trackPlanResult.data;
  }
  const plan = trackPlan || legacyPlanResult.data;
  return {
    profile,
    progress: trackProgress || legacyProgressResult.data,
    plan,
    curriculum: pickCurriculumSummary(plan, trackCurriculumRows),
    readErrors: collectReadErrors(profileResult, legacyProgressResult, legacyPlanResult, trackResult, trackProgressResult, trackPlanResult),
    activeTrack,
  };
}

async function decorateListUser(record) {
  const auth = authSummary(record);
  const {
    profile,
    progress,
    plan,
    curriculum,
    readErrors,
    activeTrack,
  } = await readCore(record.uid);
  const progressSummary = pickProgressSummary(progress);
  const planSummary = pickPlanSummary(plan);
  const signup = signupProgress({ profile, progress, plan, auth });
  const supporter = sanitizeSupporterStatus(profile?.supporter);
  const health = studentHealth({ profile, progress, plan, auth, supporter, readErrors });
  return {
    uid: record.uid,
    email: profile?.email || auth?.email || null,
    displayName: profile?.displayName || auth?.displayName || profile?.name || null,
    disabled: !!auth?.disabled,
    emailVerified: !!auth?.emailVerified,
    createdAt: profile?.createdAt || auth?.createdAt || null,
    lastLogin: profile?.lastLogin || auth?.lastSignInAt || null,
    lastActivityAt: lastActivityIso({ auth, profile, progress, plan }),
    profile: {
      cefrLevel: profile?.cefrLevel || null,
      cefrSource: profile?.cefrSource || null,
      nativeLanguage: profile?.nativeLanguage || null,
      targetLanguage: profile?.targetLanguage || null,
      hoursPerWeek: profile?.hoursPerWeek || null,
      goals: Array.isArray(profile?.goals) ? profile.goals : [],
      persona: profile?.persona || null,
    },
    progress: progressSummary,
    plan: planSummary,
    curriculum,
    activeTrack,
    supporter,
    signup,
    ...health,
  };
}

function passesStatusFilter(user, status) {
  if (!status) return true;
  if (status === 'errors') return user.health?.includes('data_warning');
  if (status === 'active') return user.health?.includes('active');
  if (status === 'onboarding') return user.health?.some((item) => ['needs_profile', 'needs_language', 'needs_level', 'needs_plan'].includes(item));
  if (status === 'inactive') return user.health?.includes('ready_inactive');
  if (status === 'disabled') return user.health?.includes('disabled');
  if (status === 'supporter') return user.health?.includes('supporter');
  return true;
}

function overviewStudentTotals(users = []) {
  const attentionBucketCounts = {
    'needs-profile': 0,
    'needs-language': 0,
    'needs-level': 0,
    'needs-plan': 0,
    'ready-inactive': 0,
    active: 0,
    disabled: 0,
    errors: 0,
    warnings: 0,
  };
  return {
    total: users.length,
    active: users.filter((u) => u.health?.includes('active')).length,
    onboarding: users.filter((u) => u.health?.some((item) => ['needs_profile', 'needs_language', 'needs_level', 'needs_plan'].includes(item))).length,
    readyInactive: users.filter((u) => u.health?.includes('ready_inactive')).length,
    disabled: users.filter((u) => u.health?.includes('disabled')).length,
    supporters: users.filter((u) => u.health?.includes('supporter')).length,
    dataWarnings: users.filter((u) => u.health?.includes('data_warning')).length,
    totalXp: users.reduce((sum, u) => sum + (u.progress?.xp || 0), 0),
    attentionBuckets: users.reduce((acc, user) => {
      const bucket = user.attentionBucket || primaryAttentionBucket(user.health);
      if (bucket && Object.prototype.hasOwnProperty.call(attentionBucketCounts, bucket)) {
        acc[bucket] = (acc[bucket] || 0) + 1;
      } else if (bucket) {
        acc.warnings = (acc.warnings || 0) + 1;
      }
      return acc;
    }, attentionBucketCounts),
  };
}

async function listUsers(url) {
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();
  const status = normalizeStatus(url.searchParams.get('status'));
  const pageToken = url.searchParams.get('pageToken') || undefined;
  const includeOverview = url.searchParams.get('overview') === '1';
  const sort = normalizeSort(url.searchParams.get('sort'));
  const direction = normalizeDirection(url.searchParams.get('direction'));
  const limit = clamp(url.searchParams.get('limit'), 1, LIST_LIMIT_MAX, LIST_LIMIT_DEFAULT);
  const auth = adminAuth();
  const batchSize = q ? SEARCH_SCAN_LIMIT : limit;
  const page = await auth.listUsers(batchSize, q ? undefined : pageToken);
  let records = page.users || [];
  if (q) {
    records = records.filter((u) => {
      const hay = [u.email, u.displayName, u.uid].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    }).slice(0, limit);
  }
  let users = await Promise.all(records.map(decorateListUser));
  users = users.filter((user) => passesStatusFilter(user, status));
  users = sortUsers(users, sort, direction);
  const totals = {
    returned: users.length,
    active: users.filter((u) => u.signup.label === 'Active').length,
    needsOnboarding: users.filter((u) => u.signup.percent < 84).length,
    disabled: users.filter((u) => u.disabled).length,
    totalXp: users.reduce((sum, u) => sum + (u.progress?.xp || 0), 0),
    students: overviewStudentTotals(users),
  };
  return {
    users,
    totals,
    nextPageToken: q ? null : (page.pageToken || null),
    serverTime: new Date().toISOString(),
    overview: includeOverview && !q && !pageToken
      ? await readAppOverview({ authReturned: users.length, hasMoreAuthUsers: !!page.pageToken, users })
      : null,
  };
}

async function countCollection(path) {
  try {
    const snap = await db().collection(path).count().get();
    return snap.data().count;
  } catch (e) {
    return { error: e?.message || String(e) };
  }
}

async function countCollectionGroup(name) {
  try {
    if (typeof db().collectionGroup !== 'function') {
      throw new Error('collection_group_count_unavailable');
    }
    const snap = await db().collectionGroup(name).count().get();
    return snap.data().count;
  } catch (e) {
    return { error: e?.message || String(e) };
  }
}

async function countWhere(path, field, op, value) {
  try {
    const snap = await db().collection(path).where(field, op, value).count().get();
    return snap.data().count;
  } catch (e) {
    return { error: e?.message || String(e) };
  }
}

function countNumber(value) {
  return Number.isFinite(value) ? value : null;
}

function sumCounts(...values) {
  const nums = values.map(countNumber).filter((value) => value !== null);
  if (nums.length) return nums.reduce((sum, value) => sum + value, 0);
  return values.find((value) => value && typeof value === 'object') || 0;
}

async function readCollection(path, { orderBy = null, direction = 'desc', limit = 20 } = {}) {
  try {
    let ref = db().collection(path);
    if (orderBy) ref = ref.orderBy(orderBy, direction);
    const snap = await ref.limit(limit).get();
    return snap.docs.map((d) => ({ id: d.id, data: serializeValue(d.data() || {}) }));
  } catch (e) {
    return { error: e?.message || String(e) };
  }
}

async function readPreferredCollection(uid, profile, name, opts = {}) {
  const language = activeTrackLanguage(profile);
  if (language && TRACK_SCOPED_SUBCOLLECTIONS.has(name)) {
    const trackRows = await readCollection(trackCollectionPath(uid, language, name), opts);
    if (Array.isArray(trackRows) && trackRows.length) return trackRows;
    const legacyRows = await readCollection(`users/${uid}/${name}`, opts);
    if (Array.isArray(legacyRows) && legacyRows.length) return legacyRows;
    if (Array.isArray(trackRows)) return trackRows;
    return legacyRows;
  }
  return readCollection(`users/${uid}/${name}`, opts);
}

async function readAppOverview({ authReturned = 0, hasMoreAuthUsers = false, users = [] } = {}) {
  const [collections, collectionGroups, invalidAttempts, stripeFailures, exportFailures, deletionFailures, voiceHealthDays] = await Promise.all([
    Promise.all(APP_COUNT_COLLECTIONS.map(async (item) => ({
      ...item,
      count: await countCollection(item.id),
    }))),
    Promise.all(APP_COUNT_GROUPS.map(async (item) => ({
      ...item,
      count: await countCollectionGroup(item.id),
    }))),
    countWhere('opsEvents', 'category', '==', 'invalid_activity_attempt'),
    countWhere('opsEvents', 'category', '==', 'stripe_checkout_failure'),
    countWhere('dataExportJobs', 'status', '==', 'failed'),
    countWhere('privacyDeletionJobs', 'retryable', '==', true),
    readVoiceHealthOverview(),
  ]);
  const collectionCount = (id) => collections.find((item) => item.id === id)?.count;
  const studentTotals = overviewStudentTotals(users);
  if (!users.length && Number.isFinite(collectionCount('users'))) {
    studentTotals.total = collectionCount('users');
  }
  return {
    generatedAt: new Date().toISOString(),
    auth: {
      returnedUsers: authReturned,
      hasMoreUsers: hasMoreAuthUsers,
    },
    students: studentTotals,
    ops: {
      pendingPersists: collectionCount('pending_persists'),
      persistFailures: collectionCount('persist_failures'),
      invalidActivityAttempts: invalidAttempts,
      stripeCheckoutFailures: stripeFailures,
      exportJobs: collectionCount('dataExportJobs'),
      exportFailures,
      deletionJobs: collectionCount('privacyDeletionJobs'),
      deletionFailures,
    },
    voiceHealth: voiceHealthDays,
    collections,
    collectionGroups,
    apiSurfaces: API_SURFACES,
  };
}

// Flagship health surfaced on the admin overview: the daily cron
// (api/voice-health.js) upserts one PII-free row per UTC day into
// voiceHealthDays. Show the alerting days of the last week plus the most
// recent day's headline rates so a tripping threshold is one glance away.
async function readVoiceHealthOverview() {
  try {
    const snap = await db().collection('voiceHealthDays')
      .orderBy('day', 'desc')
      .limit(7)
      .get();
    const rows = (snap.docs || []).map((doc) => doc.data() || {});
    const alerting = rows.filter((row) => row.alert);
    const latest = rows[0] || null;
    return {
      daysTracked: rows.length,
      alertingDaysLast7: alerting.length,
      latestDay: latest ? {
        day: latest.day,
        alert: !!latest.alert,
        turns: latest.turns ?? null,
        ttsErrorRate: latest.ttsErrorRate ?? null,
        sttRealtimeShare: latest.sttRealtimeShare ?? null,
        alerts: Array.isArray(latest.alerts) ? latest.alerts.map((alert) => alert?.kind).filter(Boolean) : [],
        generatedAt: latest.generatedAt || null,
      } : null,
      lastAlertDay: alerting[0]?.day || null,
    };
  } catch {
    // Missing collection or rules change must never break the overview.
    return { daysTracked: 0, alertingDaysLast7: 0, latestDay: null, lastAlertDay: null };
  }
}

function logAdminUsers(event, data = {}) {
  console.info(`[admin.users] ${event}`, data);
}

function cleanClientEvent(value) {
  return String(value || '')
    .trim()
    .replace(/[^a-z0-9_:-]/gi, '_')
    .slice(0, 64);
}

function clientEventMeta(url) {
  const meta = {};
  for (const key of ['source', 'returned', 'authHidden', 'dashboardHidden', 'hash', 'status', 'error']) {
    const value = url.searchParams.get(key);
    if (value != null) meta[key] = value.slice(0, 80);
  }
  return meta;
}

async function countPreferredCollection(uid, profile, name) {
  const legacy = await countCollection(`users/${uid}/${name}`);
  const language = activeTrackLanguage(profile);
  if (!language || !TRACK_SCOPED_SUBCOLLECTIONS.has(name)) return legacy;
  const track = await countCollection(trackCollectionPath(uid, language, name));
  return sumCounts(legacy, track);
}

async function listLanguageTrackDocs(uid) {
  try {
    const snap = await db().collection(`users/${uid}/languageTracks`).get();
    return (snap.docs || []).map((doc) => ({
      id: doc.id,
      data: serializeValue(doc.data() || {}),
    }));
  } catch {
    return [];
  }
}

async function readTrackSummaries(uid, profile) {
  const trackDocs = await listLanguageTrackDocs(uid);
  const rows = trackDocs.length
    ? trackDocs
    : (activeTrackLanguage(profile) ? [{ id: activeTrackLanguage(profile), data: profile || {} }] : []);
  return Promise.all(rows.map(async (row) => {
    const lang = isAllowedLanguage(row.id) ? row.id : activeTrackLanguage(row.data);
    if (!lang) return null;
    const [progressSnap, planSnap, conversationCount, curriculumRows] = await Promise.all([
      db().doc(trackSubdocPath(uid, lang, 'progress', 'summary')).get().catch(() => null),
      db().doc(trackSubdocPath(uid, lang, 'plan', 'current')).get().catch(() => null),
      countCollection(trackCollectionPath(uid, lang, 'conversations')),
      readCurriculumRows(uid, lang),
    ]);
    const progress = cleanDocData(progressSnap);
    const plan = cleanDocData(planSnap);
    return {
      targetLanguage: lang,
      nativeLanguage: row.data?.nativeLanguage || null,
      cefrLevel: row.data?.cefrLevel || null,
      progress: pickProgressSummary(progress),
      plan: pickPlanSummary(plan),
      curriculum: pickCurriculumSummary(plan, curriculumRows),
      recentConversationCount: countNumber(conversationCount) ?? 0,
    };
  })).then((items) => items.filter(Boolean));
}

async function readAdminChanges(uid) {
  try {
    let q = db().collection('admin_audit_logs');
    if (typeof q.where === 'function') q = q.where('targetUid', '==', uid);
    if (typeof q.orderBy === 'function') q = q.orderBy('createdAt', 'desc');
    if (typeof q.limit === 'function') q = q.limit(5);
    const rows = await q.get();
    return (rows?.docs || []).map((row) => {
      const data = serializeValue(row?.data ? row.data() : row);
      return {
        id: row?.id || null,
        ...data,
      };
    }).slice(0, 5).map((record) => ({
      action: record.action || 'unknown',
      adminUid: record.adminUid || record.uid || null,
      adminEmail: record.adminEmail || null,
      createdAt: toIso(record.createdAt),
      summary: record.summary || null,
    }));
  } catch {
    return [];
  }
}

function lessonStats(docs, plan) {
  const items = Array.isArray(docs) ? docs : [];
  const completed = items.filter((d) => d.data?.status === 'completed').length;
  const inProgress = items.filter((d) => d.data?.status === 'in_progress').length;
  const totalPlanLessons = Array.isArray(plan?.units)
    ? plan.units.reduce((sum, u) => sum + (Array.isArray(u.lessons) ? u.lessons.length : 0), 0)
    : 0;
  return {
    completed,
    inProgress,
    totalRecords: items.length,
    totalPlanLessons,
    completionPct: totalPlanLessons ? Math.round((completed / totalPlanLessons) * 100) : 0,
  };
}

async function readDetail(uid) {
  const [authRecord, core] = await Promise.all([
    adminAuth().getUser(uid).catch((e) => ({ error: e?.code || e?.message || String(e), uid })),
    readCore(uid),
  ]);
  const counts = {};
  await Promise.all(USER_SUBCOLLECTIONS.map(async (name) => {
    counts[name] = await countPreferredCollection(uid, core.profile, name);
  }));
  const [
    lessonProgress,
    recentEvents,
    recentConversations,
    placements,
    placementSessions,
    dailyXp,
    badges,
    vocab,
    tracks,
  ] = await Promise.all([
    readPreferredCollection(uid, core.profile, 'lessonProgress', { limit: 500 }),
    readCollection(`users/${uid}/events`, { orderBy: 'ts', limit: 30 }),
    readPreferredCollection(uid, core.profile, 'conversations', { orderBy: 'updatedAt', limit: 30 }),
    readPreferredCollection(uid, core.profile, 'placements', { orderBy: 'createdAt', limit: 10 }),
    readPreferredCollection(uid, core.profile, 'placementSessions', { orderBy: 'createdAt', limit: 10 }),
    readPreferredCollection(uid, core.profile, 'dailyXp', { orderBy: 'updatedAt', limit: 21 }),
    readPreferredCollection(uid, core.profile, 'badges', { orderBy: 'awardedAt', limit: 50 }),
    readPreferredCollection(uid, core.profile, 'vocab', { orderBy: 'firstSeenAt', limit: 30 }),
    readTrackSummaries(uid, core.profile),
  ]);
  const auth = authRecord?.error ? { uid, error: authRecord.error } : authSummary(authRecord);
  const signup = signupProgress({
    profile: core.profile,
    progress: core.progress,
    plan: core.plan,
    auth,
  });
  const supporter = sanitizeSupporterStatus(core.profile?.supporter);
  const health = studentHealth({
    profile: core.profile,
    progress: core.progress,
    plan: core.plan,
    auth,
    supporter,
    readErrors: core.readErrors,
  });
  const adminChanges = await readAdminChanges(uid);
  return {
    uid,
    auth,
    profile: core.profile,
    progress: pickProgressSummary(core.progress),
    rawProgress: core.progress,
    plan: pickPlanSummary(core.plan),
    rawPlan: core.plan,
    curriculum: core.curriculum,
    activeTrack: core.activeTrack,
    tracks,
    supporter,
    signup,
    ...health,
    lastActivityAt: lastActivityIso({
      auth,
      profile: core.profile,
      progress: core.progress,
      plan: core.plan,
    }),
    counts,
    lessonStats: lessonStats(lessonProgress, core.plan),
    recent: {
      adminChanges,
      events: recentEvents,
      conversations: recentConversations,
      placements,
      placementSessions,
      dailyXp,
      badges,
      vocab,
      lessonProgress,
    },
    serverTime: new Date().toISOString(),
  };
}

function assertUid(uid) {
  return assertAdminUid(uid);
}

function sanitizeProfilePatch(input = {}) {
  const patch = {};
  const errors = [];
  if ('displayName' in input) {
    if (input.displayName === null) patch.displayName = null;
    else if (typeof input.displayName !== 'string') errors.push('displayName_must_be_string');
    else {
      const v = input.displayName.trim();
      if (!v) errors.push('displayName_empty');
      else patch.displayName = v.slice(0, 80);
    }
  }
  if ('cefrLevel' in input) {
    if (input.cefrLevel === null || input.cefrLevel === '') {
      patch.cefrLevel = null;
    } else if (!LEVELS.has(input.cefrLevel)) errors.push('cefrLevel_invalid');
    else {
      patch.cefrLevel = input.cefrLevel;
      patch.cefrSource = 'admin';
      patch.cefrAssessedAt = FieldValue.serverTimestamp();
    }
  }
  for (const key of ['nativeLanguage', 'targetLanguage']) {
    if (key in input) {
      if (input[key] === null || input[key] === '') patch[key] = null;
      else if (!ALLOWED_LANGS.includes(input[key])) errors.push(`${key}_invalid`);
      else patch[key] = input[key];
    }
  }
  if ('hoursPerWeek' in input) {
    if (input.hoursPerWeek === null || input.hoursPerWeek === '') patch.hoursPerWeek = null;
    else {
      const v = Number(input.hoursPerWeek);
      if (!Number.isFinite(v) || v < 1 || v > 50) errors.push('hoursPerWeek_out_of_range');
      else patch.hoursPerWeek = Math.round(v);
    }
  }
  if ('goals' in input) {
    if (!Array.isArray(input.goals)) errors.push('goals_must_be_array');
    else patch.goals = input.goals.slice(0, 10).map((g) => String(g).slice(0, 60));
  }
  if ('persona' in input) {
    if (input.persona === null || input.persona === '') patch.persona = null;
    else if (!/^[a-z][a-z0-9_-]{0,30}$/.test(String(input.persona))) errors.push('persona_invalid');
    else patch.persona = String(input.persona);
  }
  if (errors.length) {
    const err = new Error('validation_failed');
    err.status = 400;
    err.details = errors;
    throw err;
  }
  if (!Object.keys(patch).length) {
    const err = new Error('no_fields_supplied');
    err.status = 400;
    throw err;
  }
  patch.updatedAt = FieldValue.serverTimestamp();
  return patch;
}

function sanitizeProgressPatch(input = {}) {
  const patch = {};
  const intFields = ['xp', 'streak', 'dailyXp', 'dailyGoalXp', 'wordsLearned', 'sessions', 'chatTurns', 'voiceTurns', 'lessonsCompleted', 'dailyGoalsMet'];
  const floatFields = ['hoursThisWeek', 'hoursTotal'];
  for (const key of intFields) {
    if (key in input) {
      const v = Number(input[key]);
      if (!Number.isFinite(v) || v < 0 || v > 10_000_000) {
        const err = new Error(`${key}_out_of_range`);
        err.status = 400;
        throw err;
      }
      patch[key] = Math.round(v);
    }
  }
  for (const key of floatFields) {
    if (key in input) {
      const v = Number(input[key]);
      if (!Number.isFinite(v) || v < 0 || v > 100_000) {
        const err = new Error(`${key}_out_of_range`);
        err.status = 400;
        throw err;
      }
      patch[key] = Math.round(v * 100) / 100;
    }
  }
  if ('lastActiveDay' in input) {
    if (input.lastActiveDay === null || input.lastActiveDay === '') patch.lastActiveDay = '';
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.lastActiveDay))) {
      const err = new Error('lastActiveDay_invalid');
      err.status = 400;
      throw err;
    } else patch.lastActiveDay = String(input.lastActiveDay);
  }
  if (!Object.keys(patch).length) {
    const err = new Error('no_fields_supplied');
    err.status = 400;
    throw err;
  }
  patch.updatedAt = FieldValue.serverTimestamp();
  return patch;
}

async function audit({ admin, action, targetUid, summary = {} }) {
  try {
    await db().collection('admin_audit_logs').add({
      action,
      targetUid,
      adminUid: admin.uid,
      adminEmail: admin.email || null,
      summary,
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.warn('[admin.users] audit_failed', e?.message || e);
  }
}

async function runAction(admin, body) {
  const action = String(body?.action || '');
  const uid = assertUid(body?.uid);

  if (action === 'updateProfile') {
    const patch = sanitizeProfilePatch(body.patch || {});
    await db().doc(`users/${uid}`).set(patch, { merge: true });
    await audit({ admin, action, targetUid: uid, summary: { fields: Object.keys(patch).filter((k) => k !== 'updatedAt') } });
    return { ok: true, action, user: await readDetail(uid) };
  }

  if (action === 'updateProgress') {
    const patch = sanitizeProgressPatch(body.patch || {});
    const profileResult = await readDocResult(`users/${uid}`);
    const language = activeTrackLanguage(profileResult.data);
    const progressPath = language
      ? trackSubdocPath(uid, language, 'progress', 'summary')
      : `users/${uid}/progress/summary`;
    await db().doc(progressPath).set(patch, { merge: true });
    await audit({
      admin,
      action,
      targetUid: uid,
      summary: {
        fields: Object.keys(patch).filter((k) => k !== 'updatedAt'),
        path: progressPath,
      },
    });
    return { ok: true, action, user: await readDetail(uid) };
  }

  if (action === 'setAuthDisabled') {
    const disabled = body.disabled === true;
    await adminAuth().updateUser(uid, { disabled });
    await db().doc(`users/${uid}`).set({
      authDisabled: disabled,
      authDisabledAt: disabled ? FieldValue.serverTimestamp() : null,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    await audit({ admin, action, targetUid: uid, summary: { disabled } });
    return { ok: true, action, user: await readDetail(uid) };
  }

  if (action === 'deleteUser') {
    const confirm = String(body.confirm || '');
    if (confirm !== `DELETE ${uid}`) {
      const err = new Error('confirmation_required');
      err.status = 400;
      throw err;
    }
    await audit({ admin, action, targetUid: uid, summary: { confirmed: true } });
    await db().recursiveDelete(db().doc(`users/${uid}`));
    await adminAuth().deleteUser(uid).catch((e) => {
      if (e?.code !== 'auth/user-not-found') throw e;
    });
    return { ok: true, action, deleted: true, uid };
  }

  const err = new Error('invalid_action');
  err.status = 400;
  throw err;
}

async function requireAdmin(req) {
  const user = await requireUser(req);
  const email = (user.email || user.claims?.email || '').toLowerCase();
  const deniedReason = adminAccessDeniedReason(email, user.claims || {});
  if (deniedReason) {
    throw new AuthError('forbidden', 403, { reason: deniedReason });
  }
  return { ...user, email };
}

function errorResponse(err, req, res) {
  if (err?.status && !(err instanceof AuthError)) {
    const body = { error: err.message || 'error' };
    if (err.details) body.details = err.details;
    return jsonResponse(res, err.status, body, corsHeaders(req));
  }
  return handleError(err, req, res);
}

export default async function handler(req, res) {
  const startedAt = Date.now();
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }

  try {
    try {
      await consumeIPSafe(req, { bucket: 'admin_users', limit: 120, windowSec: 60 });
    } catch (e) {
      if (e instanceof IPRateLimitError) {
        return jsonResponse(res, 429, {
          error: 'ip_rate_limited',
          retryAfter: e.retryAfter,
        }, { ...corsHeaders(req), 'Retry-After': String(e.retryAfter) });
      }
      throw e;
    }

    const admin = await requireAdmin(req);
    const url = new URL(req.url, 'http://x');

    if (req.method === 'GET') {
      const clientEvent = cleanClientEvent(url.searchParams.get('clientEvent'));
      if (clientEvent) {
        logAdminUsers('client_event', {
          durationMs: Date.now() - startedAt,
          adminUid: admin.uid,
          event: clientEvent,
          meta: clientEventMeta(url),
        });
        return jsonResponse(res, 200, { ok: true }, corsHeaders(req));
      }
      if (url.searchParams.get('overviewOnly') === '1') {
        const overview = await readAppOverview({ authReturned: null, hasMoreAuthUsers: false });
        logAdminUsers('overview_success', {
          durationMs: Date.now() - startedAt,
          adminUid: admin.uid,
        });
        return jsonResponse(res, 200, {
          overview,
          serverTime: new Date().toISOString(),
        }, corsHeaders(req));
      }
      const uid = url.searchParams.get('uid');
      if (uid) {
        const user = await readDetail(assertUid(uid));
        logAdminUsers('detail_success', {
          durationMs: Date.now() - startedAt,
          adminUid: admin.uid,
          targetUid: uid,
        });
        return jsonResponse(res, 200, { user }, corsHeaders(req));
      }
      const body = await listUsers(url);
      logAdminUsers('list_success', {
        durationMs: Date.now() - startedAt,
        adminUid: admin.uid,
        returned: body.users?.length || 0,
        overview: !!body.overview,
      });
      return jsonResponse(res, 200, body, corsHeaders(req));
    }

    if (req.method === 'POST') {
      const body = await readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES });
      const result = await runAction(admin, body);
      logAdminUsers('action_success', {
        durationMs: Date.now() - startedAt,
        adminUid: admin.uid,
        action: result.action || body?.action || 'unknown',
      });
      return jsonResponse(res, 200, result, corsHeaders(req));
    }

    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  } catch (err) {
    console.error('[admin.users] request_failed', {
      durationMs: Date.now() - startedAt,
      method: req.method,
      status: err?.status || 500,
      error: err?.message || String(err),
      reason: err?.detail?.reason,
    });
    return errorResponse(err, req, res);
  }
}
