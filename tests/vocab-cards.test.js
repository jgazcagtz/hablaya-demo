import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    increment: vi.fn((n) => ({ increment: n })),
    serverTimestamp: vi.fn(() => 'server-time'),
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({ doc: vi.fn() })),
}));

vi.mock('../lib/logger.js', () => ({
  logWarn: vi.fn(),
}));

vi.mock('../lib/progress-events.js', () => ({
  awardProgressEvent: vi.fn(),
}));

const { vocabKey } = await import('../lib/vocab-cards.js');

describe('vocab card keys', () => {
  it('keeps multilingual lemmas distinct while preserving readable ASCII hints', () => {
    expect(vocabKey('es', 'cafe')).toMatch(/^es_cafe_/);
    expect(vocabKey('es', 'cafe')).not.toBe(vocabKey('es', 'cafe con leche'));
    expect(vocabKey('es', 'cafe')).not.toBe(vocabKey('es', 'café'));

    expect(vocabKey('ja', 'こんにちは')).toMatch(/^ja_u_/);
    expect(vocabKey('ja', 'こんにちは')).not.toBe(vocabKey('ja', 'こんばんは'));
    expect(vocabKey('ar', 'مرحبا')).toMatch(/^ar_u_/);
  });
});
