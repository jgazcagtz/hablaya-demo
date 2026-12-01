#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../lib/firebase-admin.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { PLACEMENT_BANDS } from '../lib/placementPrompts.js';
import { normalizePlacementItem } from '../lib/placementItems.js';

function unquote(value) {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"'))
      || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function loadEnvLocal() {
  const file = resolve(process.cwd(), '.env.local');
  if (!existsSync(file)) return false;
  const text = readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = unquote(trimmed.slice(eq + 1));
    if (key && process.env[key] == null) process.env[key] = value;
  }
  return true;
}

function tupleId(language, band) {
  return `${language}_${band}`;
}

async function main() {
  const quarantine = process.argv.includes('--quarantine');
  const loaded = loadEnvLocal();
  console.log(`[info] env=${loaded ? '.env.local' : 'process'} mode=${quarantine ? 'quarantine' : 'dry-run'}`);

  let total = 0;
  let invalidTotal = 0;
  let quarantined = 0;

  for (const language of ALLOWED_LANGS) {
    for (const band of PLACEMENT_BANDS) {
      const snap = await db().collection(`placementItems/${tupleId(language, band)}/items`)
        .orderBy('generatedAt', 'desc')
        .limit(500)
        .get();
      total += snap.docs.length;
      const invalid = [];
      for (const doc of snap.docs) {
        const result = normalizePlacementItem({ id: doc.id, ...doc.data() }, {
          language,
          band,
          requireCorrectIndex: true,
        });
        if (!result.ok) invalid.push({ doc, errors: result.errors });
      }
      invalidTotal += invalid.length;
      if (invalid.length) {
        console.log(`[warn] ${language}/${band}: invalid=${invalid.length} total=${snap.docs.length}`);
        for (const entry of invalid.slice(0, 10)) {
          console.log(`  ${entry.doc.id}: ${entry.errors.join(',')}`);
        }
      } else {
        console.log(`[ok] ${language}/${band}: total=${snap.docs.length}`);
      }

      if (quarantine && invalid.length) {
        const batch = db().batch();
        for (const entry of invalid) {
          batch.set(entry.doc.ref, {
            excludedFromPlacement: true,
            invalidReasons: entry.errors,
            quarantinedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
        }
        await batch.commit();
        quarantined += invalid.length;
      }
    }
  }

  console.log(`[summary] checked=${total} invalid=${invalidTotal} quarantined=${quarantined}`);
  if (invalidTotal > 0 && !quarantine) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`[fail] placement cache audit crashed: ${err?.code || err?.message || 'unknown_error'}`);
  process.exitCode = 1;
});
