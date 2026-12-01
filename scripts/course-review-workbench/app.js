import {
  cleanAudioApprovalBlocker,
  cleanCurriculumApprovalBlocker,
  confirmCleanAudioApproval,
  confirmCleanCurriculumApproval,
  nextIncompleteReviewId,
  restoreReviewSnapshot,
} from './review-actions.js';

const $ = (selector) => document.querySelector(selector);

const elements = {
  app: $('#app'),
  workbenchCard: $('#workbench-card'),
  workbenchHeading: $('#workbench-heading'),
  reviewerId: $('#reviewer-id'),
  competence: $('#competence-fields'),
  audioProgress: $('#audio-progress'),
  audioProgressCopy: $('#audio-progress-copy'),
  curriculumProgress: $('#curriculum-progress'),
  curriculumProgressCopy: $('#curriculum-progress-copy'),
  totalProgress: $('#total-progress'),
  totalProgressCopy: $('#total-progress-copy'),
  audioTab: $('#audio-tab'),
  curriculumTab: $('#curriculum-tab'),
  sequentialMode: $('#sequential-mode'),
  audioTabCount: $('#audio-tab-count'),
  curriculumTabCount: $('#curriculum-tab-count'),
  languageFilter: $('#language-filter'),
  levelFilter: $('#level-filter'),
  statusFilter: $('#status-filter'),
  searchFilter: $('#search-filter'),
  filterForm: $('#filter-form'),
  clearFilters: $('#clear-filters'),
  queue: $('#queue-list'),
  queueCount: $('#queue-count'),
  workspace: $('#review-workspace'),
  previous: $('#previous-item'),
  next: $('#next-item'),
  save: $('#save-draft'),
  export: $('#export-review'),
  exportRequirement: $('#export-requirement'),
  saveStatus: $('#save-status'),
  toastRegion: $('#toast-region'),
  help: $('#help-dialog'),
  helpButton: $('#help-button'),
  closeHelp: $('#close-help'),
};

let session = null;
let state = null;
let activeTab = 'audio';
let activeId = null;
let visibleItems = [];
let sequentialMode = false;
let sequentialSaveInFlight = false;
let viewRevision = 0;
let saveTimer = null;
let saveChain = Promise.resolve();
let pendingSaves = 0;
let refreshSequentialAction = () => {};
const searchIndex = {
  audio: new Map(),
  curriculum: new Map(),
};

function node(tag, options = {}, children = []) {
  const value = document.createElement(tag);
  for (const [key, item] of Object.entries(options)) {
    if (key === 'className') value.className = item;
    else if (key === 'text') value.textContent = item;
    else if (key === 'dataset') Object.assign(value.dataset, item);
    else if (key === 'attrs') {
      for (const [name, attribute] of Object.entries(item)) value.setAttribute(name, attribute);
    } else if (key.startsWith('on') && typeof item === 'function') {
      value.addEventListener(key.slice(2).toLowerCase(), item);
    } else if (key in value) value[key] = item;
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child == null) continue;
    value.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return value;
}

function labelFor(value) {
  return String(value || '')
    .replaceAll('_', ' ')
    .replace(/\b\w/gu, (letter) => letter.toUpperCase());
}

function toast(message, kind = 'info') {
  const item = node('div', {
    className: 'toast',
    text: message,
    dataset: { kind },
    attrs: { role: kind === 'error' ? 'alert' : 'status' },
  });
  elements.toastRegion.replaceChildren(item);
  window.setTimeout(() => item.remove(), 5_000);
}

function setSaveStatus(kind, message) {
  elements.saveStatus.dataset.state = kind;
  elements.saveStatus.lastElementChild.textContent = message;
}

function touchState() {
  state.updatedAt = new Date().toISOString();
  renderProgress();
  refreshSequentialAction();
  scheduleAutosave();
}

function scheduleAutosave() {
  window.clearTimeout(saveTimer);
  setSaveStatus('saving', 'Changes waiting to save');
  saveTimer = window.setTimeout(() => {
    saveDraft({ quiet: true }).catch(() => null);
  }, 700);
}

async function apiPost(path, payloadState) {
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Course-Review-CSRF': session.csrfToken,
    },
    body: JSON.stringify({ csrfToken: session.csrfToken, state: payloadState }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.code || `Request failed (${response.status})`);
    error.issues = body.issues || [];
    throw error;
  }
  return body;
}

