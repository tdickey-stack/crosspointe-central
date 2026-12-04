/* eslint-disable require-jsdoc, max-len */
import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {approvalActorFromClaims, approvalGuestUid, createApprovalsAccessService, APPROVAL_GUEST_SESSION_MS, APPROVAL_REVIEW_LINK_MS} from "./access.js";
import {memoryStore} from "./testing/memory-store.js";
import {buildCentralGmailRawMessage_} from "../helpers/gmail-message.js";

const input = {packageId: "pkg", email: "alice@example.com"};
const tokenFrom = (url) => new URL(url).hash.slice("#review=".length);
function fixture(options = {}) {
  const firestore = memoryStore();
  let stamp = 1800000000000;
  let tokenNumber = 0;
  const deliveries = [];
  const tokens = [];
  firestore.data.set("centralApprovalPackages/pkg", {status: "in_review", participantEmails: [input.email], closedAtMs: null});
  const service = createApprovalsAccessService({firestore, now: () => stamp, createToken: () => (++tokenNumber).toString(16).padStart(64, "0"), sendEmail: async (message) => deliveries.push(message), auth: {
    verifyIdToken: async () => {
      throw new Error("Invalid token");
    },
    createCustomToken: async (uid, claims) => {
      tokens.push({uid, claims}); return `custom-token-${tokens.length}`;
    },
  }, ...options});
  return {firestore, service, deliveries, tokens, now: () => stamp, advance: (amount) => {
    stamp += amount;
  }, records: () => [...firestore.data].filter(([key]) => key.startsWith("centralApprovalAccess/link-")), requestRecord: () => [...firestore.data].find(([key]) => key.startsWith("centralApprovalAccess/request-"))?.[1]};
}

test("review links persist only token hashes, use fragments, and requests never expose links in API responses", async () => {
  const f = fixture();
  const result = await f.service.requestLink(input, "request-ip");
  const unknown = await f.service.requestLink({...input, email: "unknown@example.com"}, "other-ip");
  assert.deepEqual(result, unknown);
  assert.equal(f.deliveries.length, 1);
  const url = new URL(f.deliveries[0].text.match(/https:\/\/\S+/)[0]);
  const token = tokenFrom(url);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(url.pathname, "/approvals");
  assert.deepEqual([...url.searchParams], [["packageId", "pkg"]]);
  const records = f.records();
  assert.equal(records.length, 1);
  assert.equal(records[0][0], `centralApprovalAccess/link-${createHash("sha256").update(token).digest("hex")}`);
  assert.deepEqual(records[0][1], {packageId: "pkg", email: input.email, createdAtMs: f.now(), expiresAtMs: f.now() + APPROVAL_REVIEW_LINK_MS});
  assert.equal(JSON.stringify([...f.firestore.data]).includes(token), false);
  assert.equal(JSON.stringify(result).includes(token), false);
  assert.equal(f.requestRecord().deliveryState, "sent");
  assert.equal("requestCode" in f.service, false);
  assert.equal("verifyCode" in f.service, false);
});

test("reusable links survive repeated and concurrent scanner-style exchanges without consuming the link", async () => {
  const f = fixture();
  const url = await f.service.issueReviewLink(input);
  const token = tokenFrom(url);
  const before = structuredClone(f.records());
  const exchanges = await Promise.all(Array.from({length: 4}, () => f.service.exchangeLink({packageId: "pkg", token}, "scanner-ip")));
  assert.equal(exchanges.length, 4);
  await f.service.exchangeLink({packageId: "pkg", token}, "actual-reviewer-ip");
  assert.deepEqual(f.records(), before);
  assert.equal(f.tokens.length, 5);
  for (const issued of f.tokens) {
    assert.equal(issued.uid, approvalGuestUid(input.email, "pkg"));
    assert.deepEqual(issued.claims, {approvalsGuest: true, approvalsEmail: input.email, approvalsPackageId: "pkg", approvalsVerifiedAtMs: f.now()});
    assert.equal("canCreate" in issued.claims, false);
  }
});

