import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment, assertFails, assertSucceeds} from '@firebase/rules-unit-testing';
import 'firebase/compat/firestore';
import 'firebase/compat/storage';
import {approvalGuestUid} from '../functions/approvals/access.js';

const projectId = 'demo-central-approvals';
let env;
const stamp = () => Date.now();
const guestClaims = (email = 'guest@example.com', verifiedAt = stamp(), packageId = 'package-a') => ({approvalsGuest: true, approvalsEmail: email, approvalsPackageId: packageId, approvalsVerifiedAtMs: verifiedAt});
const guest = (email = 'guest@example.com', verifiedAt = stamp(), packageId = 'package-a') => env.authenticatedContext(approvalGuestUid(email, packageId), guestClaims(email, verifiedAt, packageId));
const staff = (uid = 'owner', verified = true) => env.authenticatedContext(uid, {email: `${uid}@example.com`, email_verified: verified});
const signal = db => db.doc('centralApprovalSignals/package-a');
const sourcePath = 'approval-assets/package-a/asset-a/source.png';
const reservation = () => ({packageId: 'package-a', uploaderUid: 'owner', storagePath: sourcePath,
  status: 'uploading', size: 4, maxBytes: 25 * 1024 * 1024, contentType: 'image/png', uploadExpiresAtMs: stamp() + 60000});
const put = (context, data = new Uint8Array([1, 2, 3, 4]), metadata = {contentType: 'image/png'}, path = sourcePath) => context.storage().ref(path).put(data, metadata);
async function seed(path, value) {
  await env.withSecurityRulesDisabled(ctx => ctx.firestore().doc(path).set(value));
}
async function patch(path, value) {
  await env.withSecurityRulesDisabled(ctx => ctx.firestore().doc(path).update(value));
}

