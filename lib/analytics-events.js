// Shared analytics event contract for Firestore telemetry and curated GA4
// forwarding. Keep event names snake_case so they stay readable in GA4.

export const ANALYTICS_EVENT_TYPES = [
  'acquisition_entry',
  'app_open',
  'ask_llm_prompt_copied',
  'ask_llm_prompt_opened',
  'auth_error',
  'auth_redirect_fallback',
  'activity_recommendation_clicked',
  'activity_recommendation_shown',
  'activity_save_failed',
  'activity_save_reconciled',
  'badge_unlocked',
  'blog_cta_click',
  'chat_bubble_game',
  'chat_clip_coach_ready',
  'chat_correction_game_cta',
  'chat_lang_change',
  'chat_level_change',
  'chat_mode_change',
  'chat_persona_change',
  'chat_play_as_game',
  'chat_provider_failover',
  'chat_scene_strip_click',
  'chat_shadow_started',
  'chat_switch_to_voice',
  'chat_turn_complete',
  'chat_turn_start',
  'checkout_abandoned',
  'checkout_completed',
  'checkout_started',
  'course_beta_dashboard_open',
  'course_session_abandoned',
  'course_session_completed',
  'course_session_shown',
  'course_session_started',
  'course_session_step_completed',
  'daily_goal_met',
  'experiment_exposure',
  'error_chat',
  'error_other',
  'error_stt',
  'error_tts',
  'error_voice2',
  'first_practice_complete',
  'first_practice_start',
  'game_completed',
  'game_content_unavailable',
  'game_opened',
  'game_sfx_unavailable',
  'google_account_linked',
  'home_fresh_start_cta',
  'home_fresh_start_shown',
  'home_next_action_shown',
  'home_next_click',
  'home_open_vocab',
  'home_phrase_practice',
  'home_roadmap_open',
  'home_placement_banner_cta',
  'home_placement_banner_dismiss',
  'home_skill_cta',
  'home_skills_coldstart_cta',
  'home_skills_coldstart_shown',
  'home_streak_zero_cta',
  'home_tip_cta',
  'home_tip_dismiss',
  'home_tip_shown',
  'home_tree_coldstart_cta',
  'home_tree_coldstart_shown',
  'home_viewed',
  'home_word_listen',
  'home_word_practice',
  'learn_hub_cta_click',
  'learn_lesson_opened',
  'learn_library_collection_changed',
  'learn_library_filter_changed',
  'learn_library_filters_cleared',
  'learn_tab_selected',
  'lesson_complete',
  'lesson_mastery_checked',
  'lesson_start',
  'lesson_view',
  'level_up',
  'learning_reminder_cta_opened',
  'learning_reminder_program_started',
  'learning_reminder_prompt_claimed',
  'learning_reminder_prompt_dismissed',
  'learning_reminder_prompt_never_ask',
  'learning_reminder_prompt_shown',
  'learning_reminder_settings_action',
  'media_audio_fallback',
  'media_capability_blocked',
  'media_generation_result',
  'mission_card_clicked',
  'mission_completed',
  'mission_repair_started',
  'mission_saved',
  'mission_started',
  'mission_step_completed',
  'onboarding_plan_generate_start',
  'onboarding_plan_generate_success',
  'onboarding_step_complete',
  'onboarding_step_view',
  'persona_changed',
  'placement_abandoned',
  'placement_answered',
  'placement_answer_error',
  'placement_bad_item',
  'placement_completed',
  'placement_completion_unknown',
  'placement_complete_error',
  'placement_me_fetch_failed',
  'placement_plan_regeneration_completed',
  'placement_plan_regeneration_failed',
  'placement_prompt_completed',
  'placement_prompt_dismissed',
  'placement_prompt_language_switch_click',
  'placement_prompt_retake_click',
  'placement_prompt_shown',
  'placement_speaking_answer_error',
  'placement_speaking_error',
  'placement_speaking_skip_error',
  'placement_speaking_start_error',
  'placement_stage_reached',
  'placement_started',
  'placement_start_error',
  'play_collection_clicked',
  'pwa_install_accepted',
  'pwa_install_dismissed',
  'pwa_install_prompt_shown',
  'pwa_installed',
  'prompt_dismissed',
  'prompt_abandoned',
  'prompt_library_opened',
  'prompt_selected',
  'prompt_used_text',
  'prompt_used_voice',
  'repair_completed',
  'repair_started',
  'retention_next_action_clicked',
  'retention_challenge_prompt_shown',
  'retention_challenge_queued',
  'retention_challenge_start_failed',
  'retention_challenge_started',
  'retention_challenge_stopped',
  'review_due_completed',
  'review_due_started',
  'practice_mixed_completed',
  'practice_mixed_opened',
  'practice_mastery_submitted',
  'practice_scenario_error',
  'practice_scenario_open',
  'public_cta_click',
  'referral_joined',
  'returning_user_resume',
  'roadmap_action_clicked',
  'roadmap_opened',
  'signin_google',
  'sign_up',
  'signup_start',
  'signup_sync_result',
  'signup_google',
  'skill_tree_create_plan',
  'skill_tree_node_locked',
  'skill_tree_node_tap',
  'skill_tree_view',
  'streak_break_detected',
  'streak_extended',
  'streak_freeze_auto_burned',
  'streak_lost',
  'streak_milestone_share',
  'streak_milestone_view',
  'support_claim_click',
  'support_claim_failed',
  'support_claim_matched',
  'support_claim_unmatched',
  'support_prompt_dismissed',
  'support_prompt_donate',
  'support_prompt_shown',
  'talk_mode_switch',
  'talk_coachmark_dismiss',
  'talk_coachmark_shown',
  'today_viewed',
  'view_changed',
  'vocab_deck_changed',
  'vocab_activity_opened',
  'vocab_lab_generated',
  'vocab_lab_saved',
  'vocab_mode_changed',
  'vocab_opened',
  'voice2_captions_bilingual',
  'voice2_captions_toggle',
  'voice2_audio_activation_required',
  'voice2_audio_activation_result',
  'voice2_audio_recovery_required',
  'voice2_audio_recovered',
  'voice2_acting_cue',
  'voice2_connect_failed',
  'voice2_continue_in_chat',
  'voice2_correction_uptake',
  'voice2_lang_change',
  'voice2_language_switch',
  'voice2_language_switch_failed',
  'voice2_latency_summary',
  'voice2_mic_help_shown',
  'voice2_opener_clip_failed',
  'voice2_opener_clip_played',
  'voice2_opener_clip_unavailable',
  'voice2_speech_interrupt',
  'voice2_level_change',
  'voice2_minute_consumed',
  'voice2_persona_changed',
  'voice2_persona_voice_fallback',
  'voice2_pronunciation_scored',
  'voice2_recording_cancelled',
  'voice2_audio_watchdog_stop',
  'voice2_realtime_final_duplicate_suppressed',
  'voice2_realtime_stt_fallback',
  'voice2_realtime_stt_reconnect',
  'voice2_realtime_stt_started',
  'voice2_lifecycle_park',
  'voice2_replay_as_echo_rush',
  'voice2_session_completed',
  'voice2_session_end',
  'voice2_session_health',
  'voice2_session_start',
  'voice2_self_repair',
  'voice2_summary_phrase_saved',
  'voice2_tts_chunk_duplicate_suppressed',
  'voice2_tts_degraded',
  'voice2_tts_websocket_chunk',
  'voice2_tts_websocket_fallback',
  'voice2_tts_websocket_ready',
  'voice2_token_issued',
  'voice2_turn_complete',
  'voice2_turn_duplicate_suppressed',
  'voice2_turn_timeout',
  'voice2_user_interrupt',
  'voice2_voice_config_missing',
  'voice_summary_donate',
  'voice_summary_donate_click',
  'voice_session_ended',
  'voice_session_started',
  'web_vital',
  'xp_awarded',
  'you_tab_switch',
];

