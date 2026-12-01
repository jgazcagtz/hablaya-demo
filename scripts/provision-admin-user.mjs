// Provision or update the HablaYa master admin Firebase Auth user.
//
// Required env:
//   HABLAYA_MASTER_ADMIN_PASSWORD=<password>
//
// Optional env:
//   HABLAYA_MASTER_ADMIN_EMAIL=jorge@hablaya.cloud
//
// The script also sets custom claims so deployments can enable
// HABLAYA_ADMIN_REQUIRE_CLAIM=1 for stronger protection.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adminAuth, db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function loadEnvFile(name) {
  const file = join(ROOT, name);
  if (!existsSync(file)) return;
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile('.env.local');
loadEnvFile('.env');

const email = (process.env.HABLAYA_MASTER_ADMIN_EMAIL || 'jorge@hablaya.cloud').trim().toLowerCase();
const password = process.env.HABLAYA_MASTER_ADMIN_PASSWORD;

if (!password || password.length < 6) {
  console.error('[admin] HABLAYA_MASTER_ADMIN_PASSWORD must be set and at least 6 characters.');
  process.exit(1);
}

let user;
try {
  user = await adminAuth().getUserByEmail(email);
  user = await adminAuth().updateUser(user.uid, {
    email,
    password,
    emailVerified: true,
    disabled: false,
  });
  console.log(`[admin] Updated Firebase Auth user ${email}`);
} catch (e) {
  if (e?.code !== 'auth/user-not-found') throw e;
  user = await adminAuth().createUser({
    email,
    password,
    emailVerified: true,
    disabled: false,
  });
  console.log(`[admin] Created Firebase Auth user ${email}`);
}

await adminAuth().setCustomUserClaims(user.uid, {
  ...(user.customClaims || {}),
  hablayaAdmin: true,
  masterAdmin: true,
  role: 'master_admin',
});

await db().doc(`users/${user.uid}`).set({
  email,
  displayName: 'Jorge',
  role: 'master_admin',
  updatedAt: FieldValue.serverTimestamp(),
  lastAdminProvisionedAt: FieldValue.serverTimestamp(),
}, { merge: true });

console.log('[admin] Custom claims set: hablayaAdmin=true, masterAdmin=true, role=master_admin');
console.log('[admin] Set HABLAYA_ADMIN_EMAILS=jorge@hablaya.cloud in Vercel env.');
