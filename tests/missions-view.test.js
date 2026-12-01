import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('/i18n/index.js', () => ({ t: () => undefined }));
vi.mock('../app/api.js', () => ({ api: vi.fn(), apiBinary: vi.fn() }));
vi.mock('../app/router.js', () => ({ navigate: vi.fn() }));
vi.mock('../app/lib/audio.js', () => ({ playAudioStream: vi.fn() }));
vi.mock('../app/lib/motion.js', () => ({ pageEnter: vi.fn(), staggerCards: vi.fn() }));
vi.mock('../app/lib/analytics.js', () => ({ trackEvent: vi.fn() }));
vi.mock('../app/lib/learningReminders.js', () => ({ offerLearningReminderAfterValueMoment: vi.fn() }));
vi.mock('../app/components/toast.js', () => ({ showToast: vi.fn() }));
vi.mock('../app/components/skeleton.js', () => ({ skeletonHTML: () => '<div class="skeleton"></div>' }));

const { __missionsViewTest } = await import('../app/views/missions.js');
const source = fs.readFileSync(path.resolve('app/views/missions.js'), 'utf8');

describe('Mission Rooms view contract', () => {
  it('uses unique request IDs for idempotent API actions', () => {
    expect(__missionsViewTest.requestId('step')).toMatch(/^step:.{6,}$/);
    expect(__missionsViewTest.requestId('step')).not.toBe(__missionsViewTest.requestId('step'));
    const session = { pendingRequests: new Map() };
    const first = __missionsViewTest.pendingRequestId(session, 'step:a:one', 'step');
    expect(__missionsViewTest.pendingRequestId(session, 'step:a:one', 'step')).toBe(first);
    expect(__missionsViewTest.pendingRequestId(session, 'step:a:two', 'step')).not.toBe(first);
  });

  it('wires every resumable mission action to the authenticated API', () => {
    for (const action of ['state', 'start_run', 'record_evidence', 'submit_step', 'advance_step', 'save_exit', 'complete_run']) {
      expect(source).toContain(action);
    }
  });

  it('sends transient audio for server-scored mission pronunciation evidence', () => {
    expect(source).toContain("api('/api/pronunciation'");
    expect(source).toContain('audioBase64');
    expect(source).toContain('missionAttemptId: run.attemptId');
    expect(source).toContain('missionStepId: step.id');
    expect(source).toContain("verifiedEvidence?.authority !== 'pronunciation_api'");
    expect(source).toContain('verifiedEvidence.id');
  });

  it('rejects stale async work and always detaches the recorder callback on unmount', () => {
    expect(source).toContain('function sessionIsActive(session, signal)');
    expect(source).toContain('if (!sessionIsActive(session, signal))');
    expect(source).toContain('if (recorder) recorder.onstop = null;');
    expect(source).toContain('stream.getTracks().forEach((track) => track.stop());');
  });

  it('credits listening evidence only after audio playback finishes', () => {
    const body = source.match(/async function playClue\([\s\S]*?\n}\n\nasync function toggleRecording/)?.[0] || '';
    expect(body).toContain('onEnd: () => { finishPlayback()');
    expect(body).toContain("response.headers.get('x-mission-audio-receipt')");
    const evidenceIndex = body.indexOf("await recordEvidence('audio_played', 0, audioReceipt, completionRequestId)");
    expect(evidenceIndex).toBeGreaterThanOrEqual(0);
    expect(evidenceIndex).toBeLessThan(body.indexOf('session.listened = true'));
    expect(body.indexOf('onEnd: () => { finishPlayback()'))
      .toBeGreaterThan(body.indexOf('const finishPlayback = async'));
  });

  it('renders repair feedback, a saved-exit control, and accessible progress', () => {
    expect(source).toContain('mission-feedback');
    expect(source).toContain("'is-repair'");
    expect(source).toContain('data-mission-action="save-exit"');
    expect(source).toContain('role="progressbar"');
    expect(source).toContain('aria-live="polite"');
    expect(source).toContain("blocked ? 'missions.activeFirst'");
    expect(source).toContain('disabled aria-disabled="true"');
  });
});
