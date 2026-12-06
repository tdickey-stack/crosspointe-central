/* eslint-disable require-jsdoc, max-len */
import assert from "node:assert/strict";
import test from "node:test";
import {randomUUID} from "node:crypto";
import {createApprovalsService} from "./service.js";
import {hash, RETENTION_MS} from "./domain.js";
import {memoryStore} from "./testing/memory-store.js";

const owner = {uid: "owner", email: "owner@example.com", name: "Owner", canCreate: true, isAdmin: false, guest: false};
const alice = {uid: "alice", email: "alice@example.com", name: "Alice", canCreate: false, guest: true};
const bob = {uid: "bob", email: "bob@example.com", name: "Bob", canCreate: false, guest: true};
const reviewer = (actor) => ({email: actor.email, name: actor.name});
function fixture({sortItemDocuments = false} = {}) {
  const db = memoryStore();
  if (sortItemDocuments) {
    const runTransaction = db.runTransaction;
    db.runTransaction = (callback) => runTransaction((tx) => callback({
      ...tx,
      async get(target) {
        const snapshot = await tx.get(target);
        if (!target.path.endsWith("/items")) return snapshot;
        return {...snapshot, docs: snapshot.docs.toSorted((a, b) => a.id.localeCompare(b.id))};
      },
    }));
  }
  let time = 1800000000000;
  const assets = new Map();
  let resolveCount = 0;
  const service = createApprovalsService({firestore: db, now: () => time, resolveAssets: async (_a, _p, ids) => {
    resolveCount++; return ids.map((id) => assets.get(id));
  }});
  const execute = (actor, action, args = {}) => service.execute(actor, {action, actionId: randomUUID(), ...args});
  const create = async () => (await execute(owner, "createPackage", {title: "Campaign", brief: "Original brief", dueDate: "2026-12-03"})).package;
  const save = async (pkg, args = {}) => (await execute(owner, "saveItem", {packageId: pkg.id, title: "Copy", type: "copy", reviewers: [reviewer(alice)], content: {text: "Hello world", assetIds: []}, ...args})).package;
  const send = async (pkg, itemIds = pkg.items.map((i) => i.id)) => (await execute(owner, "sendItems", {packageId: pkg.id, itemIds})).package;
  const review = (actor, pkg, reviews) => execute(actor, "submitReview", {packageId: pkg.id, reviews});
  const events = () => [...db.data].filter(([key]) => key.startsWith("centralApprovalEvents/")).map(([, value]) => value);
  return {db, service, assets, execute, create, save, send, review, events, setTime: (n) => {
    time = n;
  }, now: () => time, get resolveCount() {
    return resolveCount;
  }};
}

test("management permission is separate from assignment and guest claims never grant management", async () => {
  const f = fixture();
  await assert.rejects(f.execute(alice, "createPackage", {title: "No"}), {status: 403});
  let pkg = await f.save(await f.create());
  await assert.rejects(f.service.get(alice, pkg.id), {status: 403});
  pkg = await f.send(pkg);
  assert.equal((await f.service.get(alice, pkg.id)).canManage, false);
  await assert.rejects(f.execute({...alice, canCreate: true, isAdmin: true}, "updatePackage", {packageId: pkg.id, title: "No"}), {status: 403});
  await assert.rejects(f.execute({...owner, canCreate: false}, "saveItem", {packageId: pkg.id}), {status: 403});
  await assert.rejects(f.service.get(bob, pkg.id), {status: 403});
});

test("a review link cannot list, read, comment on, or approve another assigned package", async () => {
  const f = fixture();
  const first = await f.send(await f.save(await f.create()));
  const second = await f.send(await f.save(await f.create()));
  const scoped = {...alice, guestPackageId: first.id};
  assert.equal((await f.service.get(scoped, first.id)).package.id, first.id);
  assert.deepEqual((await f.service.list(scoped)).packages.map((pkg) => pkg.id), [first.id]);
  await assert.rejects(f.service.get(scoped, second.id), {status: 403});
  await assert.rejects(f.execute(scoped, "comment", {packageId: second.id, itemId: second.items[0].id, version: 1, text: "No access", anchor: {kind: "general"}}), {status: 403});
  await assert.rejects(f.review(scoped, second, [{itemId: second.items[0].id, version: 1, decision: "approved"}]), {status: 403});
  // Existing verified Google identities can still see all of their assignments.
  assert.equal((await f.service.list(alice)).packages.length, 2);
});

test("concurrent saves allocate immutable versions; same-action retries create exactly one version", async () => {
  const f = fixture();
  let pkg = await f.save(await f.create());
  const itemId = pkg.items[0].id;
  await Promise.all([f.save(pkg, {itemId, content: {text: "Second"}}), f.save(pkg, {itemId, content: {text: "Third"}})]);
  pkg = (await f.service.get(owner, pkg.id)).package;
  assert.deepEqual(pkg.items[0].versions.map((v) => v.version), [1, 2, 3]);
  assert.deepEqual(new Set(pkg.items[0].versions.map((v) => v.text)), new Set(["Hello world", "Second", "Third"]));
  const command = {action: "saveItem", actionId: randomUUID(), packageId: pkg.id, itemId, title: "Copy", type: "copy", reviewers: [reviewer(alice)], content: {text: "Fourth"}};
  await Promise.all([f.service.execute(owner, command), f.service.execute(owner, command)]);
  assert.equal((await f.service.get(owner, pkg.id)).package.items[0].currentVersion, 4);
  assert.ok(f.db.retries > 0);
  await assert.rejects(f.service.execute(owner, {...command, title: "Changed"}), {code: "action_conflict"});
});