export const ALLOWED_ANALYTICS_EVENTS = new Set(ANALYTICS_EVENT_TYPES);

export const GA4_EVENT_TYPES = new Set([
  'acquisition_entry',
  'app_open',
  'ask_llm_prompt_copied',
  'ask_llm_prompt_opened',
  'auth_error',
  'auth_redirect_fallback',
  'blog_cta_click',
  'chat_turn_complete',
  'chat_turn_start',
  'checkout_abandoned',
  'checkout_completed',
  'checkout_started',
  'course_beta_dashboard_open',
  'course_session_completed',
  'course_session_started',
  'experiment_exposure',
  'first_practice_complete',
  'first_practice_start',
  'game_completed',
  'game_opened',
  'game_sfx_unavailable',
  'google_account_linked',
  'learn_hub_cta_click',
  'lesson_complete',
  'lesson_start',
  'learning_reminder_cta_opened',
  'learning_reminder_program_started',
  'learning_reminder_prompt_shown',
  'onboarding_plan_generate_start',
  'onboarding_plan_generate_success',
  'onboarding_step_complete',
  'onboarding_step_view',
  'placement_abandoned',
  'placement_completed',
  'placement_prompt_completed',
  'placement_prompt_retake_click',
  'placement_prompt_shown',
  'placement_started',
  'pwa_install_accepted',
  'pwa_install_prompt_shown',
  'pwa_installed',
  'prompt_selected',
  'prompt_used_text',
  'prompt_used_voice',
  'repair_completed',
  'repair_started',
  'review_due_completed',
  'review_due_started',
  'roadmap_action_clicked',
  'roadmap_opened',
  'practice_mixed_completed',
  'practice_mixed_opened',
  'public_cta_click',
  'referral_joined',
  'returning_user_resume',
  'retention_challenge_prompt_shown',
  'retention_challenge_queued',
  'retention_challenge_started',
  'signin_google',
  'sign_up',
  'signup_start',
  'signup_sync_result',
  'signup_google',
  'streak_freeze_auto_burned',
  'support_claim_click',
  'support_claim_failed',
  'support_claim_matched',
  'support_prompt_donate',
  'today_viewed',
  'voice_summary_donate',
  'voice_summary_donate_click',
  'voice2_session_completed',
  'voice2_session_end',
  'voice2_session_start',
  'voice2_session_health',
  'voice2_summary_phrase_saved',
  'web_vital',
]);