function saveDraft({ quiet = false, snapshotState = null, sequentialTransaction = false } = {}) {
  if (!state) return Promise.resolve(null);
  if (sequentialSaveInFlight && !sequentialTransaction) {
    if (!quiet) toast('The current sequential approval is still saving.', 'info');
    return Promise.resolve(null);
  }
  window.clearTimeout(saveTimer);
  const snapshot = structuredClone(snapshotState || state);
  pendingSaves += 1;
  setSaveStatus('saving', 'Saving private draft...');
  const operation = saveChain.catch(() => null).then(() => apiPost('/api/draft', snapshot)).then((result) => {
    pendingSaves -= 1;
    setSaveStatus('saved', pendingSaves ? 'Saving newer changes...' : 'Draft saved locally');
    if (!quiet) toast('Private draft saved on this computer.');
    return result;
  }).catch((error) => {
    pendingSaves = Math.max(0, pendingSaves - 1);
    setSaveStatus('error', 'Draft could not be saved');
    toast(error.message, 'error');
    throw error;
  });
  saveChain = operation.catch(() => null);
  return operation;
}

function audioItems() {
  return session.audio.assets.map((asset) => ({
    ...asset,
    id: asset.assetId,
    kind: 'audio',
    status: state.audioReviews[asset.assetId]?.status || 'pending',
    searchable: searchIndex.audio.get(asset.assetId) || '',
  }));
}

function curriculumItems() {
  return session.curriculum.scopes.map((scope) => ({
    ...scope,
    kind: 'curriculum',
    status: state.curriculumReviews[scope.id]?.decision || 'pending',
    searchable: searchIndex.curriculum.get(scope.id) || '',
  }));
}

function itemComplete(item) {
  if (item.kind === 'audio') return audioValidation(state.audioReviews[item.id]) === '';
  return curriculumValidation(item, state.curriculumReviews[item.id]) === '';
}

function filteredItems() {
  const language = elements.languageFilter.value;
  const level = elements.levelFilter.value;
  const status = elements.statusFilter.value;
  const query = elements.searchFilter.value.trim().toLowerCase();
  const items = activeTab === 'audio' ? audioItems() : curriculumItems();
  return items.filter((item) => {
    if (language !== 'all' && item.language !== language) return false;
    if (level !== 'all' && String(item.level || '') !== level) return false;
    if (status === 'complete' && !itemComplete(item)) return false;
    if (status !== 'all' && status !== 'complete' && item.status !== status) return false;
    return !query || item.searchable.includes(query);
  });
}

function updateProgressBar(element, current, total) {
  element.setAttribute('aria-valuemax', String(total));
  element.setAttribute('aria-valuenow', String(current));
  const percentage = total ? Math.round((current / total) * 100) : 0;
  element.firstElementChild.style.width = `${percentage}%`;
}

function competenceComplete() {
  return session.languages.every((language) => {
    const value = state.competence[language];
    return session.proficiencies.includes(value?.proficiency) && value?.attested === true;
  });
}

function competenceAttestedFor(language) {
  const value = state.competence[language];
  return session.proficiencies.includes(value?.proficiency) && value?.attested === true;
}

function reviewComplete() {
  if (!competenceComplete()) return false;
  const audioComplete = session.audio.assets.every((asset) => (
    audioValidation(state.audioReviews[asset.assetId]) === ''
  ));
  const curriculumComplete = session.curriculum.scopes.every((scope) => (
    curriculumValidation(scope, state.curriculumReviews[scope.id]) === ''
  ));
  return audioComplete && curriculumComplete;
}

function renderProgress() {
  const audioDone = session.audio.assets.filter((asset) => (
    audioValidation(state.audioReviews[asset.assetId]) === ''
  )).length;
  const curriculumDone = session.curriculum.scopes.filter((scope) => (
    curriculumValidation(scope, state.curriculumReviews[scope.id]) === ''
  )).length;
  const audioTotal = session.audio.assets.length;
  const curriculumTotal = session.curriculum.scopes.length;
  elements.audioProgressCopy.textContent = `${audioDone} of ${audioTotal}`;
  elements.curriculumProgressCopy.textContent = `${curriculumDone} of ${curriculumTotal}`;
  updateProgressBar(elements.audioProgress, audioDone, audioTotal);
  updateProgressBar(elements.curriculumProgress, curriculumDone, curriculumTotal);
  const total = audioTotal + curriculumTotal;
  const done = audioDone + curriculumDone;
  const percentage = total ? Math.round((done / total) * 100) : 0;
  elements.totalProgressCopy.textContent = `${percentage}%`;
  elements.totalProgress.setAttribute('aria-valuenow', String(percentage));
  elements.totalProgress.firstElementChild.style.width = `${percentage}%`;
  elements.audioTabCount.textContent = String(audioTotal - audioDone);
  elements.curriculumTabCount.textContent = String(curriculumTotal - curriculumDone);
  const ready = reviewComplete();
  elements.export.disabled = !ready;
  elements.exportRequirement.textContent = ready
    ? 'All review evidence is complete. Export creates unsigned private evidence for operator signing.'
    : 'Export unlocks after competence is attested and every assigned item has a valid explicit decision.';
  renderQueue({ preserveActive: true });
}

