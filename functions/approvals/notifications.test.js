/* eslint-disable require-jsdoc, max-len */
import assert from "node:assert/strict";
import test from "node:test";
import {createApprovalsNotifications, buildApprovalNotification} from "./notifications.js";
import {hash} from "./domain.js";
import {memoryStore} from "./testing/memory-store.js";

function fixture() {
  const firestore = memoryStore();
  let stamp = 1800000000000;
  const email = [];
  const pumble = [];
  let failEmail = false;
  let failPumble = false;
  const reviewers = [{email: "alice@example.com"}, {email: "bob@example.com"}];
  firestore.data.set("centralApprovalPackages/pkg", {ownerUid: "owner", ownerEmail: "owner@example.com", status: "in_review", participantEmails: reviewers.map((r) => r.email), closedAtMs: null});
  firestore.data.set("centralApprovalPackages/pkg/items/item", {reviewers, sentVersion: 1});
  firestore.data.set("centralApprovalPackages/pkg/items/item/versions/1", {reviewers, sentAtMs: stamp});
  firestore.data.set("centralAdmin/root/users/owner", {active: true, email: "owner@example.com", pageAccess: {approvals: "edit"}});
  firestore.data.set("centralAdmin/root/users/alice", {active: true, email: "alice@example.com", notificationIntegrations: {pumble: {status: "linked", userId: "pumble-alice", botId: "bot", workspaceId: "workspace"}}});
  const service = createApprovalsNotifications({firestore, now: () => stamp, sendEmail: async (message) => {
    if (failEmail) throw new Error("provider unavailable"); email.push(message);
  }, sendPumble: async (message) => {
    if (failPumble) throw new Error("provider unavailable"); pumble.push(message);
  }});
  const seed = (id, extra = {}) => {
    const event = {id, packageId: "pkg", kind: "invitation", recipientEmail: "alice@example.com", recipientName: "Alice", actorName: "Owner", title: "Campaign", itemTitles: [id], itemRefs: [{itemId: "item", version: 1}], createdAtMs: stamp, notBeforeMs: stamp, status: "pending", attempts: 0, ...extra};
    firestore.data.set(`centralApprovalEvents/${id}`, event);
    return event;
  };
  return {firestore, service, email, pumble, seed, advance: (time) => {
    stamp += time;
  }, failEmail: (value) => {
    failEmail = value;
  }, failPumble: (value) => {
    failPumble = value;
  }, preferences: (value) => firestore.data.set(`centralApprovalPreferences/${hash("alice")}`, value), event: (id) => firestore.data.get(`centralApprovalEvents/${id}`)};
}

test("delivery leases prevent simultaneous/repeated sends, removed assignments suppress queued content", async () => {
  const f = fixture();
  f.seed("first");
  await Promise.all([f.service.dispatch(["first"]), f.service.dispatch(["first"])]);
  await f.service.dispatch(["first"]);
  assert.equal(f.email.length, 1);
  assert.equal(f.event("first").status, "sent");
  f.seed("removed");
  await f.firestore.doc("centralApprovalPackages/pkg/items/item").update({reviewers: [{email: "bob@example.com"}]});
  await f.service.dispatch(["removed"]);
  assert.equal(f.email.length, 1);
  assert.equal(f.event("removed").status, "skipped");
});

test("failed Pumble falls back to email, failed email retries without repeating completed Pumble", async () => {
  const f = fixture();
  f.preferences({email: false, pumble: true});
  f.failPumble(true);
  f.seed("fallback");
  await f.service.dispatch(["fallback"]);
  assert.equal(f.email.length, 1);
  assert.equal(f.event("fallback").status, "sent");
  f.failPumble(false);
  f.failEmail(true);
  f.preferences({email: true, pumble: true});
  f.seed("retry");
  await f.service.dispatch(["retry"]);
  assert.equal(f.event("retry").status, "pending");
  assert.equal(f.event("retry").channels.pumble, "sent");
  assert.equal(f.pumble.length, 1);
  f.advance(120000);
  f.failEmail(false);
  await f.service.drain();
  assert.equal(f.pumble.length, 1);
  assert.equal(f.email.length, 2);
  assert.equal(f.event("retry").status, "sent");
});

test("reply batching preserves delivery state so a new reply is not lost behind a partial retry", async () => {
  const f = fixture();
  f.preferences({email: true, pumble: true});
  f.seed("old feedback", {kind: "reply", channels: {pumble: "sent"}});
  f.seed("fresh feedback", {kind: "reply"});
  await f.service.drain();
  assert.equal(f.pumble.length, 1);
  assert.match(f.pumble[0].text, /fresh feedback/);
  assert.doesNotMatch(f.pumble[0].text, /old feedback/);
  assert.equal(f.event("old feedback").status, "sent");
  assert.equal(f.event("fresh feedback").status, "sent");
});

test("normal reply batching makes one counterpart email and dispatcher keeps recipient scopes separate", async () => {
  const f = fixture();
  f.seed("reply one", {kind: "reply"});
  f.seed("reply two", {kind: "reply"});
  await f.service.drain();
  assert.equal(f.email.length, 1);
  assert.match(f.email[0].text, /reply one/);
  assert.match(f.email[0].text, /reply two/);
  f.seed("Alice private");
  f.seed("Bob private", {recipientEmail: "bob@example.com"});
  await f.service.dispatch(["Alice private", "Bob private"]);
  const alice = f.email.find((message) => message.text.includes("Alice private"));
  const bob = f.email.find((message) => message.text.includes("Bob private"));
  assert.equal(alice.to, "alice@example.com");
  assert.equal(bob.to, "bob@example.com");
  assert.doesNotMatch(alice.text, /Bob private/);
  assert.doesNotMatch(bob.text, /Alice private/);
});

test("owner review notification requires current management and retries are manager-only", async () => {
  const f = fixture();
  f.seed("owner update", {kind: "review_submitted", recipientEmail: "owner@example.com"});
  await f.firestore.doc("centralAdmin/root/users/owner").update({pageAccess: {approvals: "none"}});
  await f.service.dispatch(["owner update"]);
  assert.equal(f.event("owner update").status, "skipped");
  f.seed("failed", {status: "failed"});
  await assert.rejects(f.service.retry({uid: "alice", guest: true, canCreate: true, isAdmin: true}, {packageId: "pkg", eventId: "failed"}), {status: 403});
  await f.service.retry({uid: "owner", guest: false, canCreate: true}, {packageId: "pkg", eventId: "failed"});
  assert.equal(f.event("failed").status, "pending");
});

test("notification HTML escapes user input and subject excludes injected header lines", () => {
  const message = buildApprovalNotification([{title: "Title\r\nBcc: attacker", actorName: "<script>", kind: "reply", packageId: "pkg", itemTitles: ["<img onerror=alert(1)>"]}]);
  assert.doesNotMatch(message.subject, /[\r\n]/);
  assert.doesNotMatch(message.html, /<script>|<img/);
  assert.match(message.html, /&lt;script&gt;/);
});