test("new items reload in creation order at equal timestamps and reviewers keep that relative order", async () => {
  const f = fixture({sortItemDocuments: true});
  let pkg = await f.create();
  const actionId = (n) => `10000000-0000-4000-8000-00000000000${n}`;
  pkg = await f.save(pkg, {actionId: actionId(1), title: "Slide 1"});
  const firstId = pkg.items[0].id;
  pkg = await f.save(pkg, {actionId: actionId(2), title: "Slide 2", reviewers: [reviewer(bob)]});
  pkg = await f.save(pkg, {actionId: actionId(3), title: "Caption"});
  const titles = (value) => value.items.map((item) => item.title);
  assert.ok(pkg.items.at(-1).id.localeCompare(firstId) < 0, "document IDs sort in a different order");
  assert.deepEqual(titles((await f.service.get(owner, pkg.id)).package), ["Slide 1", "Slide 2", "Caption"]);

  f.setTime(f.now() + 1);
  pkg = await f.save(pkg, {itemId: firstId, title: "Updated slide"});
  pkg = await f.send(pkg);
  assert.deepEqual(titles(pkg), ["Updated slide", "Slide 2", "Caption"]);
  const review = (await f.service.get(alice, pkg.id)).package;
  assert.deepEqual(titles(review), ["Updated slide", "Caption"]);
  assert.ok(review.items.every((item) => !Object.hasOwn(item, "creationSequence")));
});

test("historical items precede new items using their first version timestamp and document ID", async () => {
  const f = fixture({sortItemDocuments: true});
  let pkg = await f.create();
  const actionId = (n) => `10000000-0000-4000-8000-00000000000${n}`;
  pkg = await f.save(pkg, {actionId: actionId(4), title: "Earliest"});
  const firstId = pkg.items[0].id;
  f.setTime(f.now() + 1000);
  pkg = await f.save(pkg, {actionId: actionId(5), title: "Second by ID"});
  pkg = await f.save(pkg, {actionId: actionId(6), title: "First by ID"});
  for (const {id} of pkg.items) {
    const path = `centralApprovalPackages/${pkg.id}/items/${id}`;
    delete f.db.data.get(path).creationSequence;
  }

  // A smaller clock value or document ID cannot put a new item before these records.
  f.setTime(f.now() - 2000);
  pkg = await f.save(pkg, {actionId: actionId(1), title: "New item"});
  f.setTime(f.now() + 3000);
  await f.save(pkg, {itemId: firstId, title: "Earliest, revised"});
  const reloaded = (await f.service.get(owner, pkg.id)).package;
  assert.deepEqual(reloaded.items.map((item) => item.title), ["Earliest, revised", "First by ID", "Second by ID", "New item"]);
});

test("draft content, assignments, and unrelated items remain private; removals immediately revoke access", async () => {
  const f = fixture();
  let pkg = await f.send(await f.save(await f.create()));
  const itemId = pkg.items[0].id;
  pkg = await f.save(pkg, {itemId, title: "Secret title", content: {text: "Secret draft"}, reviewers: [reviewer(alice), reviewer(bob)]});
  const view = (await f.service.get(alice, pkg.id)).package;
  assert.equal(view.items[0].currentVersion, 1);
  assert.equal(view.items[0].title, "Copy");
  assert.equal(view.items[0].versions.length, 1);
  assert.equal(JSON.stringify(view).includes("Secret"), false);
  await assert.rejects(f.service.get(bob, pkg.id), {status: 403});
  pkg = await f.save(pkg, {itemId, reviewers: [reviewer(bob)]});
  await assert.rejects(f.service.get(alice, pkg.id), {status: 403});
  assert.deepEqual(f.db.data.get(`centralApprovalPackages/${pkg.id}`).participantEmails, []);
  pkg = await f.send(pkg);
  assert.deepEqual(f.db.data.get(`centralApprovalPackages/${pkg.id}`).participantEmails, [bob.email]);
  assert.deepEqual((await f.service.get(bob, pkg.id)).package.items[0].versions.map((v) => v.version), [3]);
});

test("mixed-version review rejects atomically and approvals require every current assignee", async () => {
  const f = fixture();
  let pkg = await f.save(await f.create(), {reviewers: [reviewer(alice), reviewer(bob)]});
  pkg = await f.save(pkg, {title: "Other", reviewers: [reviewer(alice), reviewer(bob)]});
  pkg = await f.send(pkg);
  const [first, second] = pkg.items;
  pkg = await f.save(pkg, {itemId: second.id, title: "Other", reviewers: [reviewer(alice), reviewer(bob)], content: {text: "Updated"}});
  await assert.rejects(f.review(alice, pkg, [{itemId: first.id, version: 1, decision: "approved"}, {itemId: second.id, version: 1, decision: "approved"}]), {code: "stale_version"});
  assert.equal((await f.service.get(owner, pkg.id)).package.items[0].decisions.length, 0);
  assert.equal(f.events().filter((e) => e.kind === "review_submitted").length, 0);
  pkg = await f.send(pkg, [second.id]);
  const reviews = pkg.items.map((i) => ({itemId: i.id, version: i.currentVersion, decision: "approved"}));
  assert.equal((await f.review(alice, pkg, reviews)).package.status, "in_review");
  const done = (await f.review(bob, pkg, reviews)).package;
  assert.equal(done.status, "approved");
  assert.equal(done.purgeAfterMs, f.now() + RETENTION_MS);
  assert.equal(f.events().filter((e) => e.kind === "review_submitted").length, 1);
  assert.equal(f.events().filter((e) => e.kind === "completed").length, 1);
  assert.equal(f.events().find((e) => e.kind === "review_submitted").reviewOutcome, "approved");
  const reviewEvent = f.events().find((event) => event.kind === "review_submitted");
  assert.equal(reviewEvent.actorEmail, alice.email);
  for (const ref of reviewEvent.itemRefs) {
    const decision = f.db.data.get(`centralApprovalPackages/${pkg.id}/items/${ref.itemId}/decisions/${ref.decisionId}`);
    assert.equal(decision.email, alice.email);
    assert.equal(decision.version, ref.version);
    assert.equal(decision.sequence, ref.decisionSequence);
    assert.equal(decision.decision, "approved");
  }
  assert.ok(f.events().filter((e) => e.kind === "review_submitted").every((e) => e.recipientEmail === owner.email && e.itemRefs.length === 2));
});

