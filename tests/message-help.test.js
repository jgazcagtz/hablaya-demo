import { describe, expect, it } from 'vitest';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { validateMessageHelpRequest, messageHelpMessages, parseMessageHelpOutput } from '../lib/message-help.js';

const request = (overrides = {}) => ({ action: 'explain', text: 'I went home.', language: 'en', nativeLanguage: 'es', level: 'A2', ...overrides });
const output = (value, finish_reason = 'stop') => ({ text: JSON.stringify(value), raw: { choices: [{ finish_reason }] } });

describe('bounded auxiliary message help', () => {
  it.each(ALLOWED_LANGS)('accepts supported %s without shortening complete messages', (language) => {
    const text = 'Long message. '.repeat(200);
    const value = validateMessageHelpRequest(request({ text, language }));
    expect(value.text).toBe(text.trim());
    expect(JSON.parse(messageHelpMessages(value)[1].content).quotedText).toBe(text.trim());
  });
  it('rejects an over-limit input before normalization instead of truncating it', () => {
    expect(() => validateMessageHelpRequest(request({ text: ' '.repeat(4000) + 'x' }))).toThrow('message_too_long');
    expect(() => validateMessageHelpRequest(request({ language: 'xx' }))).toThrow('invalid_language');
    expect(() => validateMessageHelpRequest(request({ level: 'C3' }))).toThrow('invalid_level');
  });
  it('retains a translation beyond the old 1,200-character caption bound', () => {
    const translation = 'Traducción completa. '.repeat(120);
    expect(parseMessageHelpOutput(output({ translation }), request({ action: 'translate' })).translation).toBe(translation.trim());
  });
  it('rejects partial, malformed and unsupported provider fields', () => {
    expect(() => parseMessageHelpOutput(output({ translation: 'Partial' }, 'length'), request({ action: 'translate' }))).toThrow('help_incomplete');
    expect(() => parseMessageHelpOutput({ text: 'not json' }, request())).toThrow('help_invalid_output');
    expect(() => parseMessageHelpOutput(output({ explanation: 'Fine', example: 'Go.', tool: 'x' }), request())).toThrow('help_invalid_output');
    expect(() => parseMessageHelpOutput(output({ explanation: 'x'.repeat(901), example: 'Go.' }), request())).toThrow('help_invalid_output');
  });
  it('returns one correction referring to the original quote and never invents a source', () => {
    const req = request({ action: 'correct', text: 'I goed home yesterday.' });
    const value = parseMessageHelpOutput(output({ status: 'correction', correction: { before: 'I goed', after: 'I went', note: 'Usa el pasado irregular.' } }), req);
    expect(value.correction).toEqual({ before: 'I goed', after: 'I went', note: 'Usa el pasado irregular.', language: 'es' });
    expect(() => parseMessageHelpOutput(output({ status: 'correction', correction: { before: 'You goed', after: 'You went', note: 'Past.' } }), req)).toThrow('help_invalid_output');
    expect(parseMessageHelpOutput(output({ status: 'no_change', correction: null }), req)).toEqual({ action: 'correct', status: 'no_change', correction: null });
  });
});
