// Progress dashboard with badges, streak calendar, vocab CTA, 6-axis radar.
import { api } from '../api.js';
import { createStreakChip } from '../components/streakChip.js';
import { createLevelBadge } from '../components/levelBadge.js';
import { createRadarChart } from '../components/radarChart.js';
import { createSparkline } from '../components/sparkline.js';
import { createHeatmap } from '../components/heatmap.js';
import { createBadgesGrid } from '../components/badge.js';
import { createStreakCalendar } from '../components/streakCalendar.js';
import { skeletonHTML } from '../components/skeleton.js';
import { createErrorState } from '../components/errorState.js';
import { createEmptyState } from '../components/emptyState.js';
import { learnerSkillView } from '../lib/skillProfile.js';
import { showToast } from '../components/toast.js';
import { t } from '/i18n/index.js';
import { navigate } from '../router.js';
import {
  claimSupporterDonation,
  getSupporterStatus,
  openSupportPage,
  supportImpactCardHTML,
} from '../lib/supporter.js';
import { nonCritical } from '../lib/errors.js';

let _mountAbort = null;

function shellHTML() {
  return `
    <div class="progress-shell ui-page-shell tw:mx-auto tw:w-full tw:max-w-7xl tw:min-w-0">
      <header class="progress-header ui-page-header glass">
        <div class="progress-id">
          <div class="avatar avatar-lg" data-slot="avatar">·</div>
          <div>
            <h1 data-slot="name">·</h1>
            <p class="muted" data-i18n="progress.title">Your progress</p>
          </div>
        </div>
        <div class="progress-header-end">
          <div class="progress-pillrow" data-slot="pills"></div>
          <a class="btn btn-ghost btn-sm progress-course-link" href="#learn" data-slot="course-link">
            <i class="fa-solid fa-route" aria-hidden="true"></i>
            <span data-slot="course-link-label">${t('nav.learn') || 'Learn'}</span>
          </a>
        </div>
      </header>

      <section class="progress-grid progress-grid-primary">
        <article class="ui-card ui-section-card card glass card-curriculum progress-current-topic">
          <header>
            <h2>${escapeHtml(t('progress.courseTopic') || 'Current course')}</h2>
            <span class="muted small">${escapeHtml(t('progress.courseTopicSub') || 'Your next checkpoint and topic mastery')}</span>
          </header>
          <div data-slot="curriculum-topic">
            ${skeletonHTML({ kind: 'block', height: '180px' })}
          </div>
        </article>

        <article class="ui-card card glass card-radar progress-skill-hero">
          <header>
            <h2 data-i18n="progress.skills">Skills</h2>
            <span class="muted small" data-i18n="progress.skillSub">Your skill breakdown</span>
          </header>
          <div data-slot="radar"></div>
          <div class="progress-skill-cta" data-slot="radar-cta"></div>
        </article>

        <article class="ui-card card glass card-week">
          <header><h2 data-i18n="progress.thisWeek">This week</h2></header>
          <div class="numbers" data-slot="weekly">
            ${skeletonHTML({ kind: 'block', height: '60px' })}
          </div>
        </article>

        <article class="ui-card card glass card-vocab">
          <header><h2 data-i18n="vocab.title">Vocabulary</h2></header>
          <div data-slot="vocab-summary"></div>
          <button type="button" class="btn btn-primary" data-act="open-vocab" data-slot="vocab-review-cta" hidden>
            <span data-i18n="vocab.startReview">Start review</span>
          </button>
        </article>
      </section>

      <details class="progress-disclosure ui-card glass" data-slot="progress-details">
        <summary class="progress-disclosure-summary ui-ripple ui-haptic-press">
          <span class="progress-disclosure-icon" aria-hidden="true"><i class="fa-solid fa-chart-column"></i></span>
          <span class="progress-disclosure-copy">
            <strong>${t('progress.activity') || 'Activity'} · ${t('progress.achievements') || 'Achievements'}</strong>
            <small>${t('nav.more') || 'More'}</small>
          </span>
          <i class="fa-solid fa-chevron-down progress-disclosure-chevron" aria-hidden="true"></i>
        </summary>
        <div class="progress-disclosure-grid">
          <article class="ui-card card glass card-streak">
            <header>
              <h2 data-i18n="progress.streakCalendar">Streak calendar</h2>
              <span class="muted small" data-slot="freezes" role="status" aria-live="polite" tabindex="-1"></span>
            </header>
            <div data-slot="streak-cal"></div>
            <button type="button" class="btn btn-ghost btn-sm" data-act="streak-freeze" data-i18n="progress.useFreeze">Use a freeze</button>
          </article>

          <article class="ui-card card glass card-badges">
            <header><h2 data-i18n="progress.achievements">Achievements</h2></header>
            <div data-slot="badges">
              ${skeletonHTML({ kind: 'block', height: '120px' })}
            </div>
            <h3 class="progress-subhead" data-i18n="progress.streakMilestones">Streak milestones</h3>
            <div class="streak-milestone-grid" data-slot="streak-milestones"></div>
            <a class="btn btn-ghost btn-sm progress-leagues-link" href="#you?tab=leagues">
              <i class="fa-solid fa-trophy" aria-hidden="true"></i>
              <span>
                <strong>${t('leagues.title') || 'Leagues'}</strong>
                <small>${t('leagues.subtitle') || 'Earn XP this week to climb the ladder.'}</small>
              </span>
              <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
            </a>
          </article>

          <article class="ui-card card glass card-recent">
            <header><h2 data-i18n="progress.recent">Recent</h2></header>
            <ol class="recent-list" data-slot="recent"></ol>
          </article>

          <article class="ui-card card glass card-heat">
            <header><h2 data-i18n="progress.activity">Activity</h2></header>
            <div data-slot="heat"></div>
          </article>

          <aside class="support-progress-slot" data-slot="support-progress" hidden></aside>
        </div>
      </details>
    </div>`;
}