const GA4_META_KEYS = new Set([
  'metric', 'unit', 'route', 'mode', 'build',
  'server_preparation_ms', 'provider_headers_ms', 'provider_first_token_ms',
  'provider_complete_ms', 'request_first_token_ms', 'tts_first_byte_ms',
  'committed_to_audio_ms', 'microphone_rearm_delay_ms',
  'os', 'browser', 'engine', 'stt_mode', 'realtime_fallbacks', 'tts_errors',
  'lifecycle_parks', 'first_audio_ms', 'failure_code',
  'blockReason',
  'category',
  'content_locale',
  'content_slug',
  'content_type',
  'classification_version',
  'original_source',
  'original_medium',
  'ai_assistance',
  'ai_provider',
  'device_category',
  'entry_source',
  'error_code',
  'flow',
  'goal_count',
  'kind',
  'landing_path',
  'lang',
  'language',
  'level',
  'medium',
  'method',
  'minutes',
  'name',
  'nativeLanguage',
  'navigationType',
  'provider',
  'profile_created',
  'rating',
  'reason',
  'referrer_host',
  'result',
  'score',
  'skill',
  'source',
  'source_path',
  'source_route',
  'status',
  'step',
  'surface',
  'target_language',
  'targetLanguage',
  'turns',
  'value',
  'which',
  'utm_campaign',
  'utm_content',
  'utm_medium',
  'utm_source',
  'utm_term',
]);