test("links and identities are package-scoped even when the same email is assigned to two packages", async () => {
  const f = fixture();
  await f.firestore.doc("centralApprovalPackages/second").set({status: "in_review", participantEmails: [input.email], closedAtMs: null});
  const first = tokenFrom(await f.service.issueReviewLink(input));
  const second = tokenFrom(await f.service.issueReviewLink({...input, packageId: "second"}));
  await assert.rejects(f.service.exchangeLink({packageId: "second", token: first}), {status: 403, code: "approvals-link-invalid"});
  await f.service.exchangeLink({packageId: "pkg", token: first});
  await f.service.exchangeLink({packageId: "second", token: second});
  assert.notEqual(f.tokens[0].uid, f.tokens[1].uid);
  assert.ok(f.tokens.every((entry) => entry.uid.length <= 128));
  assert.throws(() => approvalGuestUid(input.email), {status: 400});
});

test("expiry, revocation, removal, cancellation, and closure retention are checked on every exchange", async () => {
  const f = fixture();
  const token = tokenFrom(await f.service.issueReviewLink(input));
  const recordPath = f.records()[0][0];
  await f.firestore.doc(recordPath).update({revoked: true});
  await assert.rejects(f.service.exchangeLink({packageId: "pkg", token}), {status: 403});
  await f.firestore.doc(recordPath).update({revoked: false, revokedAtMs: f.now()});
  await assert.rejects(f.service.exchangeLink({packageId: "pkg", token}), {status: 403});
  await f.firestore.doc(recordPath).update({revokedAtMs: null});
  await f.firestore.doc("centralApprovalPackages/pkg").update({participantEmails: []});
  await assert.rejects(f.service.exchangeLink({packageId: "pkg", token}), {status: 403});
  await assert.rejects(f.service.issueReviewLink(input), {status: 403});
  await f.firestore.doc("centralApprovalPackages/pkg").update({participantEmails: [input.email], status: "canceled"});
  await assert.rejects(f.service.exchangeLink({packageId: "pkg", token}), {status: 403});
  await assert.rejects(f.service.issueReviewLink(input), {status: 403});
  await f.firestore.doc("centralApprovalPackages/pkg").update({status: "approved", closedAtMs: f.now() - 29 * 86400000});
  await f.service.exchangeLink({packageId: "pkg", token});
  f.advance(86400000);
  await assert.rejects(f.service.exchangeLink({packageId: "pkg", token}), {status: 403});
  await f.firestore.doc("centralApprovalPackages/pkg").update({status: "in_review", closedAtMs: null});
  f.advance(APPROVAL_REVIEW_LINK_MS - 86400000);
  await assert.rejects(f.service.exchangeLink({packageId: "pkg", token}), {status: 403});
});

test("request cooldown/hour limits and exchange IP rate limits persist without token consumption", async () => {
  const f = fixture();
  await f.service.requestLink(input, "request-ip");
  await assert.rejects(f.service.requestLink(input, "request-ip"), {status: 429});
  for (let attempt = 0; attempt < 4; attempt++) {
    f.advance(61000); await f.service.requestLink(input, "request-ip");
  }
  f.advance(61000);
  await assert.rejects(f.service.requestLink(input, "request-ip"), {status: 429});
  for (let attempt = 0; attempt < 40; attempt++) await f.service.requestLink({...input, email: `unknown${attempt}@example.com`}, "request-attacker");
  await assert.rejects(f.service.requestLink({...input, email: "new@example.com"}, "request-attacker"), {status: 429});
  for (let attempt = 0; attempt < 100; attempt++) await assert.rejects(f.service.exchangeLink({packageId: "pkg", token: attempt ? "e".repeat(64) : "123456"}, "exchange-attacker"), {status: 403});
  await assert.rejects(f.service.exchangeLink({packageId: "pkg", token: "e".repeat(64)}, "exchange-attacker"), {status: 429});
  assert.equal(f.tokens.length, 0);
});

