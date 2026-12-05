import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import admin from 'firebase-admin';
import {createReportingHandler} from '../handler.js';
import {featuredOnBoard} from '../model.js';

test('a staff report and both placement choices survive independent signed-in reads', async (t) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST,
      'Run with the isolated Firestore and Auth emulators.');
  const app = admin.initializeApp({projectId: 'demo-central-reporting'}, 'reporting-test');
  t.after(() => app.delete());
  const db = app.firestore();
  const auth = app.auth();
  const uid = randomUUID();
  const email = uid + '@example.org';
  const password = randomUUID();
  await auth.createUser({uid, email, password, emailVerified: true});
  await db.doc('centralAdmin/root/users/' + uid).set({
    email, active: true, scoreboardMinistries: ['Groups'],
    pageAccess: {reporting: 'edit', scoreboard: 'edit'},
  });
  // Use an actual Firebase ID token. This exercises revocation checks and access reloads.
  const origin = 'http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST;
  async function signIn() {
    const response = await fetch(origin + '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email, password, returnSecureToken: true}),
    });
    assert.equal(response.status, 200);
    return (await response.json()).idToken;
  }
  const handler = createReportingHandler({firestore: db, auth});
  async function request(token, body) {
    const response = {set() {}, status(code) { this.code = code; return this; }, json(data) { this.data = data; }};
    await handler({method: body ? 'POST' : 'GET', headers: {authorization: 'Bearer ' + token}, query: {year: '2026'}, body}, response);
    return response;
  }
  const editor = await signIn();
  const tokenAfterReload = await signIn();
  const metricId = 'group-memberships';
  const latest = async () => {
    const result = await request(tokenAfterReload);
    assert.equal(result.code, 200, result.data.error);
    return result.data.metrics.find(metric => metric.id === metricId);
  };
  const original = await latest();
  const write = async (action) => {
    const result = await request(editor, action);
    assert.equal(result.code, 200, result.data.error);
    return result.data;
  };
  await write({action: 'features', metricId, expectedRevision: original.revision, ministry: false, church: true});
  const churchOnly = await latest();
  assert.equal(featuredOnBoard(churchOnly, 'Whole Church'), true);
  assert.equal(featuredOnBoard(churchOnly, 'Groups'), false);
  await write({action: 'features', metricId, expectedRevision: churchOnly.revision, ministry: true, church: false});
  const ministryOnly = await latest();
  assert.equal(featuredOnBoard(ministryOnly, 'Groups'), true);
  assert.equal(featuredOnBoard(ministryOnly, 'Whole Church'), false);
  const entry = {metricId: 'first-service', date: '2026-11-29', value: 207, source: 'manual', expectedRevision: 0};
  await write({action: 'save', entries: [entry]});
  const report = await request(tokenAfterReload);
  assert.ok(report.data.observations.some(row => row.metricId === entry.metricId && row.value === entry.value));
  const audit = await db.doc('centralReportingObservations/' + entry.metricId + '_' + entry.date + '/history/1').get();
  assert.equal(audit.get('updatedByUid'), uid);
  await db.doc('centralAdmin/root/users/' + uid).update({'pageAccess.scoreboard': 'view'});
  const denied = await request(editor, {action: 'features', metricId, expectedRevision: ministryOnly.revision, ministry: false, church: false});
  assert.equal(denied.code, 403);
});