function renderWeekly(host, summary) {
  host.innerHTML = `
    <div class="big-num"><strong>${(summary.hoursThisWeek || 0).toFixed(1)}</strong><span data-i18n="progress.hoursThisWeek">Hours</span></div>
    <div class="big-num"><strong>${summary.wordsLearned || 0}</strong><span data-i18n="progress.wordsLearned">Words</span></div>
    <div class="big-num"><strong>${summary.sessions || 0}</strong><span data-i18n="progress.sessions">Sessions</span></div>
    <div class="big-num"><strong>${summary.gameCompletions || 0}</strong><span data-i18n="progress.games">Games</span></div>`;
  // Real sparkline from server-tracked weekly XP series.
  const days = summary.weeklySpark || [];
  host.querySelectorAll('.big-num').forEach((el) => {
    if (days.length) el.appendChild(createSparkline(days));
  });
}

function renderRecent(host, recent = []) {
  if (!recent.length) {
    // The empty-state card is a <div>, which is invalid as a child of <ol>.
    // Swap the host element itself out for a <div> wrapper, then mount the
    // card inside. We keep the data-slot attr so re-renders find the slot.
    const wrapper = document.createElement('div');
    wrapper.className = 'recent-empty';
    wrapper.setAttribute('data-slot', 'recent');
    wrapper.appendChild(createEmptyState({
      title: t('progress.noRecentTitle') || 'No conversations yet',
      message: t('progress.noRecentBody') || 'Tap Talk to start your first chat — it will show up here.',
      icon: 'fa-comments',
      ctaLabel: t('progress.noRecentCta') || 'Start a chat',
      ctaHref: '#talk',
    }));
    host.replaceWith(wrapper);
    return;
  }
  host.innerHTML = recent.map((c) => `
    <li>
      <a class="recent-link" href="#talk?mode=text&cid=${encodeURIComponent(c.id)}">
        <span class="recent-title">${escapeHtml(c.title || 'Conversation')}</span>
        <span class="recent-meta muted">${(c.language || '').toUpperCase()} · ${c.mode || ''}</span>
      </a>
    </li>`).join('');
}