test("send queues only selected versions, resumes once ready, and cannot accidentally dispatch a replacement", async () => {
  const f = fixture();
  f.assets.set("asset_video", {id: "asset_video", status: "processing", contentType: "video/mp4", duration: 60});
  let pkg = await f.save(await f.create(), {type: "video", content: {assetIds: ["asset_video"]}});
  const itemId = pkg.items[0].id;
  pkg = await f.save(pkg, {title: "Unsent copy"});
  pkg = await f.send(pkg, [itemId]);
  assert.equal(pkg.items[0].status, "processing");
  assert.equal(f.events().length, 0);
  await f.service.resumePending(pkg.id);
  assert.equal(f.events().length, 0);
  f.assets.get("asset_video").status = "failed";
  f.assets.get("asset_video").error = "Transcode failed";
  await f.service.resumePending(pkg.id);
  assert.equal((await f.service.get(owner, pkg.id)).package.items[0].processingError, "Transcode failed");
  f.assets.get("asset_video").status = "ready";
  await Promise.all([f.service.resumePending(pkg.id), f.service.resumePending(pkg.id)]);
  pkg = (await f.service.get(owner, pkg.id)).package;
  assert.equal(pkg.items[0].sentVersion, 1);
  assert.equal(pkg.items[1].sentVersion, null);
  assert.equal(f.events().length, 1);
  assert.deepEqual(f.events()[0].itemRefs, [{itemId, version: 1}]);
  pkg = await f.save(pkg, {itemId, type: "video", content: {assetIds: ["asset_video"]}});
  f.assets.get("asset_video").status = "processing";
  pkg = await f.send(pkg, [itemId]);
  pkg = await f.save(pkg, {itemId, type: "video", content: {assetIds: ["asset_video"]}});
  f.assets.get("asset_video").status = "ready";
  await f.service.resumePending(pkg.id);
  assert.equal((await f.service.get(owner, pkg.id)).package.items[0].sentVersion, 1);
});

test("comments are version-bound and replies notify counterpart, not unrelated reviewers", async () => {
  const f = fixture();
  let pkg = await f.send(await f.save(await f.create(), {reviewers: [reviewer(alice), reviewer(bob)]}));
  const itemId = pkg.items[0].id;
  pkg = (await f.execute(alice, "comment", {packageId: pkg.id, itemId, version: 1, text: "Clarify?", anchor: {kind: "text", start: 0, end: 5, quote: "Hello"}})).package;
  const commentId = pkg.items[0].comments[0].id;
  assert.equal(f.events().filter((e) => e.kind === "reply").length, 0);
  await f.execute(owner, "comment", {packageId: pkg.id, itemId, version: 1, text: "Yes", parentId: commentId});
  assert.deepEqual(f.events().filter((e) => e.kind === "reply").map((e) => e.recipientEmail), [alice.email]);
  await assert.rejects(f.execute(alice, "resolveComment", {packageId: pkg.id, itemId, commentId, resolved: true}), {status: 403});
  await assert.rejects(f.execute(alice, "comment", {packageId: pkg.id, itemId, version: 1, text: "Bad selection", anchor: {kind: "text", start: 0, end: 5, quote: "Wrong"}}), {code: "invalid_anchor"});
  await f.execute(owner, "resolveComment", {packageId: pkg.id, itemId, commentId, resolved: true});
  assert.equal((await f.service.get(alice, pkg.id)).package.items[0].comments.find((comment) => comment.id === commentId).resolved, true);
});

test("closure access expiry, purge locks, reopening, and original source retention", async () => {
  const f = fixture();
  const source = {formId: "1138857", submissionId: "123", submittedAtMs: f.now(), title: "Creative request", brief: "Immutable source"};
  const imported = await f.service.importSource(source);
  await f.service.importSource({...source, brief: "Changed upstream"});
  let pkg = (await f.execute(owner, "createPackage", {title: "Work", brief: "Working brief", sourceId: imported.id})).package;
  assert.equal(pkg.source.brief, "Immutable source");
  pkg = await f.send(await f.save(pkg));
  pkg = (await f.execute(owner, "cancelPackage", {packageId: pkg.id})).package;
  const path = `centralApprovalPackages/${pkg.id}`;
  assert.equal(f.db.data.get(path).mediaCleanupDueAtMs, pkg.purgeAfterMs);
  f.setTime(pkg.purgeAfterMs);
  await assert.rejects(f.service.get(alice, pkg.id), {status: 403});
  await f.db.doc(path).set({mediaPurgeLock: "asset_video"}, {merge: true});
  await assert.rejects(f.execute(owner, "reopenPackage", {packageId: pkg.id}), {code: "media_cleanup_running"});
  await f.db.doc(path).set({mediaPurgeLock: null}, {merge: true});
  pkg = (await f.execute(owner, "reopenPackage", {packageId: pkg.id})).package;
  assert.equal(pkg.purgeAfterMs, null);
  assert.equal(f.db.data.get(path).mediaCleanupDueAtMs, null);
  assert.equal(pkg.items[0].currentVersion, 2);
  assert.equal((await f.service.get(alice, pkg.id)).package.items[0].currentVersion, 1);
});