function renderCompetence() {
  const cards = session.languages.map((language) => {
    const current = state.competence[language];
    const selectId = `competence-${language}`;
    const attestId = `attest-${language}`;
    const select = node('select', { id: selectId, name: selectId });
    select.append(node('option', { value: '', text: 'Select your real proficiency' }));
    for (const proficiency of session.proficiencies) {
      select.append(node('option', {
        value: proficiency,
        text: labelFor(proficiency),
        selected: current.proficiency === proficiency,
      }));
    }
    select.addEventListener('change', () => {
      current.proficiency = select.value;
      checkbox.disabled = !select.value;
      if (!select.value) {
        current.attested = false;
        checkbox.checked = false;
      }
      touchState();
    });
    const checkbox = node('input', {
      id: attestId,
      type: 'checkbox',
      checked: current.attested,
      disabled: !current.proficiency,
    });
    checkbox.addEventListener('change', () => {
      current.attested = checkbox.checked;
      touchState();
    });
    return node('article', { className: 'competence-card', dataset: { assigned: 'true' } }, [
      node('div', { className: 'competence-title-row' }, [
        node('h4', { text: language === 'en' ? 'English' : 'Spanish' }),
        node('span', { className: 'assignment-note', text: `${activeCountForLanguage(language)} assigned items` }),
      ]),
      node('label', { className: 'field-label', attrs: { for: selectId } }, [
        node('span', { text: 'Proficiency' }), select,
      ]),
      node('label', { className: 'attestation-label', attrs: { for: attestId } }, [
        checkbox,
        node('span', { text: `I truthfully attest this competence for ${language === 'en' ? 'English' : 'Spanish'}.` }),
      ]),
    ]);
  });
  elements.competence.replaceChildren(...cards);
}

function activeCountForLanguage(language) {
  return session.audio.assets.filter((asset) => asset.language === language).length
    + session.curriculum.scopes.filter((scope) => scope.language === language).length;
}

function statusLabel(status) {
  if (status === 'changes_requested') return 'Changes requested';
  return labelFor(status);
}

function renderQueue({ preserveActive = false } = {}) {
  if (!session || !state) return;
  visibleItems = filteredItems();
  if (!preserveActive || !visibleItems.some((item) => item.id === activeId)) {
    activeId = visibleItems[0]?.id || null;
  }
  elements.queueCount.textContent = `${visibleItems.length} shown`;
  elements.queue.replaceChildren(...visibleItems.map((item) => {
    const button = node('button', {
      className: 'queue-button',
      type: 'button',
      attrs: { 'aria-current': item.id === activeId ? 'true' : 'false' },
      onClick: () => {
        viewRevision += 1;
        activeId = item.id;
        renderQueue({ preserveActive: true });
        renderCurrentItem();
        elements.workspace.focus();
      },
    }, [
      node('span', { className: 'queue-button-title', text: item.id }),
      node('span', { className: 'queue-button-meta' }, [
        node('span', { className: 'queue-status-dot', dataset: { status: item.status }, attrs: { 'aria-hidden': 'true' } }),
        node('span', { text: `${item.language.toUpperCase()} / ${item.level || item.type || 'Scope'} / ${statusLabel(item.status)}` }),
      ]),
    ]);
    return node('li', { className: 'queue-item' }, button);
  }));
  const index = visibleItems.findIndex((item) => item.id === activeId);
  elements.previous.disabled = index <= 0;
  elements.next.disabled = index < 0 || index >= visibleItems.length - 1;
  if (!visibleItems.length) renderEmpty();
}

function renderEmpty() {
  refreshSequentialAction = () => {};
  elements.workspace.replaceChildren(node('div', { className: 'empty-state' }, [
    node('h3', { id: 'current-item-heading', text: 'No matching review items' }),
    node('p', { text: 'Clear or change the filters to return to the review queue.' }),
  ]));
}

function metaChips(item) {
  return node('div', { className: 'meta-list' }, [
    node('span', { className: 'meta-chip', text: item.language.toUpperCase() }),
    node('span', { className: 'meta-chip', text: item.level || item.type || 'Scope' }),
    node('span', { className: 'status-chip', text: statusLabel(item.status), dataset: { status: item.status } }),
  ]);
}

