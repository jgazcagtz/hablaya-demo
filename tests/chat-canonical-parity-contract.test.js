import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  canonicalTutorMessage,
  createTutorOutputStreamParser,
} from '../lib/tutor-output.js';

const read = (path) => readFileSync(path, 'utf8');
const utf8 = (value) => Array.from(new TextEncoder().encode(String(value)));

describe('Chat canonical text parity', () => {
  it('keeps one adversarial reply byte-equivalent across live, stored, DLQ, and replay consumers', () => {
    const chunks = [
      '<thi',
      'nk>private reasoning</think><spe',
      'ak>Try **I went** yesterday.</speak>\n^^^correction-be',
      'fore: I goed yesterday\n^^^correction-after: I went yesterday',
      '\n^^^correction-note: Irregular past.\n^^^^suggestions\uFF1A Again | New topic',
    ];
    const raw = chunks.join('');

    const liveParser = createTutorOutputStreamParser({ surface: 'chat', language: 'en' });
    const visibleDeltas = chunks.map((chunk) => liveParser.push(chunk));
    visibleDeltas.push(liveParser.flush());
    const live = visibleDeltas.join('');

    const stored = canonicalTutorMessage({ content: raw }, {
      surface: 'chat', language: 'en',
    }).content;
    const dlq = canonicalTutorMessage({ content: raw, completionStatus: 'complete' }, {
      surface: 'chat', language: 'en',
    }).content;
    const replay = canonicalTutorMessage({
      content: raw,
      presentationVersion: 1,
      completionStatus: 'complete',
    }, { surface: 'chat', language: 'en' }).content;

    expect(live).toBe('Try **I went** yesterday.');
    expect(utf8(stored)).toEqual(utf8(live));
    expect(utf8(dlq)).toEqual(utf8(live));
    expect(utf8(replay)).toEqual(utf8(live));
    expect([live, stored, dlq, replay].join('\n'))
      .not.toMatch(/private reasoning|<\/?speak>|correction-|suggestions|\^{3,}/i);
  });

  it('binds every production consumer to the shared canonical parser', () => {
    const chatApi = read('api/chat.js');
    const historyApi = read('api/conversations.js');
    const reconcileApi = read('api/persist-reconcile.js');
    const chatView = read('app/views/chat.js');

    expect(chatApi).toContain('createTutorOutputStreamParser');
    expect(chatApi).toContain('canonicalTutorMessage');
    expect(historyApi).toContain('canonicalTutorMessage');
    expect(reconcileApi).toContain('canonicalTutorMessage');
    expect(chatView).toContain('createTutorOutputStreamParser');
    expect(chatView).toContain('canonicalTutorMessage');
  });
});
