/* eslint-disable require-jsdoc, max-len */
import assert from "node:assert/strict";
import test from "node:test";
import {createApprovalsNotifications, buildApprovalNotification} from "./notifications.js";
import {hash} from "./domain.js";
import {memoryStore} from "./testing/memory-store.js";
import {buildCentralGmailRawMessage_} from "../helpers/gmail-message.js";
import {createPumbleChangeRequestTransport} from "../change-requests/pumble.js";
import {createApprovalsService} from "./service.js";
import {randomUUID} from "node:crypto";

function fixture(options = {}) {
  const firestore = memoryStore();
  let stamp = 1800000000000;
  const email = [];
  const pumble = [];
  const linkCalls = [];
  let failEmail = false;
  let failPumble = false;
  const reviewers = [{email: "alice@example.com"}, {email: "bob@example.com"}];
  firestore.data.set("centralApprovalPackages/pkg", {ownerUid: "owner", ownerEmail: "owner@example.com", status: "in_review", participantEmails: reviewers.map((r) => r.email), closedAtMs: null});
  firestore.data.set("centralApprovalPackages/pkg/items/item", {reviewers, sentVersion: 1, currentVersion: 1, status: "in_review"});
  firestore.data.set("centralApprovalPackages/pkg/items/item/versions/1", {reviewers, sentAtMs: stamp});
  firestore.data.set("centralAdmin/root/users/owner", {active: true, email: "owner@example.com", pageAccess: {approvals: "edit"}});
  firestore.data.set("centralAdmin/root/users/alice", {active: true, email: "alice@example.com", notificationIntegrations: {pumble: {status: "linked", userId: "pumble-alice", botId: "bot", workspaceId: "workspace"}}});
  const service = createApprovalsNotifications({firestore, now: () => stamp, createReviewLink: async (input) => {
    linkCalls.push(input);
    return `https://central.crosspointe.tv/approvals?packageId=${input.packageId}#review=${"a".repeat(64)}`;
  }, sendEmail: async (message) => {
    if (failEmail) throw new Error("provider unavailable"); email.push(message);
  }, sendPumble: async (message) => {
    if (failPumble) throw new Error("provider unavailable"); pumble.push(message);
  }, ...options});
  const seed = (id, extra = {}) => {
    const event = {id, packageId: "pkg", kind: "invitation", recipientEmail: "alice@example.com", recipientName: "Alice", actorName: "Owner", title: "Campaign", itemTitles: [id], itemRefs: [{itemId: "item", version: 1}], createdAtMs: stamp, notBeforeMs: stamp, status: "pending", attempts: 0, ...extra};
    firestore.data.set(`centralApprovalEvents/${id}`, event);
    return event;
  };
  return {firestore, service, email, pumble, linkCalls, seed, advance: (time) => {
    stamp += time;
  }, failEmail: (value) => {
    failEmail = value;
  }, failPumble: (value) => {
    failPumble = value;
  }, preferences: (value) => firestore.data.set(`centralApprovalPreferences/${hash("alice")}`, value), event: (id) => firestore.data.get(`centralApprovalEvents/${id}`)};
}

