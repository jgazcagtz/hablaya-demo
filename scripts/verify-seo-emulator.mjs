// Exercises real handlers, Firebase Auth and Firestore in the isolated demo project.
// Never accepts a production origin/project. Model requests are real when configured.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { initializeApp } from 'firebase-admin/app';
import { initializeFirestore } from 'firebase-admin/firestore';
import { OAuth2Client } from 'google-auth-library';

const origin = 'http://127.0.0.1:4310';
const project = 'demo-hablaya-seo';
const selectedLanguages = (process.argv.find(arg => arg.startsWith('--languages='))?.slice('--languages='.length) || 'en,fr,ko').split(',');
assert.ok(selectedLanguages.length && selectedLanguages.every(language => ['en', 'fr', 'ko'].includes(language)), 'Only EN/FR/KO isolated cases are supported');
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8085';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
const emulatorOwner = new OAuth2Client();
emulatorOwner.setCredentials({ access_token: 'owner', expiry_date: Date.now() + 60 * 60 * 1000 });
const firestore = initializeFirestore(initializeApp({ projectId: project }, 'seo-isolated-verification'), { preferRest: true });
firestore.settings({ authClient: emulatorOwner });
const report = { schemaVersion: 1, startedAtUtc: new Date().toISOString(), project, origin, evidence: 'isolated_emulator_real_handlers', cases: [] };
const publicConfig = await fetch(`${origin}/api/config`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
assert.equal(publicConfig.firebase.projectId, project);
const headers = token => ({ 'content-type': 'application/json', origin, authorization: `Bearer ${token}` });
async function api(path, token, body, method = 'POST') {
  const response = await fetch(`${origin}/api/${path}`, { method, headers: headers(token), signal: AbortSignal.timeout(120000), ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { data = null; }
  return { status: response.status, data, text };
}
for (const item of [
  { language: 'en', practice: 'en-hotel-b1-v1', level: 'B1', text: 'Hello, I have a reservation. Could I check in, please?' },
  { language: 'fr', practice: 'fr-cafe-v1', level: 'A1', text: 'Bonjour, je voudrais un café, s’il vous plaît.' },
  { language: 'ko', practice: 'ko-restaurant-v1', level: 'A1', text: '안녕하세요. 비빔밥 하나 주세요.' },
]) {
  if (!selectedLanguages.includes(item.language)) continue;
  const nativeLanguage = item.language === 'en' ? 'es' : 'en';
  const result = { language: item.language, mode: 'text', level: item.level, startedAtUtc: new Date().toISOString(), checks: [] };
  try {
    const signupCredentials = { email: `seo-${randomUUID()}@example.test`, password: `${randomUUID()}Aa9!`, returnSecureToken: true };
    const signup = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(30000),
      body: JSON.stringify(signupCredentials),
    }).then(r => r.json());
    assert.ok(signup.idToken, 'Isolated email registration must return a token');
    let token = signup.idToken;
    result.checks.push('email_auth_emulator_registration');
    const profileBody = { targetLanguage: item.language, nativeLanguage, cefrLevel: item.level, hoursPerWeek: 5 };
    let profile = await api('me', token, profileBody, 'PATCH');
    if (profile.status === 401 && profile.data?.code === 'auth/id-token-revoked') {
      // The emulator can issue a registration token before its validSince
      // second. Exercise normal password reauthentication; never bypass the
      // real server's token/revocation check or weaken production auth.
      const lookup = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:lookup?key=demo-api-key', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(30000), body: JSON.stringify({ idToken: token }),
      }).then(r => r.json());
      const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
      result.emulatorRegistrationClockGapSeconds = Number(lookup.users?.[0]?.validSince || claims.auth_time) - claims.auth_time;
      await new Promise(resolve => setTimeout(resolve, 1100));
      const signedIn = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(30000), body: JSON.stringify(signupCredentials),
      }).then(r => r.json());
      assert.ok(signedIn.idToken && signedIn.localId === signup.localId, 'Emulator password reauthentication must preserve account');
      token = signedIn.idToken;
      result.checks.push('emulator_registration_token_reauthenticated');
      profile = await api('me', token, profileBody, 'PATCH');
    }
    assert.equal(profile.status, 200, `Profile status ${profile.status}: ${profile.data?.error} ${JSON.stringify(profile.data?.details)}`);
    result.checks.push('server_profile_language_and_level');
    const body = { publicPracticeId: item.practice, launchKey: `qa-${randomUUID()}`, language: item.language, level: 'C2', nativeLanguage: 'es', surface: 'text' };
    const runs = await Promise.all([api('practice-runs', token, body), api('practice-runs', token, body)]);
    assert.ok(runs.every(r => r.status === 200), `Practice statuses ${runs.map(r => `${r.status}:${r.data?.error}`).join(',')}`);
    const run = runs[0].data.run;
    assert.equal(run.practiceRunId, runs[1].data.run.practiceRunId);
    assert.equal(run.level, item.level);
    result.checks.push('concurrent_run_idempotence', 'account_placement_overrides_link');
    const forged = await api('track', token, { events: [
      { type: 'qualified_practice_v1', id: randomUUID(), meta: { language: item.language } },
      { type: 'first_qualified_practice_v1', id: 'first_qualified_practice_v1', meta: { language: item.language } },
    ] });
    assert.equal(forged.status, 200, `Event batch status ${forged.status}`);
    assert.equal(forged.data.written, 0, 'Generic client endpoint must discard server qualification types');
    assert.equal((await firestore.collection(`users/${signup.localId}/qualifiedPractice`).get()).size, 0);
    assert.equal((await firestore.doc(`users/${signup.localId}/events/first_qualified_practice_v1`).get()).exists, false);
    result.checks.push('client_qualification_rejected');
    const chatBody = { messages: [{ role: 'user', content: item.text }], language: item.language, nativeLanguage, level: item.level,
      mode: 'conversation', practiceRunId: run.practiceRunId, promptId: run.promptId, turnId: `qa-${randomUUID()}` };
    const chat = await api('chat', token, chatBody);
    assert.equal(chat.status, 200, `Chat returned ${chat.status}: ${chat.data?.error}`);
    const frames = chat.text.split(/\r?\n/).filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)));
    const persisted = frames.find(frame => frame.event === 'turn_persisted');
    assert.ok(persisted, `No durable turn event; events=${frames.map(frame => frame.event || frame.type || 'delta').join(',')}`);
    assert.equal(persisted.qualifiedPractice?.qualified, true, `Qualification: ${JSON.stringify(persisted.qualifiedPractice)}`);
    const receipts = await firestore.collection(`users/${signup.localId}/qualifiedPractice`).get();
    assert.equal(receipts.size, 1);
    const receipt = receipts.docs[0].data();
    const first = await firestore.doc(`users/${signup.localId}/events/first_qualified_practice_v1`).get();
    assert.equal(first.data().qualifiedAt.toMillis(), receipt.qualifiedAt.toMillis());
    assert.equal(receipt.targetLanguage, item.language);
    assert.equal(receipt.mode, 'text');
    const [learner, tutor] = await Promise.all([
      firestore.doc(receipt.evidenceRefs.learnerMessage).get(), firestore.doc(receipt.evidenceRefs.tutorMessage).get(),
    ]);
    assert.equal(learner.data().role, 'user');
    assert.equal(tutor.data().role, 'assistant');
    assert.ok(learner.data().content.trim() && tutor.data().content.trim());
    assert.ok(['glm', 'deepseek'].includes(tutor.data().provider), `The tested reply must use a real configured provider (got ${tutor.data().provider})`);
    assert.ok(tutor.data().model);
    assert.equal(receipt.qualifiedAt.toMillis(), Math.max(learner.createTime.toMillis(), tutor.createTime.toMillis()));
    result.provider = tutor.data().provider;
    result.model = tutor.data().model;
    result.checks.push('real_provider_response', 'durable_qualified_receipt', 'immutable_first_milestone');
    const replay = await api('chat', token, { ...chatBody, conversationId: persisted.conversationId || frames.find(frame => frame.conversationId)?.conversationId });
    assert.equal(replay.status, 200);
    assert.equal((await firestore.collection(`users/${signup.localId}/qualifiedPractice`).get()).size, 1);
    assert.equal((await first.ref.get()).data().qualifiedAt.toMillis(), receipt.qualifiedAt.toMillis());
    result.checks.push('replayed_turn_no_duplicate_or_clock_change');
    for (const path of [`users/${signup.localId}/qualifiedPractice/forged`, `users/${signup.localId}/events/first_qualified_practice_v1`, 'pending_qualified_practice/forged']) {
      const denied = await fetch(`http://127.0.0.1:8085/v1/projects/${project}/databases/(default)/documents/${path}`, {
        method: 'PATCH', headers: headers(token), body: JSON.stringify({ fields: { type: { stringValue: 'qualified_practice_v1' } } }),
      });
      assert.equal(denied.status, 403);
    }
    result.checks.push('firestore_client_ledger_write_denied');
    result.status = 'passed';
  } catch (error) { result.status = 'failed'; result.error = error.message; process.exitCode = 1; }
  result.finishedAtUtc = new Date().toISOString();
  report.cases.push(result);
  console.log(JSON.stringify(result));
}
report.finishedAtUtc = new Date().toISOString();
await mkdir('output', { recursive: true });
const suffix = selectedLanguages.length === 3 ? '' : `-${selectedLanguages.join('-')}`;
await writeFile(`output/seo-growth-isolated-qa${suffix}.json`, `${JSON.stringify(report, null, 2)}\n`);
await firestore.terminate();