test("list never signs assets or reads historical content and notification preferences persist safely", async () => {
  const f = fixture();
  f.assets.set("image", {id: "image", status: "ready", contentType: "image/png"});
  const pkg = await f.send(await f.save(await f.create(), {type: "image", content: {assetIds: ["image"]}}));
  const prior = f.resolveCount;
  const list = await f.service.list(alice);
  assert.equal(f.resolveCount, prior);
  assert.equal(list.packages[0].id, pkg.id);
  assert.equal(list.packages[0].itemCount, 1);
  assert.equal(list.packages[0].approvedItemCount, 0);
  assert.equal(list.sources.length, 0);
  await f.execute(owner, "setPreferences", {email: false, pumble: true});
  assert.deepEqual(f.db.data.get(`centralApprovalPreferences/${hash(owner.uid)}`), {email: false, pumble: true});
  await assert.rejects(f.execute(alice, "setPreferences", {email: false, pumble: true}), {code: "invalid_preferences"});
  await assert.rejects(f.execute(owner, "setPreferences", {email: false, pumble: false}), {code: "invalid_preferences"});
});

test("version metadata distinguishes skipped drafts and item media type stays immutable", async () => {
  const f = fixture();
  let pkg = await f.save(await f.create());
  const itemId = pkg.items[0].id;
  pkg = await f.save(pkg, {itemId, content: {text: "Second draft"}});
  pkg = await f.send(pkg);
  assert.deepEqual(pkg.items[0].versions.map((v) => ({type: v.type, sentAtMs: v.sentAtMs})), [{type: "copy", sentAtMs: null}, {type: "copy", sentAtMs: f.now()}]);
  const reviewerView = (await f.service.get(alice, pkg.id)).package.items[0];
  assert.equal(reviewerView.versions.length, 1);
  assert.equal(reviewerView.versions[0].version, 2);
  assert.equal(reviewerView.versions[0].sentAtMs, f.now());
  f.assets.set("image", {id: "image", status: "ready", contentType: "image/png"});
  await assert.rejects(f.save(pkg, {itemId, type: "image", content: {assetIds: ["image"]}}), {status: 400, code: "immutable_item_type"});
  const unchanged = (await f.service.get(owner, pkg.id)).package.items[0];
  assert.equal(unchanged.type, "copy");
  assert.equal(unchanged.currentVersion, 2);
  await assert.rejects(f.execute(owner, "comment", {packageId: pkg.id, itemId, version: 1, text: "Unsent draft"}), {code: "forbidden_version"});
});

function studioEntry(key = "caption", fields = {}) {
  return {key, type: key === "caption" ? "copy" : "image", title: key, reviewers: [reviewer(alice)], content: key === "caption" ? {text: "Studio caption"} : {assetIds: ["asset_studio"]}, fingerprint: "a".repeat(64), ...fields};
}
function studioSave(f, pkg, entries, fields = {}) {
  f.assets.set("asset_studio", {id: "asset_studio", status: "ready", contentType: "image/png"});
  return f.execute(owner, "saveStudioItems", {packageId: pkg.id, projectId: "studio-project", entries, ...fields});
}

test("Studio batches preserve creation order, immutable feedback and per-item assignments without sending", async () => {
  const f = fixture({sortItemDocuments: true});
  let pkg = (await studioSave(f, await f.create(), [studioEntry("primary"), studioEntry("second", {reviewers: [reviewer(bob)]}), studioEntry()])).package;
  assert.deepEqual(pkg.items.map((i) => i.title), ["primary", "second", "caption"]);
  assert.equal(f.events().length, 0);
  pkg = await f.send(pkg);
  const [first, second, caption] = pkg.items;
  await f.execute(alice, "comment", {packageId: pkg.id, itemId: caption.id, version: 1, text: "Please revise", anchor: {kind: "general"}});
  await f.review(alice, pkg, [{itemId: caption.id, version: 1, decision: "changes_requested"}]);
  const before = (await f.service.get(owner, pkg.id)).package;
  const eventsBefore = f.events();
  pkg = (await studioSave(f, pkg, [studioEntry("primary", {itemId: first.id, expectedVersion: 1, title: "Should not rename", reviewers: [reviewer(bob)]}), studioEntry("second", {itemId: second.id, expectedVersion: 1}), studioEntry("caption", {itemId: caption.id, expectedVersion: 1, content: {text: "New caption"}})])).package;
  assert.deepEqual(pkg.items.map((i) => i.title), ["primary", "second", "caption"]);
  assert.deepEqual(pkg.items.map((i) => i.reviewers), before.items.map((i) => i.reviewers));
  assert.deepEqual(pkg.items[2].comments, before.items[2].comments);
  assert.deepEqual(pkg.items[2].decisions, before.items[2].decisions);
  assert.deepEqual(pkg.items[2].versions[0], before.items[2].versions[0]);
  assert.ok(pkg.items.every((i) => i.currentVersion === 2 && i.sentVersion === 1 && i.sendRequested === false));
  assert.deepEqual(f.events(), eventsBefore);
  assert.deepEqual(pkg.studioProjectIds, ["studio-project"]);
  pkg = await f.save(pkg, {title: "Added after batch"});
  assert.deepEqual(pkg.items.map((i) => i.title), ["primary", "second", "caption", "Added after batch"]);
  assert.deepEqual((await f.service.get(alice, pkg.id)).package.items.map((i) => i.currentVersion), [1, 1]);
});

