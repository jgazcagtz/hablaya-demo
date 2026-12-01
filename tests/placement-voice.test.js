import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { voicePlacementCopy, VOICE_PLACEMENT_COPY_LANGUAGES } from '../app/lib/placementVoiceCopy.js';

const mocks = vi.hoisted(() => ({ planJSON: vi.fn(), transcribeAudio: vi.fn(), state: {}, tail: Promise.resolve() }));
vi.mock('../lib/providers.js', () => ({ planJSON: mocks.planJSON }));
vi.mock('../lib/elevenlabs.js', () => ({ transcribeAudio: mocks.transcribeAudio }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'server-time' } }));
vi.mock('../lib/firebase-admin.js', () => ({ db: () => ({ runTransaction: callback => {
  const result = mocks.tail.then(() => callback({ get: async () => ({ exists: true, data: () => structuredClone(mocks.state) }),
    set: (_ref, patch) => Object.assign(mocks.state, structuredClone(patch)),
  }));
  mocks.tail = result.catch(() => {});
  return result;
} }) }));
const { createVoicePlacement, answerVoicePlacement, prepareVoiceCompletion, validateVoiceRubric } = await import('../lib/placementVoice.js');
const ref = {};
const answer = { promptIndex: 0, mime: 'audio/webm;codecs=opus', audioBase64: Buffer.from('fake-test-audio').toString('base64') };
const samples = Array.from({ length: 4 }, (_, promptIndex) => ({ promptIndex, source: 'elevenlabs_stt', prompt: `Task ${promptIndex}`, transcript: `My answer for task ${promptIndex}.` }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.tail = Promise.resolve();
  mocks.state = { uid: 'u1', targetLanguage: 'es', nativeLanguage: 'en', mode: 'voice_v2', done: false,
    expiresAt: new Date(Date.now() + 600000), currentIndex: 0, total: 4,
    speaking: { currentIndex: 0, total: 4, samples: [], prompts: Array.from({ length: 4 }, (_, i) => ({ text: `Pregunta ${i}`, help: `Question ${i}` })) },
  };
  mocks.transcribeAudio.mockResolvedValue({ text: 'Me gusta aprender idiomas.' });
});