function checklist(checks, values, onChange, namePrefix) {
  return node('div', { className: 'check-list' }, checks.map((check) => {
    const labelId = `${namePrefix}-${check}-label`;
    const groupName = `${namePrefix}-${check}`;
    const pass = node('input', {
      type: 'radio',
      name: groupName,
      value: 'pass',
      checked: values[check] === true,
    });
    const issue = node('input', {
      type: 'radio',
      name: groupName,
      value: 'issue',
      checked: values[check] === false,
    });
    pass.addEventListener('change', () => { if (pass.checked) onChange(check, true); });
    issue.addEventListener('change', () => { if (issue.checked) onChange(check, false); });
    return node('div', { className: 'check-row' }, [
      node('span', {}, [
        node('span', { className: 'check-title', id: labelId, text: labelFor(check) }),
        node('span', { className: 'check-hint', text: 'Choose Pass or Issue only after examining this requirement.' }),
      ]),
      node('div', { className: 'check-choices', attrs: { role: 'group', 'aria-labelledby': labelId } }, [
        node('label', { className: 'check-choice' }, [pass, node('span', { text: 'Pass' })]),
        node('label', { className: 'check-choice check-choice-issue' }, [issue, node('span', { text: 'Issue' })]),
      ]),
    ]);
  }));
}

function decisionList({ name, values, selected, disabled = false, onChange }) {
  return node('div', { className: 'decision-list' }, values.map(({ value, title, hint }) => {
    const input = node('input', { type: 'radio', name, value, checked: selected === value, disabled });
    input.addEventListener('change', () => {
      if (input.checked) onChange(value);
    });
    return node('label', { className: 'decision-option' }, [
      input,
      node('span', {}, [
        node('span', { className: 'decision-title', text: title }),
        node('span', { className: 'decision-hint', text: hint }),
      ]),
    ]);
  }));
}

function sequentialApprovalAction({ kind, itemId, label, readyHint, blocker, onConfirm }) {
  const hintId = `sequential-${kind}-hint`;
  const hint = node('p', { className: 'sequential-review-hint', id: hintId });
  const button = node('button', {
    className: 'button button-primary sequential-review-button',
    type: 'button',
    text: label,
    dataset: { sequentialConfirm: kind, itemId },
    attrs: { 'aria-describedby': hintId },
    onClick: () => { Promise.resolve(onConfirm(button)).catch((error) => toast(error.message, 'error')); },
  });
  const refresh = () => {
    const reason = blocker();
    button.disabled = Boolean(reason);
    hint.textContent = reason || readyHint;
    hint.dataset.ready = String(!reason);
  };
  const element = node('div', { className: 'sequential-review-card' }, [
    node('div', {}, [
      node('p', { className: 'sequential-review-label', text: 'Sequential review mode' }),
      hint,
    ]),
    button,
  ]);
  element.hidden = !sequentialMode;
  refresh();
  return { button, element, refresh };
}

function setSequentialSaveInFlight(value) {
  sequentialSaveInFlight = value;
  elements.competence.inert = value;
  elements.workspace.inert = value;
  elements.workbenchCard.setAttribute('aria-busy', String(value));
  elements.save.disabled = value;
  if (value) elements.export.disabled = true;
}

async function confirmCurrentAndAdvance({ item, review, requiredChecks, kind, button }) {
  const viewRevisionBeforeSave = viewRevision;
  const nextId = nextIncompleteReviewId({
    items: [...visibleItems],
    currentId: item.id,
    isComplete: itemComplete,
  });
  const candidateState = structuredClone(state);
  const candidateReview = kind === 'audio'
    ? candidateState.audioReviews[item.id]
    : candidateState.curriculumReviews[item.id];
  const options = {
    review: candidateReview,
    requiredChecks,
    competenceAttested: competenceAttestedFor(item.language),
  };
  const result = kind === 'audio'
    ? confirmCleanAudioApproval(options)
    : confirmCleanCurriculumApproval(options);
  if (!result.ok) {
    toast(result.reason, 'error');
    return;
  }

  button.disabled = true;
  candidateState.updatedAt = new Date().toISOString();
  elements.workbenchHeading.focus();
  setSequentialSaveInFlight(true);
  let saved = false;
  try {
    await saveDraft({
      quiet: true,
      snapshotState: candidateState,
      sequentialTransaction: true,
    });
    saved = true;
  } catch {
  } finally {
    setSequentialSaveInFlight(false);
  }

  const viewUnchanged = viewRevision === viewRevisionBeforeSave;
  if (!saved) {
    refreshSequentialAction();
    if (viewUnchanged) {
      if (sequentialMode && document.contains(button)) button.focus();
      else elements.workspace.focus();
    }
    return;
  }

  restoreReviewSnapshot(review, candidateReview);
  state.updatedAt = candidateState.updatedAt;
  const activeBeforeProgress = activeId;
  const committedItemStillActive = activeTab === kind && activeId === item.id;
  if (viewUnchanged) {
    activeId = nextId || (visibleItems.some((entry) => entry.id === item.id) ? item.id : null);
  }
  renderProgress();
  if (viewUnchanged || committedItemStillActive || activeId !== activeBeforeProgress) renderCurrentItem();
  if (viewUnchanged) elements.workspace.focus();
  toast(viewUnchanged
    ? (nextId
      ? `${item.id} approved and saved. Next pending item: ${nextId}.`
      : `${item.id} approved and saved. No pending items remain in these filters.`)
    : `${item.id} approved and saved. Your newer review view was kept.`);
}

