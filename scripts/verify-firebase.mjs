#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PUBLIC_KEYS = [
  'PUBLIC_FIREBASE_API_KEY',
  'PUBLIC_FIREBASE_AUTH_DOMAIN',
  'PUBLIC_FIREBASE_PROJECT_ID',
  'PUBLIC_FIREBASE_STORAGE_BUCKET',
  'PUBLIC_FIREBASE_MSG_SENDER_ID',
  'PUBLIC_FIREBASE_APP_ID',
];

const ADMIN_KEYS = [
  'FIREBASE_ADMIN_PROJECT_ID',
  'FIREBASE_ADMIN_CLIENT_EMAIL',
  'FIREBASE_ADMIN_PRIVATE_KEY',
];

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

function pass(label) {
  console.log(`[ok] ${label}`);
}

function fail(label) {
  console.error(`[fail] ${label}`);
}

async function main() {
  const loadedLocal = loadEnvLocal();
  if (loadedLocal) pass('loaded .env.local');
  else console.log('[info] .env.local not found; using process environment only');

  let failed = false;
  const missingPublic = PUBLIC_KEYS.filter((key) => !process.env[key]);
  const missingAdmin = ADMIN_KEYS.filter((key) => !process.env[key]);

  if (missingPublic.length) {
    failed = true;
    fail(`missing public Firebase env names: ${missingPublic.join(', ')}`);
  } else {
    pass('all public Firebase env names are present');
  }

  if (missingAdmin.length) {
    failed = true;
    fail(`missing Firebase Admin env names: ${missingAdmin.join(', ')}`);
  } else {
    pass('all Firebase Admin env names are present');
  }

  if (process.env.PUBLIC_FIREBASE_PROJECT_ID && process.env.FIREBASE_ADMIN_PROJECT_ID) {
    if (process.env.PUBLIC_FIREBASE_PROJECT_ID === process.env.FIREBASE_ADMIN_PROJECT_ID) {
      pass('public and admin Firebase project IDs match');
    } else {
      failed = true;
      fail('public and admin Firebase project IDs do not match');
    }
  }

  if (!missingAdmin.length) {
    const { adminAuth, db } = await import('../lib/firebase-admin.js');
    try {
      await adminAuth().listUsers(1);
      pass('Firebase Admin Auth listUsers(1) succeeded');
    } catch (err) {
      failed = true;
      fail(`Firebase Admin Auth check failed: ${err?.code || err?.message || 'unknown_error'}`);
    }

    try {
      await db().collection('__verify').limit(1).get();
      pass('Firestore Admin read succeeded');
    } catch (err) {
      failed = true;
      fail(`Firestore Admin read failed: ${err?.code || err?.message || 'unknown_error'}`);
    }
  }

  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  fail(`verification crashed: ${err?.code || err?.message || 'unknown_error'}`);
  process.exitCode = 1;
});