test("Studio batches are atomic on a stale or invalid later entry and validate asset types", async () => {
  const f = fixture();
  const pkg = (await studioSave(f, await f.create(), [studioEntry("primary"), studioEntry()])).package;
  const before = structuredClone(f.db.data);
  const first = studioEntry("primary", {itemId: pkg.items[0].id, expectedVersion: 1});
  const second = studioEntry("caption", {itemId: pkg.items[1].id, expectedVersion: 2});
  await assert.rejects(studioSave(f, pkg, [first, second]), {status: 409, code: "stale_version"});
  assert.deepEqual(f.db.data, before);
  await assert.rejects(studioSave(f, pkg, [first, {...second, expectedVersion: 1, content: {text: ""}}]), {status: 400});
  assert.deepEqual(f.db.data, before);
  f.assets.set("wrong_type", {id: "wrong_type", status: "ready", contentType: "video/mp4"});
  await assert.rejects(studioSave(f, pkg, [{...first, content: {assetIds: ["wrong_type"]}}]), {code: "asset_type_mismatch"});
  assert.deepEqual(f.db.data, before);
});

test("concurrent Studio revisions have one winner and exact receipt retries precede stale checks", async () => {
  const f = fixture();
  const pkg = (await studioSave(f, await f.create(), [studioEntry()])).package;
  const entry = studioEntry("caption", {itemId: pkg.items[0].id, expectedVersion: 1});
  const commands = ["One", "Two"].map((value) => ({action: "saveStudioItems", actionId: randomUUID(), packageId: pkg.id, projectId: "studio-project", entries: [{...entry, content: {text: value}}]}));
  const results = await Promise.allSettled(commands.map((command) => f.service.execute(owner, command)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "stale_version");
  const command = commands[results.findIndex((r) => r.status === "fulfilled")];
  const retry = await f.service.execute(owner, command);
  assert.equal(retry.package.items[0].currentVersion, 2);
  assert.equal(retry.package.items[0].versions.length, 2);
  await assert.rejects(f.service.execute(owner, {...command, entries: [{...entry, fingerprint: "b".repeat(64)}]}), {code: "action_conflict"});
  assert.ok(f.db.retries > 0);
});

test("Studio source linkage rejects duplicate sources and rebinding but allows explicit legacy linking", async () => {
  const f = fixture();
  let pkg = await f.save(await f.create());
  const existing = pkg.items[0];
  pkg = (await studioSave(f, pkg, [studioEntry("caption", {itemId: existing.id, expectedVersion: 1})])).package;
  assert.equal(pkg.items[0].currentVersion, 2);
  await assert.rejects(studioSave(f, pkg, [studioEntry()]), {code: "studio_source_conflict"});
  await assert.rejects(studioSave(f, pkg, [studioEntry("caption", {itemId: existing.id, expectedVersion: 2})], {projectId: "another-project"}), {code: "studio_source_conflict"});
  pkg = (await studioSave(f, pkg, [studioEntry("primary")])).package;
  await assert.rejects(studioSave(f, pkg, [studioEntry("different-slide", {itemId: pkg.items[1].id, expectedVersion: 1})]), {code: "studio_source_conflict"});
  await assert.rejects(studioSave(f, pkg, [studioEntry("primary", {itemId: existing.id, expectedVersion: 2})]), {code: "immutable_item_type"});
});

test("Studio lookup is manager-only and provenance stays private in normal reviewer and guest views", async () => {
  const f = fixture();
  const pkg = await f.send((await studioSave(f, await f.create(), [studioEntry()])).package);
  let other = await f.create();
  other = (await studioSave(f, other, [studioEntry()])).package;
  const path = `centralApprovalPackages/${other.id}`;
  f.db.data.get(path).ownerUid = "another-owner";
  const linked = await f.service.list(owner, {studioProjectId: "studio-project"});
  assert.deepEqual(linked.packages.map((p) => p.id), [pkg.id]);
  assert.deepEqual(linked.packages[0].studioProjectIds, ["studio-project"]);
  assert.deepEqual((await f.service.list(owner, {studioProjectId: "unlinked-project"})).packages, []);
  for (const actor of [alice, {...alice, guest: false}, {...alice, guest: false, canCreate: true}, {...alice, guestPackageId: pkg.id}]) {
    const view = (await f.service.get(actor, pkg.id)).package;
    assert.ok(!Object.hasOwn(view, "studioProjectIds"));
    assert.ok(view.items.every((i) => !Object.hasOwn(i, "studioSource")));
    assert.ok((await f.service.list(actor)).packages.every((p) => !Object.hasOwn(p, "studioProjectIds")));
    if (actor.canCreate && !actor.guest) assert.deepEqual((await f.service.list(actor, {studioProjectId: "studio-project"})).packages, []);
    else await assert.rejects(f.service.list(actor, {studioProjectId: "studio-project"}), {status: 403});
  }
  await assert.rejects(f.service.list(owner, {studioProjectId: ["studio-project"]}), {status: 400});
});

test("manual approval edits invalidate Studio fingerprints while retaining source identity and history", async () => {
  const f = fixture();
  let pkg = (await studioSave(f, await f.create(), [studioEntry()])).package;
  const item = pkg.items[0];
  pkg = await f.save(pkg, {itemId: item.id, content: {text: "Manual change"}});
  assert.deepEqual(pkg.items[0].studioSource, {projectId: "studio-project", key: "caption"});
  assert.equal(pkg.items[0].versions[0].text, "Studio caption");
  assert.equal(pkg.items[0].versions[1].text, "Manual change");
  assert.deepEqual((await f.service.list(owner, {studioProjectId: "studio-project"})).packages.map((p) => p.id), [pkg.id]);
});

test("Studio batches reject malformed inputs and cannot change closed packages", async () => {
  const f = fixture();
  const pkg = await f.create();
  for (const entries of [null, {}, [], Array(10).fill(studioEntry()), [null], [[]], [studioEntry(), studioEntry()], [studioEntry("bad/key")], [studioEntry("caption", {fingerprint: "short"})], [studioEntry("caption", {reviewers: [null]})], [studioEntry("caption", {content: []})], [studioEntry("caption", {itemId: ""})], [studioEntry("caption", {expectedVersion: 0})]]) {
    await assert.rejects(studioSave(f, pkg, entries), {status: 400});
  }
  let linked = (await studioSave(f, pkg, [studioEntry()])).package;
  for (const expectedVersion of [undefined, null, "1", 0, 1.5]) {
    await assert.rejects(studioSave(f, linked, [studioEntry("caption", {itemId: linked.items[0].id, expectedVersion})]), {code: "invalid_version"});
  }
  linked = (await f.execute(owner, "cancelPackage", {packageId: linked.id})).package;
  await assert.rejects(studioSave(f, linked, [studioEntry("caption", {itemId: linked.items[0].id, expectedVersion: 1})]), {code: "package_closed"});
});

test("Studio deterministic IDs cannot replace another manager's item when action UUIDs coincide", async () => {
  const f = fixture();
  const actionId = randomUUID();
  const pkg = (await studioSave(f, await f.create(), [studioEntry()], {actionId})).package;
  const before = structuredClone(f.db.data);
  await assert.rejects(f.service.execute({...owner, uid: "admin", isAdmin: true}, {action: "saveStudioItems", actionId, packageId: pkg.id, projectId: "other-project", entries: [studioEntry()]}), {code: "action_conflict"});
  assert.deepEqual(f.db.data, before);
});

test("version-guarded sends reject the entire stale selection before dispatching any item", async () => {
  const f = fixture();
  let pkg = (await studioSave(f, await f.create(), [studioEntry("primary"), studioEntry()])).package;
  const itemIds = pkg.items.map((i) => i.id);
  const expectedVersions = Object.fromEntries(pkg.items.map((i) => [i.id, i.currentVersion]));
  pkg = await f.save(pkg, {itemId: itemIds[1], content: {text: "A newer manual revision"}});
  const before = structuredClone(f.db.data);
  const resolveCount = f.resolveCount;
  await assert.rejects(f.execute(owner, "sendItems", {packageId: pkg.id, itemIds, expectedVersions}), {status: 409, code: "stale_version"});
  assert.deepEqual(f.db.data, before);
  assert.equal(f.resolveCount, resolveCount, "no earlier image was dispatched before finding the stale caption");
  assert.equal(f.events().length, 0);
  const result = await f.execute(owner, "sendItems", {packageId: pkg.id, itemIds, expectedVersions: {...expectedVersions, [itemIds[1]]: 2}});
  assert.deepEqual(result.package.items.map((i) => i.sentVersion), [1, 2]);
  assert.equal(f.events().length, 1);
  assert.deepEqual(f.events()[0].itemRefs, [{itemId: itemIds[0], version: 1}, {itemId: itemIds[1], version: 2}]);
});

test("version-guarded send receipts retry after later revisions without sending them or duplicating events", async () => {
  const f = fixture();
  let pkg = (await studioSave(f, await f.create(), [studioEntry()])).package;
  const itemId = pkg.items[0].id;
  const command = {action: "sendItems", actionId: randomUUID(), packageId: pkg.id, itemIds: [itemId], expectedVersions: {[itemId]: 1}};
  await Promise.all([f.service.execute(owner, command), f.service.execute(owner, command)]);
  assert.equal(f.events().length, 1);
  pkg = await f.save(pkg, {itemId, content: {text: "A new unsent revision"}});
  const before = structuredClone(f.db.data);
  const retry = await f.service.execute(owner, command);
  assert.equal(retry.package.items[0].currentVersion, 2);
  assert.equal(retry.package.items[0].sentVersion, 1);
  assert.deepEqual(f.db.data, before);
  await assert.rejects(f.service.execute(owner, {...command, expectedVersions: {[itemId]: 2}}), {code: "action_conflict"});
  // Ordinary Approvals still sends the latest version when no guard is provided.
  pkg = await f.send(pkg);
  assert.equal(pkg.items[0].sentVersion, 2);
  assert.equal(f.events().length, 2);
});

test("send expectedVersions must be an exact positive integer map for the selection", async () => {
  const f = fixture();
  const pkg = await f.save(await f.create());
  const itemId = pkg.items[0].id;
  const before = structuredClone(f.db.data);
  const invalid = [null, [], "1", 1, {}, {[itemId]: 1, extra: 1}, {other: 1}, ...[0, -1, 1.5, "1", null, Number.MAX_SAFE_INTEGER + 1].map((value) => ({[itemId]: value}))];
  for (const expectedVersions of invalid) {
    await assert.rejects(f.execute(owner, "sendItems", {packageId: pkg.id, itemIds: [itemId], expectedVersions}), {status: 400, code: "invalid_versions"});
    assert.deepEqual(f.db.data, before);
  }
});

test("Studio lookup returns only source-scoped status summaries without content or reviewer identities", async () => {
  const f = fixture();
  let pkg = (await studioSave(f, await f.create(), [studioEntry("primary", {artworkFingerprint: "B".repeat(64)}), studioEntry()])).package;
  const [image, caption] = pkg.items;
  pkg = (await studioSave(f, pkg, [studioEntry()], {projectId: "other-project"})).package;
  pkg = await f.save(pkg, {title: "Unlinked item"});
  pkg = await f.send(pkg, [image.id, caption.id]);
  await f.review(alice, pkg, [{itemId: image.id, version: 1, decision: "approved"}, {itemId: caption.id, version: 1, decision: "changes_requested"}]);
  const resolveCount = f.resolveCount;
  const [summary] = (await f.service.list(owner, {studioProjectId: "studio-project"})).packages;
  assert.equal(f.resolveCount, resolveCount, "status lookup does not resolve media");
  assert.equal(summary.revision, f.db.data.get(`centralApprovalPackages/${pkg.id}`).revision);
  assert.equal(summary.studioItems.length, 2);
  const byId = new Map(summary.studioItems.map((item) => [item.id, item]));
  assert.deepEqual(byId.get(image.id), {id: image.id, title: image.title, type: "image", status: "approved", currentVersion: 1, sentVersion: 1, sendRequested: false, studioSource: {projectId: "studio-project", key: "primary", fingerprint: "a".repeat(64), artworkFingerprint: "b".repeat(64)}});
  assert.deepEqual(byId.get(caption.id), {id: caption.id, title: caption.title, type: "copy", status: "changes_requested", currentVersion: 1, sentVersion: 1, sendRequested: false, studioSource: {projectId: "studio-project", key: "caption", fingerprint: "a".repeat(64)}});
  const other = (await f.service.list(owner, {studioProjectId: "other-project"})).packages[0];
  assert.equal(other.studioItems.length, 1);
  assert.equal(other.studioItems[0].studioSource.projectId, "other-project");
  for (const actor of [owner, alice, {...alice, guest: false}, {...alice, guest: false, canCreate: true}]) {
    assert.ok((await f.service.list(actor)).packages.every((entry) => !Object.hasOwn(entry, "studioItems")));
  }
  assert.deepEqual((await f.service.list({...alice, guest: false, canCreate: true}, {studioProjectId: "studio-project"})).packages, []);
  await assert.rejects(f.service.list(alice, {studioProjectId: "studio-project"}), {status: 403});
});

test("Studio artwork fingerprints validate atomically for image entries and old clients omit them", async () => {
  const f = fixture();
  let pkg = (await studioSave(f, await f.create(), [studioEntry("primary", {artworkFingerprint: "b".repeat(64)})])).package;
  const before = structuredClone(f.db.data);
  for (const artworkFingerprint of [null, "", "b".repeat(63), "z".repeat(64), 123, [], {}]) {
    await assert.rejects(studioSave(f, pkg, [studioEntry("second"), studioEntry("third", {artworkFingerprint})]), {status: 400, code: "invalid_studio_source"});
    assert.deepEqual(f.db.data, before);
  }
  await assert.rejects(studioSave(f, pkg, [studioEntry("caption", {artworkFingerprint: "b".repeat(64)})]), {status: 400, code: "invalid_studio_source"});
  assert.deepEqual(f.db.data, before);
  pkg = (await studioSave(f, pkg, [studioEntry("primary", {itemId: pkg.items[0].id, expectedVersion: 1})])).package;
  assert.equal(pkg.items[0].currentVersion, 2);
  assert.ok(!Object.hasOwn(pkg.items[0].studioSource, "artworkFingerprint"));
  assert.ok(!Object.hasOwn((await f.service.list(owner, {studioProjectId: "studio-project"})).packages[0].studioItems[0].studioSource, "artworkFingerprint"));
});

test("manual image edits clear both Studio fingerprints from detail and status lookup", async () => {
  const f = fixture();
  let pkg = (await studioSave(f, await f.create(), [studioEntry("primary", {artworkFingerprint: "b".repeat(64)})])).package;
  pkg = await f.save(pkg, {itemId: pkg.items[0].id, type: "image", content: {assetIds: ["asset_studio"]}});
  const identity = {projectId: "studio-project", key: "primary"};
  assert.deepEqual(pkg.items[0].studioSource, identity);
  const summary = (await f.service.list(owner, {studioProjectId: "studio-project"})).packages[0].studioItems[0];
  assert.deepEqual(summary.studioSource, identity);
  assert.equal(summary.currentVersion, 2);
  assert.equal(summary.status, "draft");
});

test("artwork metadata refresh preserves review and pending-send state in atomic mixed batches and retries", async () => {
  const f = fixture();
  f.assets.set("asset_pending", {id: "asset_pending", status: "processing", contentType: "image/png"});
  let pkg = (await studioSave(f, await f.create(), [studioEntry("primary", {artworkFingerprint: "b".repeat(64)}), studioEntry("pending", {content: {assetIds: ["asset_pending"]}}), studioEntry()])).package;
  pkg = await f.send(pkg);
  const [image, pending, caption] = pkg.items;
  await f.review(alice, pkg, [{itemId: image.id, version: 1, decision: "approved"}, {itemId: caption.id, version: 1, decision: "changes_requested"}]);
  await f.execute(alice, "comment", {packageId: pkg.id, itemId: image.id, version: 1, text: "Looks good", anchor: {kind: "general"}});
  const before = (await f.service.get(owner, pkg.id)).package;
  const events = f.events();
  const command = {action: "saveStudioItems", actionId: randomUUID(), packageId: pkg.id, projectId: "studio-project", entries: [
    studioEntry("primary", {itemId: image.id, expectedVersion: 1, refreshArtwork: true, artworkFingerprint: "C".repeat(64), title: "Ignored title", reviewers: [reviewer(bob)], content: {assetIds: ["must_not_replace_media"]}}),
    studioEntry("pending", {itemId: pending.id, expectedVersion: 1, refreshArtwork: true, artworkFingerprint: "d".repeat(64)}),
    studioEntry("caption", {itemId: caption.id, expectedVersion: 1, content: {text: "Revised caption"}}),
  ]};
  pkg = (await f.service.execute(owner, command)).package;
  assert.deepEqual(pkg.items[0], {...before.items[0], studioSource: {...before.items[0].studioSource, artworkFingerprint: "c".repeat(64)}});
  assert.deepEqual(pkg.items[1], {...before.items[1], studioSource: {...before.items[1].studioSource, artworkFingerprint: "d".repeat(64)}});
  assert.equal(pkg.items[0].status, "approved");
  assert.equal(pkg.items[1].sendRequested, true);
  assert.equal(pkg.items[1].status, "processing");
  assert.equal(pkg.items[2].currentVersion, 2);
  assert.equal(pkg.items[2].sentVersion, 1);
  assert.deepEqual(f.events(), events);
  const persisted = structuredClone(f.db.data);
  await f.service.execute(owner, command);
  assert.deepEqual(f.db.data, persisted);
});

test("artwork metadata refresh guards version, rendered hash, source and input shape without partial writes", async () => {
  const f = fixture();
  let pkg = (await studioSave(f, await f.create(), [studioEntry("primary"), studioEntry("second"), studioEntry()])).package;
  const [image, second, caption] = pkg.items;
  const entry = studioEntry("primary", {itemId: image.id, expectedVersion: 1, refreshArtwork: true, artworkFingerprint: "b".repeat(64)});
  const before = structuredClone(f.db.data);
  await assert.rejects(studioSave(f, pkg, [{...entry, expectedVersion: 2}]), {status: 409, code: "stale_version"});
  await assert.rejects(studioSave(f, pkg, [{...entry, fingerprint: "c".repeat(64)}]), {status: 409, code: "stale_version"});
  for (const invalid of [
    {...entry, expectedVersion: 2}, {...entry, fingerprint: "c".repeat(64)}, {...entry, key: "other-slide"},
    ...[false, null, "true", 1, {}].map((refreshArtwork) => ({...entry, refreshArtwork})),
    {...entry, artworkFingerprint: undefined}, {...entry, itemId: undefined, expectedVersion: undefined},
    studioEntry("caption", {itemId: caption.id, expectedVersion: 1, refreshArtwork: true}),
  ]) {
    await assert.rejects(studioSave(f, pkg, [studioEntry("second", {itemId: second.id, expectedVersion: 1, refreshArtwork: true, artworkFingerprint: "d".repeat(64)}), invalid]), (error) => [400, 409].includes(error.status));
    assert.deepEqual(f.db.data, before);
  }
  await assert.rejects(studioSave(f, pkg, [entry], {projectId: "other-project"}), {code: "studio_source_conflict"});
  assert.deepEqual(f.db.data, before);
  pkg = await f.save(pkg, {itemId: image.id, type: "image", content: {assetIds: ["asset_studio"]}});
  await assert.rejects(studioSave(f, pkg, [{...entry, expectedVersion: 2}]), {status: 409, code: "stale_version"});
  await f.execute(owner, "cancelPackage", {packageId: pkg.id});
  await assert.rejects(studioSave(f, pkg, [{...entry, expectedVersion: 2}]), {code: "package_closed"});
});

test("private upload reservations survive workflow changes but never appear in detail or list projections", async () => {
  const f = fixture();
  let pkg = await f.save(await f.create());
  const ref = f.db.collection("centralApprovalPackages").doc(pkg.id);
  const uploadReservations = {"pending-asset": {packageId: pkg.id, uploaderUid: owner.uid,
    storagePath: "private-source", status: "uploading", size: 100, maxBytes: 200, contentType: "image/png", uploadExpiresAtMs: f.now() + 100000}};
  await ref.update({uploadReservations});
  pkg = await f.send(pkg);
  assert.equal(Object.hasOwn(pkg, "uploadReservations"), false);
  await f.execute(owner, "updatePackage", {packageId: pkg.id, title: "Updated title"});
  for (const actor of [owner, alice, {...owner, uid: "admin", email: "admin@example.com", isAdmin: true}]) {
    assert.equal(Object.hasOwn((await f.service.get(actor, pkg.id)).package, "uploadReservations"), false);
    const listed = (await f.service.list(actor)).packages.find((row) => row.id === pkg.id);
    assert.ok(listed);
    assert.equal(Object.hasOwn(listed, "uploadReservations"), false);
  }
  assert.deepEqual((await ref.get()).data().uploadReservations, uploadReservations);
});