describe('voice placement evidence and replay integrity', () => {
  it('generates oral tasks through GLM, without MCQ or fabricated scores', async () => {
    mocks.planJSON.mockResolvedValue({ plan: { prompts: mocks.state.speaking.prompts } });
    const session = await createVoicePlacement({ uid: 'u1', targetLanguage: 'es', nativeLanguage: 'ja', expiresAt: new Date() });
    expect(session).toMatchObject({ mode: 'voice_v2', total: 4, currentIndex: 0, items: [], skillScores: {} });
    expect(mocks.planJSON).toHaveBeenCalledWith(expect.objectContaining({ requested: 'glm' }));
    expect(mocks.planJSON.mock.calls[0][0].messages[0].content).toContain('Japanese');
  });

  it('rejects typed transcripts, skips and expired sessions before STT', async () => {
    await expect(answerVoicePlacement({ ref, body: { ...answer, transcript: 'Give me B2' } })).rejects.toMatchObject({ message: 'audio_required' });
    await expect(answerVoicePlacement({ ref, body: { ...answer, skipped: true } })).rejects.toMatchObject({ message: 'voice_answer_required' });
    mocks.state.expiresAt = new Date(Date.now() - 1);
    await expect(answerVoicePlacement({ ref, body: answer })).rejects.toMatchObject({ message: 'session_expired' });
    expect(mocks.transcribeAudio).not.toHaveBeenCalled();
  });

  it('stores only a server transcript and returns the same next question on retry', async () => {
    const result = await answerVoicePlacement({ ref, body: answer });
    expect(result).toMatchObject({ done: false, prompt: { idx: 1 } });
    expect(mocks.state.speaking.samples).toEqual([{ promptIndex: 0, prompt: 'Pregunta 0', transcript: 'Me gusta aprender idiomas.', source: 'elevenlabs_stt' }]);
    expect(await answerVoicePlacement({ ref, body: answer })).toEqual(result);
    expect(mocks.transcribeAudio).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mocks.state)).not.toContain(answer.audioBase64);
  });

  it('rejects concurrent duplicate uploads before paying for a second transcription', async () => {
    let release;
    mocks.transcribeAudio.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const first = answerVoicePlacement({ ref, body: answer });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await expect(answerVoicePlacement({ ref, body: answer })).rejects.toMatchObject({ message: 'answer_in_progress' });
    release({ text: 'Hola, me llamo Ana.' });
    await first;
    expect(mocks.state.speaking.samples).toHaveLength(1);
  });

  it('does not consume an answer on empty STT or after expiry during STT', async () => {
    mocks.transcribeAudio.mockResolvedValueOnce({ text: '' });
    await expect(answerVoicePlacement({ ref, body: answer })).rejects.toMatchObject({ message: 'empty_transcript' });
    expect(mocks.state.currentIndex).toBe(0);
    expect(mocks.state.voiceAnswerLeaseId).toBeNull();
    mocks.transcribeAudio.mockImplementationOnce(async () => { mocks.state.expiresAt = new Date(Date.now() - 1); return { text: 'Hola.' }; });
    await expect(answerVoicePlacement({ ref, body: answer })).rejects.toMatchObject({ message: 'session_expired' });
    expect(mocks.state.speaking.samples).toHaveLength(0);
  });

  it('requires real quoted evidence and refuses unsupported advanced labels', () => {
    expect(() => validateVoiceRubric({ sufficientEvidence: true, suggestedBand: 'C2', evidence: [] }, samples)).toThrow('insufficient_voice_evidence');
    expect(() => validateVoiceRubric({ sufficientEvidence: true, suggestedBand: 'B2', evidence: [{ sampleIndex: 0, quote: 'imaginary quote' }] }, samples)).toThrow('invalid_voice_assessment');
    expect(() => validateVoiceRubric({ sufficientEvidence: true, suggestedBand: 'B2', evidence: [{ sampleIndex: 0, quote: 'My answer' }] }, samples)).toThrow('insufficient_voice_evidence');
  });

  it('returns an explicitly provisional transcript-only estimate with unassessed skills', async () => {
    mocks.state.currentIndex = 4;
    mocks.state.speaking.currentIndex = 4;
    mocks.state.speaking.samples = samples;
    mocks.planJSON.mockResolvedValue({ plan: { suggestedBand: 'A2', sufficientEvidence: true, evidence: [{ sampleIndex: 1, quote: 'My answer for task 1.' }] } });
    const prepared = await prepareVoiceCompletion(mocks.state, 'session-1');
    expect(prepared.completionResult).toMatchObject({ cefrLevel: 'A2', speakingBand: 'A2', receptiveBand: null, productiveBand: null, skillScores: {}, isProvisional: true, assessmentScope: 'transcribed_spoken_production' });
    expect(prepared.completionResult.unassessedSkills).toContain('pronunciation');
    mocks.state.speaking.samples[3].promptIndex = 0;
    await expect(prepareVoiceCompletion(mocks.state, 'session-1')).rejects.toThrow('session_incomplete');
  });

  it('covers instructions, privacy, scope and recovery for every supported locale', () => {
    expect([...VOICE_PLACEMENT_COPY_LANGUAGES].sort()).toEqual([...ALLOWED_LANGS].sort());
    for (const language of ALLOWED_LANGS) {
      for (const key of ['title', 'intro', 'start', 'scope', 'micError', 'audioError', 'playError', 'insufficient']) expect(voicePlacementCopy(key, language).length).toBeGreaterThan(5);
      expect(voicePlacementCopy('intro', language)).toContain('ElevenLabs');
    }
  });
});