function issueEditor(review, onChange, label) {
  const textarea = node('textarea', {
    rows: 4,
    value: (review.unresolvedIssues || []).join('\n'),
    placeholder: 'One concrete issue per line. Leave empty only when approving.',
    attrs: { 'aria-label': label },
  });
  textarea.addEventListener('input', () => {
    review.unresolvedIssues = textarea.value.split(/\r?\n/u).map((item) => item.trim()).filter(Boolean);
    onChange();
  });
  return node('label', { className: 'field-label' }, [
    node('span', { text: 'Unresolved issues' }), textarea,
  ]);
}

function playedRatio(player) {
  if (!Number.isFinite(player.duration) || player.duration <= 0) return 0;
  let playedSeconds = 0;
  for (let index = 0; index < player.played.length; index += 1) {
    playedSeconds += Math.max(0, player.played.end(index) - player.played.start(index));
  }
  return Math.min(1, playedSeconds / player.duration);
}

function renderAudio(item) {
  const review = state.audioReviews[item.assetId];
  let sequentialAction = null;
  const player = node('audio', {
    className: 'audio-player',
    controls: true,
    preload: 'metadata',
    src: item.mediaUrl,
    attrs: {
      'aria-label': `Audio for ${item.assetId}`,
      controlslist: 'nodownload noplaybackrate',
      disableremoteplayback: '',
    },
  });
  const listeningStatus = node('div', {
    className: 'listen-status',
    dataset: { listened: String(review.listened) },
    attrs: { role: 'status' },
  });
  const updateListeningStatus = () => {
    listeningStatus.dataset.listened = String(review.listened);
    listeningStatus.replaceChildren(
      node('span', { className: 'listen-icon', text: review.listened ? '✓' : '○', attrs: { 'aria-hidden': 'true' } }),
      node('span', {}, [
        node('span', { className: 'check-title', text: review.listened ? 'Complete listening recorded' : 'Complete playback required' }),
        node('span', {
          className: 'check-hint',
          text: review.listened
            ? 'This item reached the end after at least 95% of its duration was played.'
            : 'Play the recording from beginning to end. Seeking does not count as complete listening.',
        }),
      ]),
    );
  };
  updateListeningStatus();
  const markListened = () => {
    if (review.listened || playedRatio(player) < 0.95) return;
    review.listened = true;
    touchState();
    updateListeningStatus();
    for (const input of elements.workspace.querySelectorAll('.decision-list input[type="radio"]')) {
      input.disabled = false;
    }
    sequentialAction?.refresh();
    renderValidationMessage(audioValidation(review));
  };
  player.addEventListener('ended', markListened);
  player.addEventListener('timeupdate', () => {
    if (Number.isFinite(player.duration) && player.duration > 0 && player.currentTime / player.duration >= 0.98) {
      markListened();
    }
  });
  const transcript = node('ol', { className: 'transcript-list' }, (item.transcript || []).map((turn) => {
    const speaker = String(turn.voiceProfile || '').endsWith('_b') ? 'b' : 'a';
    return node('li', { className: 'transcript-turn' }, [
      node('span', { className: 'speaker-chip', text: speaker.toUpperCase(), dataset: { speaker } }),
      node('p', { text: turn.text || '' }),
    ]);
  }));
  const checkControls = checklist(session.audio.checks, review.checks, (check, result) => {
    review.checks[check] = result;
    touchState();
    sequentialAction?.refresh();
    renderValidationMessage(audioValidation(review));
  }, `audio-check-${item.assetId}`);
  sequentialAction = sequentialApprovalAction({
    kind: 'audio',
    itemId: item.assetId,
    label: 'Every check passes — approve & next',
    readyHint: 'Your click confirms every listening check for this recording. Only this item will be approved.',
    blocker: () => cleanAudioApprovalBlocker({
      review,
      requiredChecks: session.audio.checks,
      competenceAttested: competenceAttestedFor(item.language),
    }),
    onConfirm: (button) => confirmCurrentAndAdvance({
      item,
      review,
      requiredChecks: session.audio.checks,
      kind: 'audio',
      button,
    }),
  });
  refreshSequentialAction = sequentialAction?.refresh || (() => {});
  const issueControl = issueEditor(review, () => {
    touchState();
    sequentialAction?.refresh();
    renderValidationMessage(audioValidation(review));
  }, `Issues for ${item.assetId}`);
  const validation = audioValidation(review);
  elements.workspace.replaceChildren(
    node('div', { className: 'item-heading-row' }, [
      node('div', {}, [node('p', { className: 'eyebrow', text: 'Listening review' }), node('h3', { id: 'current-item-heading', text: item.assetId })]),
      metaChips(item),
    ]),
    node('section', { className: 'section-block' }, [
      node('h4', { text: 'Listen to the complete recording' }),
      player,
      listeningStatus,
    ]),
    node('section', { className: 'section-block' }, [node('h4', { text: 'Transcript and voice turns' }), transcript]),
    node('fieldset', { className: 'section-block' }, [
      node('legend', { text: 'Listening checks' }),
      node('p', { className: 'section-intro', text: 'Evaluate each requirement separately. No result is selected automatically.' }),
      checkControls,
    ]),
    node('fieldset', { className: 'section-block' }, [
      node('legend', { text: 'Decision' }),
      sequentialAction?.element,
      decisionList({
        name: `audio-decision-${item.assetId}`,
        selected: review.status,
        disabled: !review.listened,
        values: [
          { value: 'approved', title: 'Approve this recording', hint: 'Every check must pass and no issue may remain.' },
          { value: 'rejected', title: 'Reject this recording', hint: 'Describe at least one issue so it can be regenerated or corrected.' },
        ],
        onChange: (value) => {
          review.status = value;
          touchState();
          renderCurrentItem();
        },
      }),
      issueControl,
      validationMessage(validation),
    ]),
  );
}