test("scoped guest claims never inherit staff permissions and old unscoped identities are rejected", () => {
  const now = 1800000000000;
  const profile = {active: true, email: input.email, pageAccess: {approvals: "admin"}};
  const claims = {uid: approvalGuestUid(input.email, "pkg"), approvalsGuest: true, approvalsEmail: input.email, approvalsPackageId: "pkg", approvalsVerifiedAtMs: now};
  assert.deepEqual(approvalActorFromClaims(claims, profile, now), {uid: claims.uid, email: input.email, name: "alice", canCreate: false, isAdmin: false, guest: true, guestPackageId: "pkg"});
  assert.throws(() => approvalActorFromClaims({...claims, uid: "staff-user"}, profile, now), {status: 401});
  assert.throws(() => approvalActorFromClaims({...claims, approvalsPackageId: "other"}, profile, now), {status: 401});
  assert.throws(() => approvalActorFromClaims({...claims, approvalsPackageId: undefined}, profile, now), {status: 401});
  const oldUid = `approval-${createHash("sha256").update(input.email).digest("hex").slice(0, 48)}`;
  assert.throws(() => approvalActorFromClaims({...claims, uid: oldUid, approvalsPackageId: undefined}, profile, now), {status: 401});
  assert.throws(() => approvalActorFromClaims(claims, profile, now + APPROVAL_GUEST_SESSION_MS), {status: 401});
  assert.throws(() => approvalActorFromClaims({...claims, approvalsVerifiedAtMs: now + 61000}, profile, now), {status: 401});
  for (const verifiedAt of [String(now), now + 0.5, 0, NaN, Infinity]) {
    assert.throws(() => approvalActorFromClaims({...claims, approvalsVerifiedAtMs: verifiedAt}, profile, now), {status: 401});
  }
  assert.throws(() => approvalActorFromClaims({uid: "staff", email: input.email, email_verified: false}, profile, now), {status: 403});
  assert.equal(approvalActorFromClaims({uid: "staff", email: input.email, email_verified: true}, profile, now).isAdmin, true);
});

test("request email contains a one-click link with current base URL and valid Gmail plain-text MIME", async () => {
  let baseUrl = "https://first-preview.web.app";
  const f = fixture({baseUrl: async () => baseUrl});
  await f.service.requestLink(input);
  f.advance(61000);
  baseUrl = "https://second-preview.web.app";
  await f.service.requestLink(input);
  const message = f.deliveries[1];
  const url = new URL(message.text.match(/https:\/\/\S+/)[0]);
  assert.equal(url.origin, baseUrl);
  assert.deepEqual([...url.searchParams.keys()], ["packageId"]);
  assert.match(url.hash, /^#review=[a-f0-9]{64}$/);
  assert.equal(url.href.includes(input.email), false);
  const raw = Buffer.from(buildCentralGmailRawMessage_({...message, fromName: "CrossPointe Central", fromEmail: "central@crosspointe.tv"}), "base64url").toString();
  assert.match(raw, /From: .*<central@crosspointe.tv>/);
  assert.match(raw, /Content-Type: text\/plain/);
  const body = raw.split("Content-Transfer-Encoding: base64\r\n\r\n")[1].split("\r\n--")[0];
  assert.match(Buffer.from(body, "base64").toString(), /#review=/);
});

test("delivery failures remain generic and unsafe token generators fail closed", async () => {
  const f = fixture({sendEmail: async () => {
    throw new Error("Provider credentials unavailable");
  }});
  const known = await f.service.requestLink(input);
  const unknown = await f.service.requestLink({...input, email: "unknown@example.com"});
  assert.deepEqual(known, unknown);
  assert.equal(f.requestRecord().deliveryState, "failed");
  assert.equal(JSON.stringify(known).includes("credentials"), false);
  const unavailable = fixture({baseUrl: async () => {
    throw new Error("Config unavailable");
  }});
  await unavailable.service.requestLink(input);
  assert.equal(unavailable.deliveries.length, 0);
  assert.equal(unavailable.requestRecord().deliveryState, "failed");
  const weak = fixture({createToken: () => "123456"});
  await assert.rejects(weak.service.issueReviewLink(input), {status: 503});
  assert.equal(weak.records().length, 0);
});
