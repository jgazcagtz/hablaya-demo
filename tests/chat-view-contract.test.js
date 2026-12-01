import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const source = () => readFileSync('app/views/chat.js', 'utf8');

describe('chat view contract', () => {
  it('posts up to 60 recent turns while leaving provider trimming to the server', () => {
    expect(source()).toContain('messages: state.messages.slice(-60)');
  });

  it('keeps lesson instructions private and never fabricates a learner opener', () => {
    const js = source();
    const lessonBlock = js.slice(js.indexOf('if (params.lessonId)'), js.indexOf('} else if (params.cid)'));

    expect(lessonBlock).not.toContain('sendMessage(fallback, composer)');
    expect(lessonBlock).not.toContain('sendMessage(opener, composer)');
    expect(lessonBlock).not.toContain("state.messages.push({ role: 'user'");
    expect(lessonBlock).toContain('courseContext: state.lessonCourseContext');
    expect(js).toContain('courseContext: state.lessonCourseContext || undefined');
  });

  it('uses the server lesson attempt across all exercises before completion', () => {
    const js = source();

    expect(js).toContain('state.lessonAttempt = attempt');
    expect(js).toContain('attemptId: attempt.attemptId');
    expect(js).toContain('requestId,');
    expect(js).toContain('(attempt.exercises || []).find');
    expect(js).toContain('settledCount');
    expect(js).toContain('courseContext: state.lessonCourseContext');
  });

  it('commits only generation-complete canonical replies and discards stopped partials', () => {
    const js = source();
    expect(js).toContain("evt.event === 'generation_complete'");
    expect(js).toContain("new Error('stream_closed_before_generation_complete')");
    expect(js).toContain("['stopped', 'failed'].includes(m.turnStatus)");
    expect(js).toContain('commitGeneratedResponse(evt.content || buf)');
    expect(js).toContain('tutor.el.remove()');
    expect(js).toContain("appendTurnMarker('stopped')");
    expect(js).not.toContain('Keep whatever partial content has streamed so far');
  });

  it('shows saved confirmation only for an acknowledged persisted turn', () => {
    const js = source();
    expect(js).toContain("turnPersistStatus === 'persisted'");
    expect(js).toContain("status === 'persisted'");
    expect(js).toContain("t('chat.notSaved') || 'Not saved'");
  });

  it('renders structured correction notes with their language metadata in live and replay paths', () => {
    const js = source();
    const grammar = readFileSync('app/lib/grammarHighlight.js', 'utf8');

    expect(js).toContain('note: structuredCorrection.note');
    expect(js).toContain('language: structuredCorrection.language');
    expect(js).toContain('note: canonical.correction.note');
    expect(js).toContain('language: canonical.correction.language');
    expect(grammar).toContain("explanation.className = 'grammar-note muted'");
    expect(grammar).toContain("explanation.setAttribute('lang'");
    expect(grammar).toContain("explanation.setAttribute('dir', 'auto')");
  });

  it('keeps welcome chips on the 44px touch-target baseline', () => {
    const css = readFileSync('style.css', 'utf8');
    const tokens = readFileSync('design-tokens.css', 'utf8');

    // The 2026b talk-mode shell pins both quick-start chips and the history
    // load-retry button to the shared control minimum (design-tokens: 44px).
    expect(css).toContain(':is(.chat-welcome-chip, .chat-load-retry .btn) {');
    expect(css).toContain('min-block-size: var(--hy-control-min-size);');
    expect(tokens).toContain('--hy-control-min-size: 44px;');
    expect(source()).toContain('class="chat-welcome-chip ui-ripple ui-haptic-press" data-quickstart=');
  });

  it('keeps a history-load retry affordance for both hung and failed loads', () => {
    const js = source();

    // Slow response: skeleton swaps for a still-loading prompt after 8s, and
    // the retry button re-enters loadConversation with the same cid.
    expect(js).toContain('stillLoading = t(\'common.stillLoading\')');
    expect(js).toContain('data-act="chat-load-retry"');
    expect(js).toContain("if (btn) btn.addEventListener('click', () => loadConversation(cid), { once: true });");

    // Failed response: error path retries with the rebound practice-run id so
    // a practice-linked conversation reloads into the same run.
    expect(js).toContain("errStream.querySelector('[data-act=\"chat-load-retry\"]')?.addEventListener(");
    expect(js).toContain("'click', () => loadConversation(cid, reboundPracticeRunId), { once: true },");
  });
});