function audioValidation(review) {
  if (!review) return 'This audio review is unavailable.';
  if (!review.listened) return 'Listen to the complete recording before deciding.';
  if (review.status === 'pending') return 'Choose an explicit approval or rejection.';
  if (session.audio.checks.some((check) => typeof review.checks[check] !== 'boolean')) {
    return 'Evaluate every listening check as Pass or Issue.';
  }
  if (review.status === 'approved' && session.audio.checks.some((check) => review.checks[check] !== true)) {
    return 'Every listening check must pass before approval.';
  }
  if (review.status === 'approved' && review.unresolvedIssues.length) return 'Approved recordings cannot have unresolved issues.';
  if (review.status === 'rejected' && !session.audio.checks.some((check) => review.checks[check] === false)) {
    return 'Mark at least one listening check as Issue before rejecting.';
  }
  if (review.status === 'rejected' && !review.unresolvedIssues.length) return 'Explain at least one reason for rejection.';
  return '';
}

function validationMessage(message) {
  return node('p', {
    className: 'validation-message',
    text: message,
    hidden: !message,
    attrs: { role: 'status', 'data-validation-message': 'true' },
  });
}

function renderValidationMessage(message) {
  const current = elements.workspace.querySelector('[data-validation-message="true"]');
  if (!current) return;
  current.textContent = message;
  current.hidden = !message;
  renderProgress();
}

function materialTree(value, key = 'Review material', depth = 0) {
  if (value == null || typeof value !== 'object') {
    return node('div', { className: 'material-value-row' }, [
      node('span', { className: 'material-key', text: labelFor(key) }),
      node('span', { className: 'material-value', text: value == null ? 'None' : String(value) }),
    ]);
  }
  const entries = Array.isArray(value) ? value.map((item, index) => [String(index + 1), item]) : Object.entries(value);
  const details = node('details', { className: 'material-node', open: depth < 1 }, [
    node('summary', { text: `${labelFor(key)} (${entries.length})` }),
  ]);
  const body = node('div', { className: 'material-node-body' });
  details.append(body);
  let built = false;
  const buildChildren = () => {
    if (built) return;
    built = true;
    for (const [childKey, child] of entries) body.append(materialTree(child, childKey, depth + 1));
  };
  if (details.open) buildChildren();
  details.addEventListener('toggle', () => { if (details.open) buildChildren(); });
  return details;
}