function bestSkillTip(skills) {
  // Surface the lowest skill as a CTA.
  const labels = {
    speaking: { name: t('progress.skill.speaking') || 'Speaking', cta: 'talk', params: { mode: 'voice' } },
    listening: { name: t('progress.skill.listening') || 'Listening', cta: 'talk', params: { mode: 'voice' } },
    reading: { name: t('progress.skill.reading') || 'Reading', cta: 'talk', params: { mode: 'text' } },
    writing: { name: t('progress.skill.writing') || 'Writing', cta: 'talk', params: { mode: 'text' } },
    grammar: { name: t('progress.skill.grammar') || 'Grammar', cta: 'talk', params: { mode: 'text', chatMode: 'grammar' } },
    vocab: { name: t('progress.skill.vocab') || 'Vocab', cta: 'vocab' },
  };
  const entries = Object.entries(skills);
  if (!entries.length) return null;
  entries.sort((a, b) => (a[1] || 0) - (b[1] || 0));
  const [k, v] = entries[0];
  const meta = labels[k];
  if (!meta) return null;
  return { skill: meta.name, view: meta.cta, params: meta.params || {}, score: v };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

const STREAK_TIERS = [3, 7, 14, 30, 60, 100, 200, 365];

function renderStreakMilestoneGrid(host, currentStreak) {
  host.innerHTML = STREAK_TIERS.map((days) => {
    const unlocked = currentStreak >= days;
    const label = t(`streak.tier.${days}`) || (unlocked
      ? (t('streak.unlocked', { n: days }) || `${days}-day streak`)
      : (t('streak.locked', { n: days }) || `Reach ${days}-day streak`));
    return `
      <div class="streak-milestone-tile ${unlocked ? 'unlocked' : 'locked'}" title="${escapeHtml(label)}">
        <span class="streak-milestone-tile-flame" aria-hidden="true">
          <i class="fa-solid ${unlocked ? 'fa-fire' : 'fa-lock'}"></i>
        </span>
        <strong>${days}</strong>
        <small>${unlocked ? (t('streak.unlockedShort') || 'Unlocked') : (t('streak.lockedShort') || 'Locked')}</small>
      </div>
    `;
  }).join('');
}

function renderSupportProgressCard(root) {
  const slot = root?.querySelector?.('[data-slot="support-progress"]');
  if (!slot) return;
  const supporter = getSupporterStatus();
  if (supporter?.active) {
    slot.hidden = true;
    slot.innerHTML = '';
    return;
  }
  slot.innerHTML = supportImpactCardHTML({ variant: 'progress' });
  slot.hidden = false;
}

const COURSE_MISSION_ICONS = {
  lesson: 'fa-book-open',
  talk: 'fa-comments',
  voice: 'fa-microphone',
  practice: 'fa-puzzle-piece',
  games: 'fa-gamepad',
  vocab: 'fa-brain',
  masteryCheck: 'fa-circle-check',
};

function missionChecklistFromTopic(topic = {}) {
  if (Array.isArray(topic.missionChecklist) && topic.missionChecklist.length) {
    return topic.missionChecklist;
  }
  const missions = topic.missions || {};
  const requirements = topic.missionRequirements || {};
  return Object.entries(requirements)
    .map(([key, required]) => {
      const needed = Math.max(0, Number(required) || 0);
      if (!needed) return null;
      const done = Math.max(0, Number(missions[key]) || 0);
      return {
        key,
        label: key === 'masteryCheck' ? 'Mastery check' : key.charAt(0).toUpperCase() + key.slice(1),
        done,
        required: needed,
        complete: done >= needed,
      };
    })
    .filter(Boolean);
}

function missionChecklistHTML(topic = {}) {
  const missions = missionChecklistFromTopic(topic).slice(0, 7);
  if (!missions.length) return '';
  return `
    <div class="curriculum-mission-list" aria-label="${escapeHtml(t('progress.courseMissions') || 'Topic mission checklist')}">
      ${missions.map((mission) => {
        const icon = COURSE_MISSION_ICONS[mission.key] || 'fa-check';
        const label = t(`progress.courseMission.${mission.key}`) || mission.label || mission.key;
        const done = Math.min(Math.max(0, Number(mission.done) || 0), Math.max(1, Number(mission.required) || 1));
        return `
          <span class="curriculum-mission ${mission.complete ? 'complete' : ''}">
            <i class="fa-solid ${mission.complete ? 'fa-check' : icon}" aria-hidden="true"></i>
            <span>${escapeHtml(label)}</span>
            <b>${done}/${escapeHtml(String(mission.required || 1))}</b>
          </span>`;
      }).join('')}
    </div>`;
}

function skillPillsHTML(topic = {}) {
  const skills = Array.isArray(topic.skillTargets) ? topic.skillTargets.slice(0, 4) : [];
  if (!skills.length) return '';
  return `
    <div class="curriculum-skill-row">
      ${skills.map((skill) => `<span>${escapeHtml(t(`progress.skill.${skill}`) || skill)}</span>`).join('')}
    </div>`;
}

function checkpointText(checkpoint = {}) {
  if (checkpoint.code === 'passed') return t('chat.lesson.checkPassed') || 'Topic checkpoint passed';
  const needs = (checkpoint.needs || []).map((need) => (
    need === 'mastery_check'
      ? (t('chat.lesson.check') || 'Check mastery')
      : need === 'spaced_review'
        ? (t('vocab.subtitle') || 'Spaced review')
        : (t('progress.courseMissions') || 'Topic mission checklist')
  ));
  return `${t('common.next') || 'Next'}: ${needs.join(', ') || (t('practice.recommendedBody') || 'keep practicing')}`;
}

function repairText(repair = {}) {
  const skill = repair.skill ? (t(`progress.skill.${repair.skill}`) || repair.skill) : '';
  return `${t('home.next.repairCta') || 'Practice repair'}${skill ? `: ${skill}` : ''}`;
}

function renderCurriculumTopic(host, summary = {}) {
  if (!host) return;
  const curriculum = summary.path?.curriculum || {};
  const current = curriculum.currentTopic;
  if (!current) {
    host.innerHTML = `
      <div class="curriculum-topic-empty">
        <i class="fa-solid fa-route" aria-hidden="true"></i>
        <p class="muted">${escapeHtml(t('progress.courseEmpty') || 'Generate a plan to unlock topic mastery.')}</p>
      </div>`;
    return;
  }
  const score = Math.max(0, Math.min(100, Math.round(current.masteryScore || 0)));
  const repair = current.repair || curriculum.nextRepair || null;
  const learnerCopy = current.learnerCopy || {};
  const canDo = learnerCopy.canDo || (Array.isArray(current.canDo) ? current.canDo[0] : '');
  const weakSkill = current.weakSkill ? (t(`progress.skill.${current.weakSkill}`) || current.weakSkill) : '';
  const checkpoint = checkpointText(current.checkpoint || { code: current.unlocked ? 'passed' : 'needs_work', needs: [] });
  const needsMasteryCheck = current.checkpoint?.needs?.includes('mastery_check');
  const upcoming = curriculum.upcomingTopic || null;
  host.innerHTML = `
    <div class="curriculum-topic-card">
      <span class="curriculum-topic-kicker">${escapeHtml(current.level || '')} ${escapeHtml(t('progress.courseTopicNumber') || 'topic')} ${escapeHtml(String(current.order || ''))}</span>
      <strong>${escapeHtml(learnerCopy.title || current.title || current.topicId)}</strong>
      ${canDo ? `<p class="curriculum-can-do">${escapeHtml(canDo)}</p>` : ''}
      ${skillPillsHTML(current)}
      <div class="curriculum-topic-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${score}">
        <span style="transform:scaleX(${(score / 100).toFixed(3)})"></span>
      </div>
      <p class="muted small">${score}% ${escapeHtml(t('progress.courseMastery') || 'mastery')}${weakSkill ? ` / ${escapeHtml(t('progress.lowestSkill') || 'weak skill')}: ${escapeHtml(weakSkill)}` : ''}</p>
      ${missionChecklistHTML(current)}
      <div class="curriculum-checkpoint ${current.unlocked ? 'complete' : ''}">
        <i class="fa-solid ${current.unlocked ? 'fa-award' : 'fa-flag-checkered'}" aria-hidden="true"></i>
        <span>${escapeHtml(checkpoint)}</span>
      </div>
      ${upcoming ? `<p class="curriculum-next muted small"><strong>${escapeHtml(t('common.next') || 'Next')}:</strong> ${escapeHtml(upcoming.learnerCopy?.title || upcoming.title || upcoming.topicId)}</p>` : ''}
      ${(repair || needsMasteryCheck) ? `<button type="button" class="btn btn-primary btn-sm" data-act="curriculum-repair" data-topic-id="${escapeHtml(current.topicId)}" data-surface="${escapeHtml(needsMasteryCheck ? 'checkpoint' : (repair?.surface || 'practice'))}">
        <i class="fa-solid fa-screwdriver-wrench" aria-hidden="true"></i>
        <span>${escapeHtml(needsMasteryCheck ? (t('chat.lesson.check') || 'Start checkpoint') : repairText(repair))}</span>
      </button>` : ''}
    </div>`;
}

export async function mount(root, params = {}) {
  _mountAbort?.abort();
  _mountAbort = new AbortController();
  root.innerHTML = shellHTML();
  const courseLink = root.querySelector('[data-slot="course-link"]');
  const courseLinkLabel = root.querySelector('[data-slot="course-link-label"]');
  if (courseLink && window.__habla?.courseV3Enabled !== true) {
    courseLink.href = '#today';
    if (courseLinkLabel) courseLinkLabel.textContent = t('nav.today') || 'Today';
  }
  const details = root.querySelector('[data-slot="progress-details"]');
  if (details && (['activity', 'achievements', 'history'].includes(params?.section)
    || params?.focus === 'streak-freeze')) {
    details.open = true;
  }
  if (courseLink && params?.section === 'roadmap') {
    courseLink.classList.add('is-highlighted');
    requestAnimationFrame(() => courseLink.focus({ preventScroll: true }));
  }
  renderSupportProgressCard(root);
  window.addEventListener('habla:supporter-change', () => renderSupportProgressCard(root), { signal: _mountAbort.signal });

  // Fetch in parallel.
  const [progressResp, badgesResp, vocabResp] = await Promise.all([
    api('/api/progress', { method: 'GET' }).catch(() => null),
    api('/api/gamification?action=badges', { method: 'GET' }).catch(() => ({ items: [] })),
    api('/api/vocab?status=all&limit=200', { method: 'GET' }).catch(() => null),
  ]);

  // Progress is the spine of this view — without it the whole layout looks
  // broken. Surface an error state with retry instead of rendering empty
  // cards full of zeroes.
  if (!progressResp) {
    const grid = root.querySelector('.progress-grid');
    if (grid) {
      grid.innerHTML = '';
      grid.appendChild(createErrorState({
        title: t('progress.loadFailedTitle') || 'Could not load your progress',
        message: t('progress.loadFailedBody') || 'Check your connection and try again.',
        onRetry: () => mount(root),
        variant: 'centered',
      }));
    }
    return;
  }

  const summary = progressResp?.summary || {
    streak: 0, xp: 0, wordsLearned: 0, hoursThisWeek: 0, sessions: 0, level: 1, weeklySpark: [],
    skills: {}, dailyXp: 0, dailyGoalXp: 50, streakFreezesAvailable: 2, streakFreezesUsed: 0, gameCompletions: 0,
  };
  const recent = progressResp?.recent || [];

  // Course mastery is the learner's primary progress story. The renderer was
  // already implemented but previously had no host/call site, leaving the
  // dashboard focused on generic totals instead of the current topic.
  renderCurriculumTopic(root.querySelector('[data-slot="curriculum-topic"]'), summary);

  // Header
  const userName = window.__habla?.billing?.displayName
    || t('you.title')
    || t('progress.title')
    || 'You';
  root.querySelector('[data-slot="name"]').textContent = userName;
  root.querySelector('[data-slot="avatar"]').textContent = (userName[0] || 'T').toUpperCase();

  const pills = root.querySelector('[data-slot="pills"]');
  const streak = createStreakChip(summary.streak || 0);
  const level = createLevelBadge({
    level: summary.level || 1,
    xp: summary.xp || 0,
    xpToNext: ((summary.level || 1)) * 50,
  });
  pills.appendChild(streak.el);
  pills.appendChild(level.el);

  // Weekly numbers + spark
  renderWeekly(root.querySelector('[data-slot="weekly"]'), summary);

  // 6-axis radar. Labels and the accessible summary follow the active locale.
  const skillView = learnerSkillView(summary);
  const radarValues = skillView.values;
  const radarAxes = ['speaking', 'listening', 'reading', 'writing', 'grammar', 'vocab']
    .map((skill) => t(`progress.skill.${skill}`) || skill);
  const radarSummary = radarAxes.map((label, index) => `${label} ${Math.round((Object.values(radarValues)[index] || 0) * 100)}%`).join(', ');
  const radarLabel = skillView.metric === 'exposure'
    ? (t('home.skills.exposureRadarLabel', { summary: radarSummary }) || radarSummary)
    : (t('home.skills.radarLabel', { summary: radarSummary }) || radarSummary);
  root.querySelector('[data-slot="radar"]').appendChild(
    createRadarChart({
      axes: radarAxes,
      values: [
        radarValues.speaking, radarValues.listening, radarValues.reading,
        radarValues.writing, radarValues.grammar, radarValues.vocab,
      ],
      label: radarLabel,
    })
  );
  const tip = bestSkillTip(radarValues);
  if (tip) {
    const cta = root.querySelector('[data-slot="radar-cta"]');
    const boostLabel = t('progress.boostSkill', { skill: tip.skill }) || `Boost ${tip.skill}`;
    cta.innerHTML = `
      <p class="muted small">${t('progress.lowestSkill') || 'Lowest skill'}: <strong>${escapeHtml(tip.skill)}</strong> · ${Math.round((tip.score || 0) * 100)}/100</p>
      <button type="button" class="btn btn-primary btn-sm" data-act="boost-skill" data-view="${tip.view}" data-params="${escapeHtml(JSON.stringify(tip.params || {}))}">
        <i class="fa-solid fa-bolt" aria-hidden="true"></i>
        <span>${escapeHtml(boostLabel)}</span>
      </button>
    `;
  }

  // Streak milestone gallery — gold-bordered for unlocked, greyscale for locked.
  const milestonesHost = root.querySelector('[data-slot="streak-milestones"]');
  if (milestonesHost) renderStreakMilestoneGrid(milestonesHost, summary.streak || 0);

  // Vocab summary
  const vocabHost = root.querySelector('[data-slot="vocab-summary"]');
  const vocabReviewCta = root.querySelector('[data-slot="vocab-review-cta"]');
  const vocabDue = vocabResp?.due ?? 0;
  const vocabTotal = vocabResp?.total ?? 0;
  if (vocabReviewCta) vocabReviewCta.hidden = vocabDue <= 0;
  if (vocabTotal === 0) {
    vocabHost.innerHTML = '';
    vocabHost.appendChild(createEmptyState({
      title: t('progress.vocabEmptyTitle') || 'Your vocab will grow here',
      message: t('progress.vocabEmptyBody') || 'Words you say in chat get saved automatically.',
      icon: 'fa-book-open',
      ctaLabel: t('progress.vocabEmptyCta') || 'Start a chat',
      ctaHref: '#talk',
    }));
  } else {
    vocabHost.innerHTML = `
      <div class="vocab-summary-row">
        <div><strong>${vocabDue}</strong><span class="muted small"> ${t('vocab.due') || 'due'}</span></div>
        <div><strong>${vocabTotal}</strong><span class="muted small"> ${t('vocab.total') || 'total'}</span></div>
      </div>`;
  }

  // Streak calendar + freezes
  const cal = createStreakCalendar({ daily: summary.daily || {} });
  root.querySelector('[data-slot="streak-cal"]').appendChild(cal.el);
  const freezes = summary.streakFreezesAvailable ?? 2;
  root.querySelector('[data-slot="freezes"]').textContent = `${freezes} ${t('progress.freezesAvailable') || 'freezes available'}`;
  const freezeBtn = root.querySelector('[data-act="streak-freeze"]');
  freezeBtn.disabled = freezes <= 0;

  // Badges grid — empty state replaces an empty grid so a fresh user sees
  // a welcoming "earn your first badge" hint instead of a blank panel.
  const badgesItems = badgesResp?.items || [];
  const badgesHost = root.querySelector('[data-slot="badges"]');
  badgesHost.innerHTML = '';
  if (badgesItems.length === 0) {
    badgesHost.appendChild(createEmptyState({
      title: t('progress.badgesEmptyTitle') || 'Earn your first badge',
      message: t('progress.badgesEmptyBody') || 'Complete a chat or hit a streak to start collecting.',
      icon: 'fa-medal',
      ctaLabel: t('progress.badgesEmptyCta') || 'Start a chat',
      ctaHref: '#talk',
    }));
  } else {
    badgesHost.appendChild(createBadgesGrid(badgesItems));
  }

  // Recent + heatmap
  renderRecent(root.querySelector('[data-slot="recent"]'), recent);
  root.querySelector('[data-slot="heat"]').appendChild(createHeatmap(summary.daily || {}));

  // Action delegation
  root.addEventListener('click', async (e) => {
    const donate = e.target.closest('[data-act="support-progress-donate"]');
    if (donate) {
      e.preventDefault();
      openSupportPage(donate.dataset.supportReason || 'progress_support_card');
      return;
    }
    if (e.target.closest('[data-act="support-progress-claim"]')) {
      try {
        await claimSupporterDonation();
        renderSupportProgressCard(root);
      } catch (err) {
        nonCritical(err, 'progress.supportClaim');
        showToast(t('support.claimFailed') || 'Could not check supporter status. Try again.', 'error');
      }
      return;
    }
    if (e.target.closest('[data-act="open-vocab"]')) {
      navigate('vocab');
      return;
    }
    const boostBtn = e.target.closest('[data-act="boost-skill"]');
    if (boostBtn) {
      const view = boostBtn.dataset.view || 'talk';
      let params = {};
      try { params = JSON.parse(boostBtn.dataset.params || '{}'); } catch {}
      navigate(view, params);
      return;
    }
    const repairBtn = e.target.closest('[data-act="curriculum-repair"]');
    if (repairBtn) {
      const topicId = repairBtn.dataset.topicId || '';
      const surface = repairBtn.dataset.surface || 'practice';
      if (surface === 'voice' || surface === 'talk') navigate('talk', { mode: surface === 'voice' ? 'voice' : 'text', topicId });
      else if (surface === 'vocab') navigate('vocab', { topicId });
      else if (surface === 'checkpoint') navigate('practice', { scenario: 'mixed', activity: 'mastery-check', topicId });
      else navigate('practice', { scenario: 'mixed', topicId });
      return;
    }
    if (e.target.closest('[data-act="streak-freeze"]')) {
      try {
        const r = await api('/api/gamification?action=streak_freeze', { method: 'POST' });
        if (r?.queued === true) {
          showToast(
            t('common.queueDeferred', { n: 1 }) || 'Change saved on this device and waiting to sync.',
            'info',
          );
        } else if (r.ok) {
          showToast(t('progress.freezeUsed') || 'Streak protected for today.', 'success');
          // Refresh in place and restore focus to the refreshed control or status.
          await mount(root, { focus: 'streak-freeze' });
        } else {
          showToast(t('progress.noFreezes') || 'No freezes available.', 'error');
        }
      } catch {
        showToast(t('common.error'), 'error');
      }
    }
  }, { signal: _mountAbort.signal });

  if (params?.focus === 'streak-freeze') {
    requestAnimationFrame(() => {
      const refreshedButton = root.querySelector('[data-act="streak-freeze"]:not(:disabled)');
      (refreshedButton || root.querySelector('[data-slot="freezes"]'))?.focus({ preventScroll: true });
    });
  }
}

export function unmount() {
  _mountAbort?.abort();
  _mountAbort = null;
}