test.before(async () => {
  env = await initializeTestEnvironment({projectId,
    firestore: {rules: fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')},
    storage: {rules: fs.readFileSync(new URL('../storage.rules', import.meta.url), 'utf8')},
  });
});
test.beforeEach(async () => {
  await env.clearFirestore();
  // rules-unit-testing clearStorage only deletes root-level objects. Approval
  // files live in nested folders; leaving them behind masks create denials as
  // overwrite denials in later tests.
  await env.withSecurityRulesDisabled(async ctx => {
    async function clear(ref) {
      const {items, prefixes} = await ref.listAll();
      await Promise.all([...items.map(item => item.delete()), ...prefixes.map(clear)]);
    }
    await clear(ctx.storage().ref());
  });
  await Promise.all(['owner', 'other', 'admin', 'revoked'].map(uid => seed(`centralAdmin/root/users/${uid}`, {
    email: `${uid}@example.com`, active: uid !== 'revoked', pageAccess: {approvals: uid === 'admin' ? 'admin' : 'edit', studio: 'admin'},
  })));
  await seed('centralApprovalPackages/package-a', {ownerUid: 'owner', ownerEmail: 'owner@example.com',
    status: 'in_review', participantEmails: ['guest@example.com'], closedAtMs: null, purgeAfterMs: null,
    uploadReservations: {'asset-a': reservation()}});
  await seed('centralApprovalSignals/package-a', {revision: 1, updatedAtMs: stamp()});
  await seed('centralApprovalAssets/asset-a', {packageId: 'package-a', uploaderUid: 'owner', storagePath: sourcePath,
    status: 'uploading', size: 4, maxBytes: 25 * 1024 * 1024, contentType: 'image/png', uploadExpiresAtMs: stamp() + 60000});
});
test.after(async () => env?.cleanup());

test('only current reviewers and authorized managers read the revision signal', async () => {
  const snapshot = await assertSucceeds(signal(guest().firestore()).get());
  assert.deepEqual(Object.keys(snapshot.data()).sort(), ['revision', 'updatedAtMs']);
  await assertSucceeds(signal(staff().firestore()).get());
  await assertSucceeds(signal(staff('admin').firestore()).get());
  for (const ctx of [env.unauthenticatedContext(), guest('other@example.com'), staff('other'), staff('revoked'), staff('owner', false)]) {
    await assertFails(signal(ctx.firestore()).get());
  }
  await assertFails(guest().firestore().collection('centralApprovalSignals').get());
  await assertFails(signal(guest().firestore()).update({revision: 99}));
});

test('membership and permission revocation, expired proof, closure, and orphaned signals deny access', async () => {
  await assertFails(signal(guest('guest@example.com', stamp() - 8 * 86400000).firestore()).get());
  await patch('centralApprovalPackages/package-a', {participantEmails: []});
  await assertFails(signal(guest().firestore()).get());
  await patch('centralApprovalPackages/package-a', {participantEmails: ['guest@example.com'], closedAtMs: stamp() - 31 * 86400000, purgeAfterMs: stamp() - 86400000});
  await assertFails(signal(guest().firestore()).get());
  await assertSucceeds(signal(staff().firestore()).get());
  await patch('centralAdmin/root/users/owner', {'pageAccess.approvals': 'none'});
  await assertFails(signal(staff().firestore()).get());
  await env.withSecurityRulesDisabled(ctx => ctx.firestore().doc('centralApprovalPackages/package-a').delete());
  await assertFails(signal(staff('admin').firestore()).get());
});

test('magic-link sessions only read signals for their own package, including with matching email on another package', async () => {
  await seed('centralApprovalPackages/package-b', {ownerUid: 'owner', ownerEmail: 'owner@example.com',
    status: 'in_review', participantEmails: ['guest@example.com'], closedAtMs: null, purgeAfterMs: null});
  await seed('centralApprovalSignals/package-b', {revision: 1, updatedAtMs: stamp()});
  await assertFails(guest().firestore().doc('centralApprovalSignals/package-b').get());
  await assertSucceeds(guest('guest@example.com', stamp(), 'package-b').firestore().doc('centralApprovalSignals/package-b').get());
  const missingScope = guestClaims(); delete missingScope.approvalsPackageId;
  await assertFails(signal(env.authenticatedContext('legacy-guest', missingScope).firestore()).get());
  await assertFails(signal(env.authenticatedContext('malformed-guest', {...guestClaims(), approvalsVerifiedAtMs: String(stamp())}).firestore()).get());
});

test('clients cannot read or mutate private records even with admin permission', async () => {
  const paths = ['centralApprovalPackages/package-a', 'centralApprovalPackages/package-a/items/private',
    'centralApprovalPackages/package-a/items/private/versions/1', 'centralApprovalAssets/asset-a',
    'centralApprovalAccess/code', 'centralApprovalSources/source', 'centralApprovalEvents/event',
    'centralApprovalPreferences/prefs', 'centralApprovalTestMail/mail'];
  for (const ctx of [staff('admin'), guest(), env.unauthenticatedContext()]) {
    for (const path of paths) {
      await assertFails(ctx.firestore().doc(path).get());
      await assertFails(ctx.firestore().doc(path).set({ownerUid: 'other', status: 'approved'}));
    }
  }
});

test('upload permits the exact reserved source only, and never reads or overwrites it', async () => {
  await assertSucceeds(put(staff()));
  await assertFails(put(staff()));
  await assertFails(staff().storage().ref(sourcePath).getDownloadURL());
  await assertFails(staff().storage().ref(sourcePath).delete());
  await assertFails(put(staff(), undefined, undefined, 'approval-assets/package-a/asset-a/review.mp4'));
  await assertFails(put(staff(), undefined, undefined, 'approval-assets/package-b/asset-a/source.png'));
});

test('upload rejects guests, different owners, wrong size/type, injected metadata and missing reservations', async () => {
  await assertFails(put(guest()));
  await assertFails(put(staff('other')));
  await assertFails(put(staff('revoked')));
  await assertFails(put(staff('owner', false)));
  await assertFails(put(staff(), new Uint8Array([1])));
  await assertFails(put(staff(), undefined, {contentType: 'text/html'}));
  await assertFails(put(staff(), undefined, {contentType: 'image/png', customMetadata: {grant: 'public'}}));
  await assertFails(put(staff(), undefined, undefined, 'approval-assets/package-a/unknown/source.png'));
  await patch('centralApprovalPackages/package-a', {'uploadReservations.asset-a.uploadExpiresAtMs': stamp() - 1});
  await assertFails(put(staff()));
});

test('completed assets and closed or purging packages cannot accept late uploads', async () => {
  await patch('centralApprovalPackages/package-a', {uploadReservations: {}});
  await assertFails(put(staff()));
  await patch('centralApprovalPackages/package-a', {uploadReservations: {'asset-a': reservation()}});
  for (const status of ['approved', 'canceled']) {
    await patch('centralApprovalPackages/package-a', {status});
    await assertFails(put(staff()));
  }
  await patch('centralApprovalPackages/package-a', {status: 'in_review', mediaPurgeLock: 'asset-b'});
  await assertFails(put(staff()));
});

test('current account permissions and package ownership remain required after reservation', async () => {
  await patch('centralAdmin/root/users/owner', {'pageAccess.approvals': 'none'});
  await assertFails(put(staff()));
  await patch('centralAdmin/root/users/owner', {'pageAccess.approvals': 'edit', email: 'different@example.com'});
  await assertFails(put(staff()));
  await patch('centralAdmin/root/users/owner', {email: 'owner@example.com'});
  await patch('centralApprovalPackages/package-a', {ownerUid: 'other'});
  await assertFails(put(staff()));
  await patch('centralApprovalPackages/package-a', {'uploadReservations.asset-a.uploaderUid': 'admin'});
  await assertSucceeds(put(staff('admin')));
});

test('private grants cannot be forged, and missing or changed grants deny writes', async () => {
  await assertFails(staff('admin').firestore().doc('centralApprovalPackages/package-a').update({uploadReservations: {'asset-a': reservation()}}));
  for (const change of [{uploaderUid: 'other'}, {packageId: 'package-b'}, {storagePath: 'elsewhere'},
    {status: 'ready'}, {maxBytes: 3}]) {
    await patch('centralApprovalPackages/package-a', {uploadReservations: {'asset-a': {...reservation(), ...change}}});
    await assertFails(put(staff()));
  }
  await patch('centralApprovalPackages/package-a', {uploadReservations: {}});
  await assertFails(put(staff()));
  await env.withSecurityRulesDisabled(ctx => ctx.firestore().doc('centralApprovalPackages/package-a').delete());
  await assertFails(put(staff()));
});

test('approval upload rule dependencies stay within production Storage document-read limits', () => {
  // The Storage emulator does not enforce this production limit. Follow every
  // helper called by the upload predicate, including newly introduced helpers.
  const source = fs.readFileSync(new URL('../storage.rules', import.meta.url), 'utf8').replace(/\/\/[^\n]*/g, '');
  const functions = new Map();
  for (const match of source.matchAll(/function\s+(\w+)\s*\([^)]*\)\s*\{/g)) {
    let end = match.index + match[0].length, depth = 1;
    const start = end;
    for (; depth && end < source.length; end++) {
      if (source[end] === '{') depth++;
      else if (source[end] === '}') depth--;
    }
    functions.set(match[1], source.slice(start, end - 1));
  }
  const visited = new Set();
  function countReads(name) {
    if (visited.has(name)) return 0;
    visited.add(name);
    const body = functions.get(name);
    assert.ok(body, `Missing rule helper ${name}`);
    const own = [...body.matchAll(/firestore\.(?:get|exists)\s*\(/g)].length;
    return own + [...functions.keys()].filter(helper => new RegExp(`\\b${helper}\\s*\\(`).test(body))
      .reduce((sum, helper) => sum + countReads(helper), 0);
  }
  const reads = countReads('canUploadApprovalSource') + countReads('isSignedIn');
  assert.ok(reads <= 2, `Approval uploads use ${reads} Firestore reads; production Storage allows two.`);
});