function renderCurriculum(item) {
  const review = state.curriculumReviews[item.id];
  const validation = curriculumValidation(item, review);
  let sequentialAction = null;
  const checkControls = checklist(item.requiredChecks, review.checks, (check, result) => {
    review.checks[check] = result;
    touchState();
    sequentialAction?.refresh();
    renderValidationMessage(curriculumValidation(item, review));
  }, `curriculum-check-${item.id}`);
  sequentialAction = sequentialApprovalAction({
    kind: 'curriculum',
    itemId: item.id,
    label: 'I reviewed this scope — approve & next',
    readyHint: 'Your click confirms every required check for this scope. Only this item will be approved.',
    blocker: () => cleanCurriculumApprovalBlocker({
      review,
      requiredChecks: item.requiredChecks,
      competenceAttested: competenceAttestedFor(item.language),
    }),
    onConfirm: (button) => confirmCurrentAndAdvance({
      item,
      review,
      requiredChecks: item.requiredChecks,
      kind: 'curriculum',
      button,
    }),
  });
  refreshSequentialAction = sequentialAction?.refresh || (() => {});
  const issueControl = issueEditor(review, () => {
    touchState();
    sequentialAction?.refresh();
    renderValidationMessage(curriculumValidation(item, review));
  }, `Issues for ${item.id}`);
  elements.workspace.replaceChildren(
    node('div', { className: 'item-heading-row' }, [
      node('div', {}, [node('p', { className: 'eyebrow', text: 'Curriculum review' }), node('h3', { id: 'current-item-heading', text: item.id })]),
      metaChips(item),
    ]),
    node('section', { className: 'section-block' }, [
      node('h4', { text: 'Hash-bound review material' }),
      node('p', { className: 'section-intro', text: 'Review the complete material below. The exported decision is bound to this scope hash.' }),
      node('div', { className: 'material-viewer' }, materialTree(item.reviewMaterial || {}, 'Course material')),
    ]),
    node('fieldset', { className: 'section-block' }, [
      node('legend', { text: 'Curriculum checks' }),
      checkControls,
    ]),
    node('fieldset', { className: 'section-block' }, [
      node('legend', { text: 'Decision' }),
      sequentialAction?.element,
      decisionList({
        name: `curriculum-decision-${item.id}`,
        selected: review.decision,
        values: [
          { value: 'approved', title: 'Approve this scope', hint: 'Every required check must pass and no issue may remain.' },
          { value: 'changes_requested', title: 'Request changes', hint: 'Describe each correction required before approval.' },
          { value: 'rejected', title: 'Reject this scope', hint: 'Use when the material cannot be approved through bounded corrections.' },
        ],
        onChange: (value) => {
          review.decision = value;
          touchState();
          renderCurrentItem();
        },
      }),
      issueControl,
      validationMessage(validation),
    ]),
  );
}

function curriculumValidation(item, review) {
  if (!review) return 'This curriculum review is unavailable.';
  if (review.decision === 'pending') return 'Choose an explicit decision for this scope.';
  if (item.requiredChecks.some((check) => typeof review.checks[check] !== 'boolean')) {
    return 'Evaluate every curriculum check as Pass or Issue.';
  }
  if (review.decision === 'approved' && item.requiredChecks.some((check) => review.checks[check] !== true)) {
    return 'Every curriculum check must pass before approval.';
  }
  if (review.decision === 'approved' && review.unresolvedIssues.length) return 'Approved scopes cannot have unresolved issues.';
  if (review.decision !== 'approved' && !item.requiredChecks.some((check) => review.checks[check] === false)) {
    return 'Mark at least one curriculum check as Issue for this decision.';
  }
  if (review.decision !== 'approved' && !review.unresolvedIssues.length) return 'Explain at least one requested change or rejection reason.';
  return '';
}

function renderCurrentItem() {
  if (!activeId) {
    renderEmpty();
    return;
  }
  const item = (activeTab === 'audio' ? audioItems() : curriculumItems()).find((entry) => entry.id === activeId);
  if (!item) {
    renderEmpty();
    return;
  }
  if (activeTab === 'audio') renderAudio(item);
  else renderCurriculum(item);
  renderQueue({ preserveActive: true });
}

