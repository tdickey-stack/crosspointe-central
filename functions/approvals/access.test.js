/* eslint-disable require-jsdoc, max-len */
import assert from "node:assert/strict";
import test from "node:test";
import {approvalActorFromClaims, approvalGuestUid, createApprovalsAccessService, APPROVAL_GUEST_SESSION_MS} from "./access.js";
import {memoryStore} from "./testing/memory-store.js";

function fixture() {
  const firestore = memoryStore();
  let stamp = 1800000000000;
  const deliveries = [];
  const tokens = [];
  firestore.data.set("centralApprovalPackages/pkg", {participantEmails: ["alice@example.com"], closedAtMs: null});
  const service = createApprovalsAccessService({firestore, now: () => stamp, createCode: () => "123456", createSalt: () => "private-salt", sendEmail: async (message) => deliveries.push(message), auth: {
    verifyIdToken: async () => {
      throw new Error("Invalid token");
    },
    createCustomToken: async (uid, claims) => {
      tokens.push({uid, claims}); return "custom-token";
    },
  }});
  return {firestore, service, deliveries, tokens, now: () => stamp, advance: (amount) => {
    stamp += amount;
  }, challenge: () => [...firestore.data].find(([key]) => key.startsWith("centralApprovalAccess/code-"))?.[1]};
}
const input = {packageId: "pkg", email: "alice@example.com"};

test("OTP requests are generic, hashed, and require live sent membership", async () => {
  const f = fixture();
  const assigned = await f.service.requestCode(input, "ip-a");
  const unassigned = await f.service.requestCode({...input, email: "unknown@example.com"}, "ip-b");
  assert.deepEqual(assigned, unassigned);
  assert.equal(f.deliveries.length, 1);
  assert.equal(JSON.stringify([...f.firestore.data]).includes("123456"), false);
  assert.equal(f.challenge().deliveryState, "sent");
  await f.firestore.doc("centralApprovalPackages/pkg").update({participantEmails: []});
  await assert.rejects(f.service.verifyCode({...input, code: "123456"}, "ip-a"), {status: 403});
  assert.equal(f.tokens.length, 0);
});

test("wrong OTP attempts commit, lock after five failures, and cannot be replayed concurrently", async () => {
  const f = fixture();
  await f.service.requestCode(input);
  for (let attempt = 1; attempt <= 5; attempt++) {
    await assert.rejects(f.service.verifyCode({...input, code: "999999"}), {status: 403});
    assert.equal(f.challenge().attempts, attempt);
  }
  await assert.rejects(f.service.verifyCode({...input, code: "123456"}), {status: 403});
  f.advance(61000);
  await f.service.requestCode(input);
  const results = await Promise.allSettled([f.service.verifyCode({...input, code: "123456"}), f.service.verifyCode({...input, code: "123456"})]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(f.tokens.length, 1);
  assert.equal(f.tokens[0].uid, approvalGuestUid(input.email));
  assert.equal(f.tokens[0].claims.approvalsGuest, true);
});

test("OTP expiration and request/IP verification rate limits are enforced", async () => {
  const f = fixture();
  await f.service.requestCode(input, "same-ip");
  await assert.rejects(f.service.requestCode(input, "same-ip"), {status: 429});
  f.advance(10 * 60000);
  await assert.rejects(f.service.verifyCode({...input, code: "123456"}), {status: 403});
  for (let attempt = 0; attempt < 4; attempt++) {
    f.advance(61000); await f.service.requestCode(input, "same-ip");
  }
  f.advance(61000);
  await assert.rejects(f.service.requestCode(input, "same-ip"), {status: 429});
  for (let attempt = 0; attempt < 100; attempt++) await assert.rejects(f.service.verifyCode({...input, email: `other${attempt}@example.com`, code: "123456"}, "attacker"), {status: 403});
  await assert.rejects(f.service.verifyCode({...input, code: "123456"}, "attacker"), {status: 429});
});

test("guest claims cannot inherit staff privileges, staff must be active and verified, sessions expire", () => {
  const now = 1800000000000;
  const profile = {active: true, email: input.email, pageAccess: {approvals: "admin"}};
  const claims = {uid: approvalGuestUid(input.email), approvalsGuest: true, approvalsEmail: input.email, approvalsVerifiedAtMs: now};
  assert.deepEqual(approvalActorFromClaims(claims, profile, now), {uid: claims.uid, email: input.email, name: "alice", canCreate: false, isAdmin: false, guest: true});
  assert.throws(() => approvalActorFromClaims({...claims, uid: "staff-user"}, profile, now), {status: 401});
  assert.throws(() => approvalActorFromClaims(claims, profile, now + APPROVAL_GUEST_SESSION_MS), {status: 401});
  assert.throws(() => approvalActorFromClaims({uid: "staff", email: input.email, email_verified: false}, profile, now), {status: 403});
  assert.equal(approvalActorFromClaims({uid: "staff", email: input.email, email_verified: true}, {...profile, active: false}, now).canCreate, false);
  assert.equal(approvalActorFromClaims({uid: "staff", email: input.email, email_verified: true}, {...profile, email: "someone@example.com"}, now).canCreate, false);
  assert.equal(approvalActorFromClaims({uid: "staff", email: input.email, email_verified: true}, profile, now).isAdmin, true);
});