const DENY_META_KEY = /(?:email|mail|name|display|uid|token|secret|auth|password|prompt|message|text|transcript|writing|audio(?:_?base64)?|content|body|input|output|conversation|cid|lessonId|id)$/i;
const SAFE_META_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const ALLOWED_UTM_META_KEYS = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']);
const ANALYTICS_EVENT_ID = /^evt_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const FIREBASE_AUTH_ERROR_CATEGORIES = new Map([
  ['account-exists-with-different-credential', 'provider_conflict'],
  ['cancelled-popup-request', 'cancelled'],
  ['email-already-in-use', 'account_exists'],
  ['internal-error', 'service_error'],
  ['invalid-credential', 'invalid_credential'],
  ['invalid-email', 'invalid_email'],
  ['network-request-failed', 'network'],
  ['operation-not-allowed', 'configuration'],
  ['operation-not-supported-in-this-environment', 'popup_unsupported'],
  ['popup-blocked', 'popup_blocked'],
  ['web-storage-unsupported', 'storage_unsupported'],
  ['popup-closed-by-user', 'cancelled'],
  ['quota-exceeded', 'rate_limited'],
  ['too-many-requests', 'rate_limited'],
  ['unauthorized-domain', 'configuration'],
  ['unavailable', 'unavailable'],
  ['user-disabled', 'user_disabled'],
  ['weak-password', 'weak_password'],
]);

export function classifyFirebaseAuthError(value) {
  const code = String(value || '').trim().toLowerCase().replace(/^auth\//, '');
  return FIREBASE_AUTH_ERROR_CATEGORIES.get(code) || 'other';
}

export function createAnalyticsEventId(_now = Date.now(), random = Math.random) {
  try {
    const nativeId = globalThis.crypto?.randomUUID?.();
    if (nativeId && ANALYTICS_EVENT_ID.test(`evt_${nativeId}`)) return `evt_${nativeId}`;
  } catch { /* use a local random v4 UUID fallback */ }
  const uuid = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (token) => {
    const nibble = Math.floor(Math.max(0, Math.min(0.999999999999, Number(random()) || 0)) * 16);
    return (token === 'x' ? nibble : ((nibble & 0x3) | 0x8)).toString(16);
  });
  return `evt_${uuid}`;
}

export function sanitizeAnalyticsEventId(value) {
  const candidate = String(value || '').trim();
  return ANALYTICS_EVENT_ID.test(candidate) ? candidate : '';
}

/**
 * Builds a per-account browser marker without persisting the Firebase UID.
 * This is a client-side noise guard only; /api/track remains the authoritative
 * cross-device deduplication boundary for activation milestones.
 */
export function createScopedAnalyticsMarkerKey(base, uid, version = 'v1') {
  const safeBase = String(base || '').trim();
  const safeVersion = String(version || '').trim().toLowerCase();
  const userId = String(uid || '').trim();
  if (!/^[a-z][a-z0-9._-]{0,79}$/i.test(safeBase)
    || !/^[a-z0-9][a-z0-9._-]{0,15}$/.test(safeVersion)
    || !userId
    || userId.length > 128) return '';

  let primary = 0x811c9dc5;
  let secondary = 0x9e3779b9;
  for (let index = 0; index < userId.length; index++) {
    const code = userId.charCodeAt(index);
    primary = Math.imul(primary ^ code, 0x01000193);
    secondary = Math.imul(secondary ^ code, 0x85ebca6b);
  }
  const scope = `${(primary >>> 0).toString(36)}-${(secondary >>> 0).toString(36)}`;
  return `${safeBase}.${safeVersion}.${scope}`;
}

/**
 * In-memory delivery queue used by browser analytics. IDs remain reserved while
 * a batch is in flight, so a retry or duplicate enqueue cannot create a second
 * delivery. Age, size, and attempt caps keep auth-readiness retries bounded.
 */