function setTab(tab) {
  viewRevision += 1;
  activeTab = tab;
  for (const [name, button] of [['audio', elements.audioTab], ['curriculum', elements.curriculumTab]]) {
    const selected = name === tab;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  elements.workspace.setAttribute('aria-labelledby', tab === 'audio' ? 'audio-tab' : 'curriculum-tab');
  elements.statusFilter.value = 'all';
  activeId = null;
  renderQueue();
  renderCurrentItem();
}

function moveItem(offset) {
  const index = visibleItems.findIndex((item) => item.id === activeId);
  const target = visibleItems[index + offset];
  if (!target) return;
  viewRevision += 1;
  activeId = target.id;
  renderCurrentItem();
  elements.workspace.focus();
}

function populateFilters() {
  for (const language of session.languages) {
    elements.languageFilter.append(node('option', { value: language, text: language === 'en' ? 'English' : 'Spanish' }));
  }
  const levels = [...new Set([
    ...session.audio.assets.map((asset) => asset.level),
    ...session.curriculum.scopes.map((scope) => scope.level),
  ].filter(Boolean))].sort();
  for (const level of levels) elements.levelFilter.append(node('option', { value: level, text: level }));
}

function wireEvents() {
  elements.audioTab.addEventListener('click', () => setTab('audio'));
  elements.curriculumTab.addEventListener('click', () => setTab('curriculum'));
  elements.sequentialMode.addEventListener('change', () => {
    viewRevision += 1;
    sequentialMode = elements.sequentialMode.checked;
    if (session && state) {
      const action = elements.workspace.querySelector('.sequential-review-card');
      if (action) action.hidden = !sequentialMode;
      refreshSequentialAction();
    }
    toast(sequentialMode
      ? 'Sequential review mode enabled. Every approval still requires one explicit current-item confirmation.'
      : 'Sequential review mode disabled.');
  });
  for (const [name, button] of [['audio', elements.audioTab], ['curriculum', elements.curriculumTab]]) {
    button.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const target = event.key === 'ArrowLeft' || event.key === 'Home'
        ? ['audio', elements.audioTab]
        : ['curriculum', elements.curriculumTab];
      if (target[0] !== name) setTab(target[0]);
      target[1].focus();
    });
  }
  elements.filterForm.addEventListener('submit', (event) => event.preventDefault());
  for (const input of [elements.languageFilter, elements.levelFilter, elements.statusFilter]) {
    input.addEventListener('change', () => {
      viewRevision += 1;
      activeId = null;
      renderQueue();
      renderCurrentItem();
    });
  }
  elements.searchFilter.addEventListener('input', () => {
    viewRevision += 1;
    activeId = null;
    renderQueue();
    renderCurrentItem();
  });
  elements.clearFilters.addEventListener('click', () => {
    viewRevision += 1;
    elements.languageFilter.value = 'all';
    elements.levelFilter.value = 'all';
    elements.statusFilter.value = 'all';
    elements.searchFilter.value = '';
    activeId = null;
    renderQueue();
    renderCurrentItem();
  });
  elements.previous.addEventListener('click', () => moveItem(-1));
  elements.next.addEventListener('click', () => moveItem(1));
  elements.save.addEventListener('click', () => { saveDraft().catch(() => null); });
  elements.export.addEventListener('click', async () => {
    if (!reviewComplete()) return;
    elements.export.disabled = true;
    try {
      await saveDraft({ quiet: true });
      const result = await apiPost('/api/export', structuredClone(state));
      elements.exportRequirement.textContent = `Export ${result.exportId} created privately with ${result.files.length} files.`;
      toast('Completed unsigned review evidence exported locally.');
    } catch (error) {
      const detail = error.issues?.[0] ? `${error.message}: ${error.issues[0]}` : error.message;
      toast(detail, 'error');
    } finally {
      elements.export.disabled = !reviewComplete();
    }
  });
  elements.helpButton.addEventListener('click', () => elements.help.showModal());
  elements.closeHelp.addEventListener('click', () => elements.help.close());
  document.addEventListener('keydown', (event) => {
    const tag = document.activeElement?.tagName;
    const editing = ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(tag);
    if (event.key === '1' && !editing) setTab('audio');
    else if (event.key === '2' && !editing) setTab('curriculum');
    else if ((event.key.toLowerCase() === 'j' || event.key === 'ArrowRight') && !editing) moveItem(1);
    else if ((event.key.toLowerCase() === 'k' || event.key === 'ArrowLeft') && !editing) moveItem(-1);
    else if (event.key.toLowerCase() === 's' && !editing) {
      event.preventDefault();
      saveDraft().catch(() => null);
    } else if (event.key === ' ' && !editing && activeTab === 'audio') {
      const player = elements.workspace.querySelector('audio');
      if (player) {
        event.preventDefault();
        if (player.paused) player.play().catch(() => null);
        else player.pause();
      }
    }
  });
}

async function load() {
  try {
    const response = await fetch('/api/session', { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Could not load private assignment (${response.status})`);
    session = await response.json();
    state = session.state;
    if (!state || state.schema !== 'CourseReviewWorkbenchStateV2') throw new Error('Private draft schema is invalid.');
    for (const asset of session.audio.assets) {
      searchIndex.audio.set(asset.assetId, `${asset.assetId} ${asset.language} ${asset.level} ${(asset.transcript || [])
        .map((turn) => turn.text).join(' ')}`.toLowerCase());
    }
    for (const scope of session.curriculum.scopes) {
      searchIndex.curriculum.set(scope.id, `${scope.id} ${scope.language} ${scope.level || ''} ${scope.type || ''} ${scope.cohort || ''}`.toLowerCase());
    }
    elements.reviewerId.textContent = session.reviewerId;
    elements.app.dataset.status = 'ready';
    elements.save.disabled = false;
    elements.sequentialMode.disabled = false;
    populateFilters();
    renderCompetence();
    renderProgress();
    setTab('audio');
    setSaveStatus('saved', 'Private draft loaded');
  } catch (error) {
    elements.app.dataset.status = 'error';
    elements.workspace.replaceChildren(node('div', { className: 'error-state' }, [
      node('h3', { id: 'current-item-heading', text: 'The private assignment could not be loaded' }),
      node('p', { text: error.message }),
    ]));
    setSaveStatus('error', 'Assignment unavailable');
  }
}

wireEvents();
load();
