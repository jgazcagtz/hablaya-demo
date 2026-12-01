function cleanValue(value, fallback = '') {
  const text = String(value ?? '').trim();
  return text || fallback;
}

function positiveInteger(value, fallback = 0) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

const PLACEMENT_STAGES = new Set([
  'writing',
  'writing_submitted',
  'writing_skipped',
  'speaking_offered',
  'speaking_started',
  'speaking_answered',
  'speaking_skipped',
  'finalizing',
]);

/**
 * Keep placement funnel events consistent across onboarding and retake flows.
 * The tracker deliberately excludes session IDs and learner-authored content.
 */
export function createPlacementLifecycleTracker({
  trackEvent = () => {},
  targetLanguage = '',
  surface = 'placement',
} = {}) {
  const state = {
    started: false,
    completed: false,
    total: 0,
    step: 0,
    status: 'loading',
    answeredItems: new Set(),
    stages: new Set(),
  };

  function emit(type, meta = {}) {
    try {
      trackEvent(type, {
        surface: cleanValue(surface, 'placement'),
        targetLanguage: cleanValue(targetLanguage),
        ...meta,
      });
    } catch {
      // Analytics must never block placement.
    }
  }

  function abandon(reason = 'unmount') {
    if (!state.started || state.completed) return false;
    emit('placement_abandoned', {
      step: state.step,
      status: state.status,
      reason: reason === 'restart' ? 'restart' : 'unmount',
      value: state.total,
    });
    state.started = false;
    return true;
  }

  function start({ total } = {}) {
    abandon('restart');
    state.started = true;
    state.completed = false;
    state.total = positiveInteger(total);
    state.step = 0;
    state.status = 'questions';
    state.answeredItems = new Set();
    state.stages = new Set(['questions']);
    emit('placement_started', {
      step: 0,
      status: state.status,
      value: state.total,
    });
  }

  function answer({ itemIndex, skill = '', skipped = false } = {}) {
    if (!state.started || state.completed) return false;
    const normalizedItemIndex = Number(itemIndex);
    if (!Number.isInteger(normalizedItemIndex) || normalizedItemIndex < 0
        || state.answeredItems.has(normalizedItemIndex)) return false;
    state.answeredItems.add(normalizedItemIndex);
    const answeredStep = normalizedItemIndex + 1;
    state.step = Math.max(state.step, answeredStep);
    state.status = 'questions';
    emit('placement_answered', {
      step: state.step,
      status: skipped ? 'skipped' : 'answered',
      skill: cleanValue(skill),
      value: state.total,
    });
    return true;
  }

  function reach(status) {
    const nextStatus = cleanValue(status);
    if (!state.started || state.completed || !PLACEMENT_STAGES.has(nextStatus) || state.stages.has(nextStatus)) return false;
    state.status = nextStatus;
    state.stages.add(nextStatus);
    emit('placement_stage_reached', {
      step: state.step,
      status: nextStatus,
      value: state.total,
    });
    return true;
  }

  function complete({ level = '' } = {}) {
    if (!state.started || state.completed) return false;
    state.completed = true;
    state.status = 'completed';
    emit('placement_completed', {
      step: state.step,
      status: state.status,
      level: cleanValue(level),
      value: state.total,
    });
    return true;
  }

  function completionUnknown() {
    if (!state.started || state.completed) return false;
    state.status = 'completion_unknown';
    emit('placement_completion_unknown', {
      step: state.step,
      status: state.status,
      reason: 'request_failed_after_unmount',
      value: state.total,
    });
    state.started = false;
    return true;
  }

  return {
    abandon,
    answer,
    complete,
    completionUnknown,
    reach,
    start,
  };
}