async function workflowFixture({otherReviewer = false, titles = ["Copy"]} = {}) {
  const f = fixture();
  const owner = {uid: "owner", email: "owner@example.com", name: "Owner", guest: false, canCreate: true};
  const alice = {uid: "alice", email: "alice@example.com", name: "Alice", guest: true, canCreate: false};
  const bob = {uid: "bob", email: "bob@example.com", name: "Bob", guest: true, canCreate: false};
  // Every action deliberately shares a timestamp: immutable sequence must order it.
  const workflow = createApprovalsService({firestore: f.firestore, now: () => 1800000000000});
  const execute = (actor, action, fields) => workflow.execute(actor, {action, actionId: randomUUID(), ...fields});
  let pkg = (await execute(owner, "createPackage", {title: "Campaign", brief: "Brief"})).package;
  const reviewers = (otherReviewer ? [alice, bob] : [alice]).map((actor) => ({email: actor.email, name: actor.name}));
  for (const title of titles) pkg = (await execute(owner, "saveItem", {packageId: pkg.id, title, type: "copy", reviewers, content: {text: title}})).package;
  pkg = (await execute(owner, "sendItems", {packageId: pkg.id, itemIds: pkg.items.map((item) => item.id)})).package;
  const review = (actor, reviews) => execute(actor, "submitReview", {packageId: pkg.id, reviews: reviews.map(([item, decision]) => ({itemId: item.id, version: item.currentVersion, decision}))});
  const events = () => [...f.firestore.data].filter(([path, event]) => path.startsWith("centralApprovalEvents/") && event.packageId === pkg.id).map(([, event]) => event);
  return {...f, pkg, owner, alice, bob, review, events};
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
  assert.equal(f.pumble[0].recipientEmail, "alice@example.com");
  assert.equal(f.pumble[0].recipientUserId, "pumble-alice");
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

test("mixed-item invitations retain currently assigned items without leaking removed titles", async () => {
  const f = fixture();
  const path = "centralApprovalPackages/pkg/items/remaining";
  const reviewers = [{email: "alice@example.com"}];
  await f.firestore.doc(path).set({reviewers, currentVersion: 1, sentVersion: 1, status: "in_review", title: "Still assigned"});
  await f.firestore.doc(`${path}/versions/1`).set({reviewers, sentAtMs: 1800000000000, title: "Still assigned"});
  f.seed("mixed", {itemTitles: ["Removed private title", "Still assigned"], itemRefs: [{itemId: "item", version: 1}, {itemId: "remaining", version: 1}]});
  await f.firestore.doc("centralApprovalPackages/pkg/items/item").update({reviewers: [{email: "bob@example.com"}]});
  await f.service.dispatch(["mixed"]);
  assert.equal(f.email.length, 1);
  assert.match(f.email[0].text, /Still assigned/);
  assert.doesNotMatch(f.email[0].text + f.email[0].html, /Removed private title/);
  assert.equal(f.event("mixed").status, "sent");
});

test("new drafts, newer sent revisions, canceled requests and previous completion cycles suppress stale notifications", async () => {
  const f = fixture();
  f.seed("old invitation");
  f.seed("old review", {kind: "review_submitted", recipientEmail: "owner@example.com", reviewOutcome: "changes_requested"});
  await f.firestore.doc("centralApprovalPackages/pkg/items/item").update({currentVersion: 2});
  await f.service.dispatch(["old invitation", "old review"]);
  assert.equal(f.email.length, 0);
  assert.equal(f.event("old invitation").status, "skipped");
  assert.equal(f.event("old review").status, "skipped");
  await f.firestore.doc("centralApprovalPackages/pkg/items/item").update({currentVersion: 2, sentVersion: 2});
  f.seed("superseded revision", {kind: "revision"});
  await f.service.dispatch(["superseded revision"]);
  assert.equal(f.email.length, 0);
  await f.firestore.doc("centralApprovalPackages/pkg/items/item").update({currentVersion: 1, sentVersion: 1});
  await f.firestore.doc("centralApprovalPackages/pkg").update({status: "canceled"});
  f.seed("canceled review", {kind: "review_submitted", recipientEmail: "owner@example.com"});
  await f.service.dispatch(["canceled review"]);
  assert.equal(f.email.length, 0);
  await f.firestore.doc("centralApprovalPackages/pkg").update({status: "approved", closedAtMs: 1800000000001});
  f.seed("previous completed", {kind: "completed", recipientEmail: "owner@example.com"});
  await f.service.dispatch(["previous completed"]);
  assert.equal(f.email.length, 0);
});

test("delivery retries stop after six provider failures and a manager retry uses current configured URL", async () => {
  const f = fixture();
  let baseUrl = "https://initial-preview.web.app";
  let unavailable = true;
  const service = createApprovalsNotifications({firestore: f.firestore, now: () => 1900000000000, baseUrl: async () => baseUrl, createReviewLink: async ({packageId}) => `${baseUrl}/approvals?packageId=${packageId}#review=${"a".repeat(64)}`, sendEmail: async (message) => {
    if (unavailable) throw new Error("Provider unavailable"); f.email.push(message);
  }, sendPumble: async () => {}});
  f.seed("failed provider");
  for (let index = 0; index < 6; index++) {
    await f.firestore.doc("centralApprovalEvents/failed provider").update({notBeforeMs: 0});
    await service.dispatch(["failed provider"]);
  }
  assert.equal(f.event("failed provider").status, "failed");
  assert.equal(f.event("failed provider").attempts, 6);
  unavailable = false;
  baseUrl = "https://approved-preview.web.app";
  await service.retry({uid: "owner", guest: false, canCreate: true}, {packageId: "pkg", eventId: "failed provider"});
  await service.dispatch(["failed provider"]);
  assert.equal(f.email.length, 1);
  assert.match(f.email[0].text, /https:\/\/approved-preview.web.app\/approvals\?packageId=pkg/);
  assert.equal(f.event("failed provider").status, "sent");
});

test("approval messages satisfy actual Central Gmail MIME and linked Pumble transport contracts", async () => {
  const message = buildApprovalNotification(Array.from({length: 20}, (_, index) => ({kind: "reply", title: "A".repeat(240), actorName: `${index}${"B".repeat(150)}`, packageId: "pkg", itemTitles: Array.from({length: 40}, (_, item) => `${index}-${item}${"C".repeat(235)}`)})), "https://preview.web.app");
  const sent = [];
  const transport = createPumbleChangeRequestTransport({apiClient: {sendDirectMessage: async (input) => {
    sent.push(input); return {id: "pumble-message"};
  }}});
  await transport.send({recipientUserId: "linked-alice", botUserId: "central-bot", text: message.pumbleText});
  assert.equal(sent[0].userId, "linked-alice");
  assert.equal(sent[0].text, message.pumbleText);
  assert.ok(message.text.length <= 10000);
  assert.ok(message.pumbleText.length <= 10000);
  assert.match(message.pumbleText, /<https:\/\/preview.web.app\/approvals\?packageId=pkg\|Review your items>$/);
  assert.match(message.text, /more items/);
  assert.match(message.text, /https:\/\/preview.web.app\/approvals\?packageId=pkg$/);
  const raw = Buffer.from(buildCentralGmailRawMessage_({...message, to: "alice@example.com", fromName: "CrossPointe Central", fromEmail: "central@crosspointe.tv"}), "base64url").toString();
  assert.match(raw, /From: .*<central@crosspointe.tv>/);
  assert.match(raw, /To: alice@example.com/);
  assert.match(raw, /Content-Type: text\/plain/);
  assert.match(raw, /Content-Type: text\/html/);
  assert.match(raw, /Content-Transfer-Encoding: base64/);
  assert.match(buildApprovalNotification([{kind: "review_submitted", title: "Package", packageId: "pkg"}]).subject, /^Review received:/);
});

test("Pumble uses explicit preview links while email retains plain URLs and guest fragments", async () => {
  const baseUrl = "https://crosspointe-central--approvals-xw483i0w.web.app";
  const staffUrl = `${baseUrl}/approvals?packageId=pkg`;
  const guestUrl = `${staffUrl}#review=${"a".repeat(64)}`;
  const event = {kind: "completed", title: "Campaign", packageId: "pkg", itemTitles: ["Copy"]};
  for (const reviewUrl of [undefined, guestUrl]) {
    const url = reviewUrl || staffUrl;
    const message = buildApprovalNotification([event], baseUrl, reviewUrl);
    assert.ok(message.pumbleText.endsWith(`<${url}|Review your items>`));
    assert.ok(message.text.endsWith(`Review your items: ${url}`));
    assert.doesNotMatch(message.text, /\|Review your items>/);
  }
  const f = fixture({baseUrl, createReviewLink: async () => guestUrl});
  f.preferences({email: true, pumble: true});
  f.seed("preview invitation");
  await f.service.dispatch(["preview invitation"]);
  assert.equal(f.pumble.length, 1);
  assert.equal(f.email.length, 1);
  assert.ok(f.pumble[0].text.endsWith(`<${guestUrl}|Review your items>`));
  assert.ok(f.email[0].text.endsWith(`Review your items: ${guestUrl}`));
  assert.equal(f.email[0].pumbleText, undefined);
});

test("real workflow skips queued changes-requested after same-version approval completes the package", async () => {
  const f = await workflowFixture();
  const item = f.pkg.items[0];
  await f.review(f.alice, [[item, "changes_requested"]]);
  const old = f.events().find((event) => event.kind === "review_submitted");
  const result = await f.review(f.alice, [[item, "approved"]]);
  assert.equal(result.package.status, "approved");
  const completed = f.events().find((event) => event.kind === "completed");
  await f.service.dispatch([old.id, completed.id]);
  assert.equal(f.event(old.id).status, "skipped");
  assert.equal(f.event(completed.id).status, "sent");
  assert.equal(f.email.length, 1);
  assert.match(f.email[0].subject, /^Approval complete:/);
  assert.doesNotMatch(f.email[0].text, /requested changes/);
});

test("same-version decision provenance suppresses only obsolete submissions while another reviewer remains outstanding", async () => {
  const f = await workflowFixture({otherReviewer: true});
  const item = f.pkg.items[0];
  await f.review(f.alice, [[item, "changes_requested"]]);
  const old = f.events().find((event) => event.kind === "review_submitted");
  const result = await f.review(f.alice, [[item, "approved"]]);
  assert.equal(result.package.status, "in_review");
  const current = f.events().find((event) => event.kind === "review_submitted" && event.id !== old.id);
  assert.equal(current.createdAtMs, old.createdAtMs);
  assert.ok(current.itemRefs[0].decisionSequence > old.itemRefs[0].decisionSequence);
  await f.service.dispatch([old.id, current.id]);
  assert.equal(f.event(old.id).status, "skipped");
  assert.equal(f.event(current.id).status, "sent");
  assert.equal(f.email.length, 1);
  assert.match(f.email[0].subject, /^Items approved:/);
  await f.review(f.bob, [[item, "changes_requested"]]);
  const bob = f.events().find((event) => event.kind === "review_submitted" && event.actorEmail === f.bob.email);
  await f.service.dispatch([bob.id]);
  assert.equal(f.event(bob.id).status, "sent");
  assert.match(f.email[1].subject, /^Changes requested:/);
});

test("partially superseded real review batch retains valid item decisions and recomputes its outcome", async () => {
  const f = await workflowFixture({titles: ["Superseded item", "Still approved item"]});
  const [first, second] = f.pkg.items;
  await f.review(f.alice, [[first, "changes_requested"], [second, "approved"]]);
  const old = f.events().find((event) => event.kind === "review_submitted");
  assert.equal(old.reviewOutcome, "changes_requested");
  await f.review(f.alice, [[first, "approved"]]);
  await f.service.dispatch([old.id]);
  assert.equal(f.event(old.id).status, "sent");
  assert.equal(f.email.length, 1);
  assert.match(f.email[0].subject, /^Items approved:/);
  assert.match(f.email[0].text, /Still approved item/);
  assert.doesNotMatch(f.email[0].text + f.email[0].html, /Superseded item|requested changes/);
});

test("removed reviewer and missing or mismatched immutable decision provenance fail closed", async () => {
  const f = await workflowFixture({otherReviewer: true});
  const item = f.pkg.items[0];
  await f.review(f.alice, [[item, "changes_requested"]]);
  const original = f.events().find((event) => event.kind === "review_submitted");
  const malformed = [
    {...original, actorEmail: ""},
    {...original, itemRefs: [{itemId: item.id, version: 1}]},
    {...original, itemRefs: [{...original.itemRefs[0], decisionId: "0".repeat(64)}]},
    {...original, itemRefs: [{...original.itemRefs[0], decisionSequence: original.itemRefs[0].decisionSequence + 1}]},
    {...original, itemRefs: [null]},
    {...original, itemRefs: {}},
  ];
  for (let index = 0; index < malformed.length; index++) {
    const id = `malformed_${index}`;
    await f.firestore.doc(`centralApprovalEvents/${id}`).set({...malformed[index], id});
    await f.service.dispatch([id]);
    assert.equal(f.event(id).status, "skipped");
  }
  // Check live assignment independently of the normal version-bump mechanism.
  await f.firestore.doc(`centralApprovalPackages/${f.pkg.id}/items/${item.id}`).update({reviewers: [{email: f.bob.email}]});
  await f.service.dispatch([original.id]);
  assert.equal(f.event(original.id).status, "skipped");
  assert.equal(f.email.length, 0);
});

test("reviewer invitations, revisions and replies receive private direct links without persisting bearer URLs", async () => {
  const f = fixture();
  for (const kind of ["invitation", "revision", "reply"]) {
    f.seed(kind, {kind});
    await f.service.dispatch([kind]);
  }
  assert.equal(f.email.length, 3);
  assert.deepEqual(f.linkCalls, Array.from({length: 3}, () => ({packageId: "pkg", email: "alice@example.com"})));
  for (const message of f.email) {
    const url = new URL(message.text.match(/https:\/\/\S+/)[0]);
    assert.deepEqual([...url.searchParams], [["packageId", "pkg"]]);
    assert.match(url.hash, /^#review=[a-f0-9]{64}$/);
    assert.match(message.html, /#review=/);
  }
  assert.equal(JSON.stringify([...f.firestore.data]).includes("a".repeat(64)), false);
});

test("owner review, completion and reply notices retain canonical staff URLs", async () => {
  const f = await workflowFixture({otherReviewer: true});
  await f.review(f.alice, [[f.pkg.items[0], "approved"]]);
  const reviewEvent = f.events().find((event) => event.kind === "review_submitted");
  await f.service.dispatch([reviewEvent.id]);
  await f.review(f.bob, [[f.pkg.items[0], "approved"]]);
  const completed = f.events().find((event) => event.kind === "completed");
  await f.service.dispatch([completed.id]);
  await f.firestore.doc("centralApprovalEvents/owner-reply").set({...reviewEvent, id: "owner-reply", kind: "reply", status: "pending", notBeforeMs: 0});
  await f.service.dispatch(["owner-reply"]);
  assert.equal(f.email.length, 3);
  assert.equal(f.linkCalls.length, 0);
  for (const message of f.email) {
    assert.doesNotMatch(message.text + message.html, /#review=/);
    assert.match(message.text, /https:\/\/central.crosspointe.tv\/approvals\?packageId=/);
  }
});

test("explicit pilot invitation to an owner who is also assigned still receives a restricted reviewer link", async () => {
  const f = fixture();
  const reviewers = [{email: "owner@example.com"}];
  await f.firestore.doc("centralApprovalPackages/pkg").update({participantEmails: ["owner@example.com"]});
  await f.firestore.doc("centralApprovalPackages/pkg/items/item").update({reviewers});
  await f.firestore.doc("centralApprovalPackages/pkg/items/item/versions/1").update({reviewers});
  f.seed("pilot-invitation", {recipientEmail: "owner@example.com", actorName: "Central Approvals pilot test"});
  await f.service.dispatch(["pilot-invitation"]);
  assert.deepEqual(f.linkCalls, [{packageId: "pkg", email: "owner@example.com"}]);
  assert.match(f.email[0].text, /#review=/);
});

test("reviewer delivery fails closed when link issuance is unavailable", async () => {
  const f = fixture({createReviewLink: async () => {
    throw new Error("Unavailable");
  }});
  f.seed("missing-link");
  await f.service.dispatch(["missing-link"]);
  assert.equal(f.email.length, 0);
  assert.equal(f.pumble.length, 0);
  assert.equal(f.event("missing-link").status, "pending");
  const message = buildApprovalNotification([{kind: "invitation", packageId: "pkg", title: "Pilot"}], "https://central.crosspointe.tv", `https://central.crosspointe.tv/approvals?packageId=pkg#review=${"c".repeat(64)}`);
  assert.match(message.text, /#review=c{64}/);
  assert.match(message.html, /#review=c{64}/);
});