export function createAnalyticsDeliveryQueue({
  maxSize = 100,
  maxAttempts = 6,
  maxAgeMs = 30_000,
} = {}) {
  const sizeLimit = Math.max(1, Math.min(500, Number(maxSize) || 100));
  const attemptLimit = Math.max(1, Math.min(20, Number(maxAttempts) || 6));
  const ageLimit = Math.max(1_000, Math.min(120_000, Number(maxAgeMs) || 30_000));
  let pending = [];
  const reservedIds = new Set();

  const forget = (event) => reservedIds.delete(event?.id);
  const expired = (event, now) => now - Number(event?.queuedAt || 0) > ageLimit;
  const prune = (now) => {
    pending = pending.filter((event) => {
      if (!expired(event, now)) return true;
      forget(event);
      return false;
    });
  };

  return {
    enqueue(event, now = Date.now()) {
      prune(now);
      const id = sanitizeAnalyticsEventId(event?.id);
      if (!id || reservedIds.has(id)) return false;
      while (reservedIds.size >= sizeLimit && pending.length) forget(pending.shift());
      if (reservedIds.size >= sizeLimit) return false;
      pending.push({
        ...event,
        id,
        attempts: Math.max(0, Number(event?.attempts) || 0),
        queuedAt: Number(event?.queuedAt) || now,
      });
      reservedIds.add(id);
      return true;
    },
    take(limit = 50, now = Date.now()) {
      prune(now);
      return pending.splice(0, Math.max(1, Math.min(50, Number(limit) || 50)));
    },
    acknowledge(batch = []) {
      for (const event of batch) forget(event);
    },
    retry(batch = [], now = Date.now()) {
      const retryable = [];
      for (const event of batch) {
        const next = { ...event, attempts: Math.max(0, Number(event?.attempts) || 0) + 1 };
        if (next.attempts >= attemptLimit || expired(next, now)) {
          forget(next);
          continue;
        }
        retryable.push(next);
      }
      pending = [...retryable, ...pending];
      prune(now);
      return retryable.length;
    },
    get size() {
      return pending.length;
    },
    get reservedSize() {
      return reservedIds.size;
    },
  };
}

export function sanitizeCampaignValue(value) {
  if (!['string', 'number'].includes(typeof value)) return '';
  const candidate = String(value).trim();
  if (!candidate || candidate.length > 64) return '';
  if (/[\u0000-\u001f\u007f@/?#&=\\:{}<>\[\]|"';,%]/.test(candidate)) return '';
  if (!/^[A-Za-z0-9]+(?:[ ._-][A-Za-z0-9]+)*$/.test(candidate)) return '';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate)) return '';
  if (/^\d{12,}$/.test(candidate) || /^[0-9a-f]{20,}$/i.test(candidate)) return '';
  if (/^(?:sk|pk|api|token|secret|auth|session)[_-][A-Za-z0-9_-]{8,}$/i.test(candidate)) return '';
  if (/^[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/.test(candidate)) return '';
  const suspiciousChunk = candidate.split(/[ ._-]/).some((chunk) => (
    chunk.length >= 20
    && /[A-Za-z]/.test(chunk)
    && /\d/.test(chunk)
    && (/[a-z]/.test(chunk) && /[A-Z]/.test(chunk) || new Set(chunk.toLowerCase()).size >= 14)
  ));
  return suspiciousChunk ? '' : candidate;
}

export function isAllowedAnalyticsEvent(type) {
  return typeof type === 'string' && ALLOWED_ANALYTICS_EVENTS.has(type);
}

export function shouldForwardToGa4(type) {
  return typeof type === 'string' && GA4_EVENT_TYPES.has(type);
}

export function sanitizeAnalyticsMeta(meta = {}, { forGa4 = false } = {}) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
  const safe = {};
  for (const [rawKey, rawValue] of Object.entries(meta)) {
    const key = String(rawKey || '').trim();
    if (!SAFE_META_KEY.test(key) || (DENY_META_KEY.test(key) && !ALLOWED_UTM_META_KEYS.has(key))) continue;
    if (ALLOWED_UTM_META_KEYS.has(key)) {
      const campaignValue = sanitizeCampaignValue(rawValue);
      if (campaignValue) safe[key] = campaignValue;
      continue;
    }
    if (forGa4 && !GA4_META_KEYS.has(key)) continue;
    if (rawValue === null || rawValue === undefined) continue;
    if (!['string', 'number', 'boolean'].includes(typeof rawValue)) continue;
    if (typeof rawValue === 'number' && !Number.isFinite(rawValue)) continue;
    safe[key] = String(rawValue).slice(0, 160);
  }
  return safe;
}
