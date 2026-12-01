#!/usr/bin/env node
import { db } from '../lib/firebase-admin.js';
import { trackCollectionPath } from '../lib/languageTracks.js';
import { extractVocab } from '../lib/vocab-extract.js';
import { saveVocabCard } from '../lib/vocab-cards.js';
import { DEFAULT_LEVEL, normalizeLevel } from '../lib/levels.js';

function arg(name, fallback = '') {
  const prefixed = `--${name}=`;
  const hit = process.argv.find((item) => item.startsWith(prefixed));
  if (hit) return hit.slice(prefixed.length);
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] || fallback : fallback;
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

function usage() {
  console.log([
    'Usage: node scripts/backfill-vocab-from-conversations.mjs --uid USER_ID --language es [--limit 25] [--write]',
    '',
    'Dry-run is the default. Add --write to create missing cards.',
    'Add --award-progress only if historical backfilled words should increment progress.',
  ].join('\n'));
}

function messageText(data = {}) {
  return String(data.content || data.snippet || data.text || '').trim();
}

async function readConversationTurns(uid, language, limit) {
  const conversationsPath = trackCollectionPath(uid, language, 'conversations');
  const snap = await db().collection(conversationsPath).limit(limit).get();
  const turns = [];
  for (const doc of snap.docs) {
    const conv = doc.data() || {};
    const msgSnap = await doc.ref.collection('messages').limit(40).get().catch(() => ({ docs: [] }));
    const messages = msgSnap.docs.map((row) => ({ id: row.id, ...(row.data() || {}) }));
    for (let i = 0; i < messages.length; i += 1) {
      if (messages[i]?.role !== 'user') continue;
      const assistant = messages.slice(i + 1).find((msg) => msg.role === 'assistant');
      turns.push({
        conversationId: doc.id,
        level: normalizeLevel(conv.level || conv.cefrLevel || DEFAULT_LEVEL),
        userText: messageText(messages[i]),
        assistantText: messageText(assistant),
      });
    }
    const savedSnap = await doc.ref.collection('savedPhrases').limit(40).get().catch(() => ({ docs: [] }));
    for (const saved of savedSnap.docs) {
      const text = messageText(saved.data());
      if (text) {
        turns.push({
          conversationId: doc.id,
          level: normalizeLevel(conv.level || conv.cefrLevel || DEFAULT_LEVEL),
          userText: '',
          assistantText: text,
          sourceRole: 'tutor',
        });
      }
    }
  }
  return turns;
}

async function main() {
  const uid = arg('uid');
  const language = arg('language') || arg('lang');
  const nativeLanguage = arg('nativeLanguage', 'en');
  const limit = Math.max(1, Math.min(100, Number(arg('limit', '25')) || 25));
  const write = hasFlag('write');
  const awardProgress = hasFlag('award-progress');
  if (!uid || !language || hasFlag('help')) {
    usage();
    process.exit(uid && language ? 0 : 1);
  }

  const turns = await readConversationTurns(uid, language, limit);
  let candidates = 0;
  let written = 0;
  for (const turn of turns) {
    const words = await extractVocab({
      text: turn.userText,
      assistantText: turn.assistantText,
      language,
      nativeLanguage,
      level: turn.level,
      source: 'backfill',
    });
    candidates += words.length;
    for (const word of words) {
      const sourceRole = word.sourceRole || turn.sourceRole || (turn.userText ? 'learner' : 'tutor');
      if (!write) {
        console.log(`[dry-run] ${language} ${word.lemma} (${sourceRole}) from ${turn.conversationId}`);
        continue;
      }
      const result = await saveVocabCard({
        uid,
        language,
        nativeLanguage,
        word: word.word || word.lemma,
        lemma: word.lemma,
        nativeTranslation: word.nativeTranslation || '',
        partOfSpeech: word.partOfSpeech || '',
        exampleSentence: word.exampleSentence || '',
        sourceConversationId: turn.conversationId,
        source: 'chat',
        sourceRole,
        sourceText: word.sourceTextSnippet || turn.userText || turn.assistantText,
        cefrLevel: turn.level,
        awardProgress,
      });
      if (!result.existed) written += 1;
      console.log(`[write] ${result.existed ? 'exists' : 'created'} ${result.key}`);
    }
  }
  console.log(JSON.stringify({ uid, language, conversationsScanned: limit, turns: turns.length, candidates, written, dryRun: !write }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

