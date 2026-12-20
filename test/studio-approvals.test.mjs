import {CP27_ID} from "../src/studio/cp27-model.js";
import {createStudioProject} from "../src/studio/templates.js";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {studioApprovalSources, createStudioApprovalHandoff, parseApprovalReviewers, studioApprovalsAccess, studioApprovalMappings} from "../src/studio/approvals.js";
import {createApprovalsService} from "../functions/approvals/service.js";
import {memoryStore} from "../functions/approvals/testing/memory-store.js";
import {packagesForArtwork, studioArtworkFingerprints, studioApprovalStatus} from "../src/studio/approval-status-model.js";

const pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6n0AAAAAASUVORK5CYII=", "base64");
const owner = {uid: "owner", email: "owner@example.com", name: "Owner", canCreate: true, guest: false};
const reviewers = [{email: "reviewer@example.com", name: ""}];
const project = {id: "studio-project-test", templateId: "social-statement", name: "Christmas artwork", content: {image: "blob:local-artwork", internalNotes: "not part of the brief"}};
const carouselProject = () => ({...project, postMode: "carousel", carouselSlides: [{id: "slide-2", templateId: "social-statement", content: project.content}]});
const image = (filename = "artwork.png") => ({blob: new Blob([pngBytes], {type: "image/png"}), filename, width: 1, height: 1});

function fixture({images = [image()], actor = owner, afterExecute = () => {}, uploadStage = () => {}} = {}) {
  const firestore = memoryStore();
  const assets = new Map();
  const calls = [];
  const uploads = [];
  const transfers = [];
  const renders = [];
  const service = createApprovalsService({firestore, resolveAssets: async (_actor, packageId, ids) => {
    const resolved = ids.map(id => assets.get(id));
    assert.ok(resolved.every(asset => asset?.packageId === packageId && asset.status === "ready"));
    return resolved;
  }});
  const client = {
    get: id => service.get(actor, id),
    async execute(action, fields, actionId) {
      calls.push({action, fields: structuredClone(fields), actionId});
      const result = await service.execute(actor, {...fields, action, actionId});
      await afterExecute(action, fields, actionId, result);
      return result;
    },
    async upload(packageId, entry, type, progress) {
      uploads.push({packageId, entry, type});
      assert.equal(type, "image");
      assert.equal(entry.file.type, "image/png");
      entry.reservation ??= {assetId: `asset_${entry.createId}`, storagePath: `approval-assets/${packageId}/${entry.key}/source.png`};
      await uploadStage("reserved", entry);
      if (!entry.uploaded) {
        transfers.push(entry.key);
        progress(0.5);
        entry.uploaded = true;
      }
      progress(1);
      await uploadStage("uploaded", entry);
      assets.set(entry.reservation.assetId, {id: entry.reservation.assetId, packageId,
        status: "ready", contentType: "image/png", width: 1, height: 1});
      return entry.reservation.assetId;
    },
  };
  const create = (options = {}) => createStudioApprovalHandoff({
    client, project: images.length > 1 ? carouselProject() : project, reviewers, renderPngs: async snapshot => { renders.push(snapshot); return images; },
    newActionId: randomUUID, ...options,
  });
  const packages = () => [...firestore.data].filter(([path]) => /^centralApprovalPackages\/[^/]+$/.test(path));
  const events = () => [...firestore.data].filter(([path]) => path.startsWith("centralApprovalEvents/"));
  return {firestore, service, client, calls, uploads, transfers, renders, create, packages, events};
}

test("Studio only opens or creates approvals with active explicit Approvals access", () => {
  for (const permission of ["view", "propose", "edit", "approve", "admin"]) {
    assert.deepEqual(studioApprovalsAccess({active: true, pageAccess: {approvals: permission}}), {
      canOpen: true, canCreate: ["edit", "approve", "admin"].includes(permission),
    });
    assert.deepEqual(studioApprovalsAccess({active: false, pageAccess: {approvals: permission}}), {canOpen: false, canCreate: false});
  }
  for (const user of [null, {}, {active: "true", pageAccess: {approvals: "admin"}},
    {active: true, pageAccess: {settings: "admin", studio: "admin"}},
    {active: true, pageAccess: {approvals: "none"}}, {active: true, pageAccess: {approvals: "ADMIN"}}]) {
    assert.deepEqual(studioApprovalsAccess(user), {canOpen: false, canCreate: false});
  }
});

test("reviewer parsing handles pasted lists and rejects duplicate or malformed mailboxes", () => {
  assert.deepEqual(parseApprovalReviewers(" FIRST@Example.com,second+review@example.org; third@example.net\r\n fourth@example.com\n"),
    ["first@example.com", "second+review@example.org", "third@example.net", "fourth@example.com"].map(email => ({email, name: ""})));
  assert.equal(parseApprovalReviewers(Array.from({length: 40}, (_, i) => `person${i}@example.com`).join(",")).length, 40);
  for (const value of [null, "", " ; \n", "one@example.com; ONE@example.com", "Name <one@example.com>",
    '"one"@example.com', "one..two@example.com", "one@-example.com", "one@example..com", "one@example.com\nBcc: two@example.com",
    `${"a".repeat(65)}@example.com`, `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(63)}.example.com`,
    Array.from({length: 41}, (_, i) => `person${i}@example.com`).join(",")]) {
    assert.throws(() => parseApprovalReviewers(value));
  }
});

test("real Approvals service creates separate draft slides and explicit caption without events or project leakage", async () => {
  const f = fixture({images: [image("slide-1.png"), image("slide-2.png")]});
  const source = structuredClone(carouselProject());
  const selected = structuredClone(reviewers);
  const handoff = f.create({project: source, reviewers: selected, brief: "Please check the Sunday date.", caption: "Join us this Sunday."});
  source.name = "Changed later";
  source.content.internalNotes = "Changed later";
  selected[0].email = "other@example.com";
  assert.equal(handoff.packageId, null);
  const progress = [];
  const result = await handoff.run(message => progress.push(message));
  assert.equal(handoff.packageId, result.packageId);
  assert.equal(result.url, `/approvals?packageId=${encodeURIComponent(result.packageId)}`);
  const pkg = (await f.service.get(owner, result.packageId)).package;
  assert.equal(pkg.title, project.name);
  assert.equal(pkg.brief, "Please check the Sunday date.");
  assert.equal(pkg.status, "draft");
  assert.deepEqual(pkg.items.map(item => [item.title, item.type]), [
    [`${project.name} — Slide 1`, "image"], [`${project.name} — Slide 2`, "image"], [`${project.name} — Caption`, "copy"],
  ]);
  assert.ok(pkg.items.every(item => item.currentVersion === 1 && item.sentVersion === null && item.status === "draft"));
  assert.ok(pkg.items.every(item => JSON.stringify(item.reviewers) === JSON.stringify(reviewers)));
  assert.equal(pkg.items[2].versions[0].text, "Join us this Sunday.");
  assert.equal(JSON.stringify([...f.firestore.data]).includes("blob:local-artwork"), false);
  assert.equal(JSON.stringify([...f.firestore.data]).includes("not part of the brief"), false);
  assert.deepEqual(f.renders, [carouselProject()]);
  assert.equal(f.events().length, 0);
  assert.ok(f.calls.every(call => ["createPackage", "saveStudioItems"].includes(call.action)));
  assert.ok(progress.every(message => typeof message === "string" && !message.includes("blob:")));
  const guest = {uid: "reviewer", email: reviewers[0].email, guest: true, canCreate: false};
  await assert.rejects(f.service.get(guest, result.packageId), {status: 403});
  // Only a separate explicit manager send creates invitations and reviewer access.
  await f.service.execute(owner, {action: "sendItems", actionId: randomUUID(), packageId: pkg.id, itemIds: pkg.items.map(item => item.id)});
  assert.equal(f.events().length, 1);
  assert.equal((await f.service.get(guest, result.packageId)).package.items.length, 3);
});

test("concurrent clicks share one run and completed runs reuse the same draft", async () => {
  const f = fixture();
  let finishRender;
  let renders = 0;
  const handoff = f.create({caption: "  ", renderPngs: async () => {
    renders++;
    return new Promise(resolve => { finishRender = resolve; });
  }});
  const first = handoff.run();
  const second = handoff.run();
  assert.equal(first, second);
  await Promise.resolve();
  finishRender([image()]);
  const result = await first;
  assert.equal(await second, result);
  assert.equal(await handoff.run(), result);
  assert.equal(renders, 1);
  assert.equal(f.packages().length, 1);
  assert.equal(f.transfers.length, 1);
  assert.equal(f.calls.filter(call => call.action === "saveStudioItems").length, 1);
  assert.equal((await f.service.get(owner, result.packageId)).package.items[0].title, project.name);
  assert.equal(f.events().length, 0);
});

test("ambiguous create and save responses retry the original receipts without duplicate packages or versions", async () => {
  let loseCreate = true;
  let loseSave = true;
  const f = fixture({afterExecute(action) {
    if (action === "createPackage" && loseCreate) { loseCreate = false; throw new TypeError("Connection lost after create"); }
    if (action === "saveStudioItems" && loseSave) { loseSave = false; throw new TypeError("Connection lost after save"); }
  }});
  const handoff = f.create();
  await assert.rejects(handoff.run(), /after create/);
  assert.equal(handoff.packageId, null);
  assert.equal(f.packages().length, 1);
  await assert.rejects(handoff.run(), /after save/);
  assert.equal(handoff.packageId, f.packages()[0][1].id);
  const result = await handoff.run();
  assert.equal(f.packages().length, 1);
  const pkg = (await f.service.get(owner, result.packageId)).package;
  assert.equal(pkg.items.length, 1);
  assert.equal(pkg.items[0].versions.length, 1);
  assert.equal(f.transfers.length, 1);
  assert.equal(f.renders.length, 1);
  for (const action of ["createPackage", "saveStudioItems"]) {
    const attempts = f.calls.filter(call => call.action === action);
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts[0], attempts[1]);
  }
  assert.equal(f.events().length, 0);
});

test("mid-upload retry preserves earlier slides, upload receipts and the original rendered bytes", async () => {
  let interrupt = true;
  const rendered = [image("first.png"), image("second.png")];
  const f = fixture({images: rendered, uploadStage(stage, entry) {
    if (stage === "uploaded" && entry.file.name === "second.png" && interrupt) {
      interrupt = false;
      throw new TypeError("Connection lost before completion");
    }
  }});
  const handoff = f.create();
  await assert.rejects(handoff.run(), /before completion/);
  assert.ok(handoff.packageId);
  assert.equal((await f.service.get(owner, handoff.packageId)).package.items.length, 0);
  const interrupted = f.uploads[1].entry;
  const receiptIds = [interrupted.createId, interrupted.completeId, interrupted.saveId];
  rendered[1].blob = new Blob(["new artwork"], {type: "image/png"});
  const result = await handoff.run();
  assert.equal(f.renders.length, 1);
  assert.equal(f.uploads.length, 3);
  assert.equal(f.uploads[2].entry, interrupted);
  assert.deepEqual([interrupted.createId, interrupted.completeId, interrupted.saveId], receiptIds);
  assert.deepEqual(Buffer.from(await interrupted.file.arrayBuffer()), pngBytes);
  assert.equal(f.transfers.length, 2);
  assert.equal(f.calls.filter(call => call.action === "saveStudioItems").length, 1);
  assert.equal((await f.service.get(owner, result.packageId)).package.items.length, 2);
  assert.equal(f.events().length, 0);
});

test("all PNGs and form fields validate before any mutation", async () => {
  const f = fixture();
  for (const bad of [
    [], Array(1), Array.from({length: 9}, () => image()),
    [image(), {...image(), blob: new Blob([pngBytes], {type: "image/jpeg"})}],
    [image(), {...image(), blob: new Blob([new Uint8Array(25 * 1024 * 1024 + 1)], {type: "image/png"})}],
    [image(), {...image(), blob: new Blob(["not a PNG"], {type: "image/png"})}],
    [image(), {...image(), filename: ""}], [image(), {...image(), width: 0}],
  ]) {
    await assert.rejects(f.create({renderPngs: async () => bad}).run());
  }
  for (const bad of [{title: ""}, {title: "x".repeat(241)}, {brief: "x".repeat(50001)},
    {caption: "x".repeat(100001)}, {reviewers: []}, {reviewers: Array(1)}, {reviewers: [...reviewers, ...reviewers]}]) {
    assert.throws(() => f.create(bad));
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.uploads.length, 0);
});

test("render failures retry from the captured project and long carousel titles retain slide labels", async () => {
  const f = fixture();
  let attempts = 0;
  const handoff = f.create({project: carouselProject(), title: "A".repeat(240), renderPngs: async snapshot => {
    assert.equal(snapshot.name, project.name);
    if (++attempts === 1) { snapshot.name = "mutated by renderer"; throw new Error("Fonts unavailable"); }
    return [image("one.png"), image("two.png")];
  }});
  await assert.rejects(handoff.run(), /Fonts unavailable/);
  assert.equal(f.calls.length, 0);
  const result = await handoff.run();
  const pkg = (await f.service.get(owner, result.packageId)).package;
  assert.ok(pkg.items.every(item => item.title.length === 240));
  assert.ok(pkg.items[0].title.endsWith(" — Slide 1"));
  assert.ok(pkg.items[1].title.endsWith(" — Slide 2"));
});

test("server permission remains authoritative if access is revoked before creating a draft", async () => {
  const f = fixture({actor: {...owner, canCreate: false}});
  const handoff = f.create();
  await assert.rejects(handoff.run(), {status: 403});
  assert.equal(handoff.packageId, null);
  assert.equal(f.packages().length, 0);
  assert.equal(f.uploads.length, 0);
  assert.equal(f.events().length, 0);
});

const revisedPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const revisedImage = () => ({...image(), blob: new Blob([revisedPng], {type: "image/png"})});
const guest = {uid: "reviewer", email: reviewers[0].email, guest: true, canCreate: false};

test("revised carousel keeps the package, reviewers, feedback, and unchanged approvals; sends only on explicit review", async () => {
  const f = fixture({images: [image("first.png"), image("second.png")]});
  const first = await f.create({caption: "Join us Sunday."}).run();
  let pkg = (await f.service.get(owner, first.packageId)).package;
  const [slide1, slide2, copy] = pkg.items;
  await f.service.execute(owner, {action: "sendItems", actionId: randomUUID(), packageId: pkg.id, itemIds: pkg.items.map(item => item.id)});
  await f.service.execute(guest, {action: "comment", actionId: randomUUID(), packageId: pkg.id, itemId: slide2.id,
    version: 1, text: "Update this graphic.", anchor: {kind: "general"}});
  await f.service.execute(guest, {action: "submitReview", actionId: randomUUID(), packageId: pkg.id,
    reviews: pkg.items.map(item => ({itemId: item.id, version: 1, decision: item.id === slide2.id ? "changes_requested" : "approved", summary: ""}))});
  pkg = (await f.service.get(owner, pkg.id)).package;
  const beforeEvents = f.events().length;
  const beforeUploads = f.uploads.length;
  // Reordering the editable carousel must not change which approval gets revised.
  const moved = {...carouselProject(), primarySlideId: "slide-2", carouselSlides: [{id: "primary", templateId: "social-statement", content: project.content}]};
  const revision = f.create({project: moved, caption: "Join us Sunday.", targetPackage: pkg,
    mappings: studioApprovalMappings(moved, pkg, "Join us Sunday."),
    reviewers: [{email: "different@example.com", name: "Different"}], renderPngs: async () => [revisedImage(), image()]});
  const result = await revision.run();
  assert.equal(result.packageId, first.packageId);
  assert.equal(result.revisedCount, 1);
  assert.equal(result.unchangedCount, 2);
  assert.equal(f.packages().length, 1);
  assert.equal(f.uploads.length - beforeUploads, 1);
  assert.equal(f.events().length, beforeEvents);
  const latest = (await f.service.get(owner, pkg.id)).package;
  assert.deepEqual(latest.items.map(item => item.currentVersion), [1, 2, 1]);
  assert.equal(latest.items.find(item => item.id === slide1.id).status, "approved");
  assert.equal(latest.items.find(item => item.id === copy.id).status, "approved");
  const changed = latest.items.find(item => item.id === slide2.id);
  assert.deepEqual(changed.reviewers, reviewers);
  assert.equal(changed.comments[0].text, "Update this graphic.");
  assert.equal(changed.comments[0].version, 1);
  assert.equal(changed.decisions[0].decision, "changes_requested");
  assert.notDeepEqual(changed.versions[0].assetIds, changed.versions[1].assetIds);
  assert.equal((await f.service.get(guest, pkg.id)).package.items.find(item => item.id === slide2.id).currentVersion, 1);
  const sent = await revision.send();
  assert.equal(sent.sentCount, 1);
  assert.equal(f.events().length, beforeEvents + 1);
  const newest = f.events().at(-1)[1];
  assert.equal(newest.recipientEmail, reviewers[0].email);
  assert.deepEqual(newest.itemRefs.map(ref => ref.itemId), [slide2.id]);
  assert.equal((await f.service.get(guest, pkg.id)).package.items.find(item => item.id === slide2.id).currentVersion, 2);
});

test("identical artwork creates no upload, new version, package or notification", async () => {
  const f = fixture();
  const first = await f.create({caption: "Caption"}).run();
  const pkg = (await f.service.get(owner, first.packageId)).package;
  const before = {calls: f.calls.length, uploads: f.uploads.length};
  const result = await f.create({targetPackage: pkg, caption: "Caption", mappings: studioApprovalMappings(project, pkg, "Caption"), reviewers: []}).run();
  assert.equal(result.changedCount, 0);
  assert.equal(result.unchangedCount, 2);
  assert.equal(f.calls.length, before.calls);
  assert.equal(f.uploads.length, before.uploads);
  assert.equal(f.packages().length, 1);
  assert.equal(f.events().length, 0);
});

test("explicit legacy item mapping attaches the project and creates a revision; stale dialogs fail before uploads", async () => {
  const f = fixture();
  const first = await f.create().run();
  let pkg = (await f.service.get(owner, first.packageId)).package;
  const itemId = pkg.items[0].id;
  delete f.firestore.data.get(`centralApprovalPackages/${pkg.id}/items/${itemId}`).studioSource;
  pkg = (await f.service.get(owner, pkg.id)).package;
  const result = await f.create({targetPackage: pkg, mappings: {primary: itemId}, renderPngs: async () => [revisedImage()], reviewers: []}).run();
  assert.equal(result.revisedCount, 1);
  const updated = (await f.service.get(owner, pkg.id)).package;
  assert.equal(updated.items[0].currentVersion, 2);
  assert.equal(updated.items[0].studioSource.projectId, project.id);
  const uploaded = f.uploads.length;
  await assert.rejects(f.create({targetPackage: pkg, mappings: {primary: itemId}}).run(), /approval changed/);
  assert.equal(f.uploads.length, uploaded);
});

test("new slides join an existing package while omitted items retain their history", async () => {
  const f = fixture();
  const first = await f.create({caption: "Keep this copy."}).run();
  const pkg = (await f.service.get(owner, first.packageId)).package;
  const result = await f.create({project: carouselProject(), targetPackage: pkg, mappings: {primary: pkg.items[0].id, "slide-2": ""}, renderPngs: async () => [image(), revisedImage()]}).run();
  assert.equal(result.changedCount, 1);
  const updated = (await f.service.get(owner, pkg.id)).package;
  assert.equal(updated.items.length, 3);
  assert.equal(updated.items[1].versions[0].text, "Keep this copy.");
  assert.equal(updated.items[0].currentVersion, 1);
  assert.equal(updated.items[2].studioSource.key, "slide-2");
});

test("an already linked source cannot be remapped into a duplicate new item before any upload", async () => {
  const f = fixture();
  const first = await f.create().run();
  const pkg = (await f.service.get(owner, first.packageId)).package;
  const beforeUploads = f.uploads.length;
  const beforeRenders = f.renders.length;
  await assert.rejects(f.create({targetPackage: pkg, mappings: {primary: ""}}).run(), /already has a linked review item/);
  assert.equal(f.uploads.length, beforeUploads);
  assert.equal(f.renders.length, beforeRenders);
});

test("Studio sends a new carousel and caption directly with one invitation and single-flight retries", async () => {
  const f = fixture({images: [image(), image()]});
  const handoff = f.create({caption: "Sunday at CrossPointe"});
  const first = handoff.send();
  assert.equal(handoff.send(), first);
  const result = await first;
  assert.equal(result.sent, true);
  assert.equal(result.sentCount, 3);
  assert.equal(result.queuedCount, 0);
  assert.equal(await handoff.send(), result);
  assert.equal(f.packages().length, 1);
  assert.equal(f.events().length, 1);
  assert.deepEqual(f.calls.map(call => call.action), ["createPackage", "saveStudioItems", "sendItems"]);
  const pkg = (await f.service.get(guest, result.packageId)).package;
  assert.equal(pkg.items.length, 3);
  assert.ok(pkg.items.every(item => item.sentVersion === 1 && item.currentVersion === 1));
  assert.deepEqual(f.calls.at(-1).fields.expectedVersions, Object.fromEntries(pkg.items.map(item => [item.id, 1])));
});

test("a saved draft can be sent without rendering or uploading again", async () => {
  const f = fixture();
  const handoff = f.create();
  const draft = await handoff.run();
  assert.equal(draft.sendableCount, 1);
  assert.equal(f.events().length, 0);
  const result = await handoff.send();
  assert.equal(result.packageId, draft.packageId);
  assert.equal(result.sentCount, 1);
  assert.equal(f.renders.length, 1);
  assert.equal(f.transfers.length, 1);
});

test("unchanged Studio drafts can be sent after reopening without sending omitted or unrelated items", async () => {
  const f = fixture();
  const first = await f.create({caption: "Leave this caption as a draft."}).run();
  let pkg = (await f.service.execute(owner, {action: "saveItem", actionId: randomUUID(), packageId: first.packageId,
    type: "copy", title: "Unrelated request", content: {text: "Do not send this."}, reviewers: [{email: "other@example.com", name: ""}]})).package;
  const before = {uploads: f.uploads.length, mutations: f.calls.length};
  const result = await f.create({targetPackage: pkg, mappings: studioApprovalMappings(project, pkg), reviewers: []}).send();
  assert.equal(result.changedCount, 0);
  assert.equal(result.sentCount, 1);
  assert.equal(f.uploads.length, before.uploads);
  assert.deepEqual(f.calls.slice(before.mutations).map(call => call.action), ["sendItems"]);
  pkg = (await f.service.get(owner, pkg.id)).package;
  assert.deepEqual(pkg.items.map(item => item.sentVersion), [1, null, null]);
  assert.equal(f.events().length, 1);
  assert.deepEqual(f.events()[0][1].itemRefs, [{itemId: pkg.items[0].id, version: 1}]);
  const repeated = await f.create({targetPackage: pkg, mappings: studioApprovalMappings(project, pkg), reviewers: []}).send();
  assert.equal(repeated.sentCount, 0);
  assert.equal(f.events().length, 1);
  assert.equal(f.calls.length, before.mutations + 1);
});

test("lost send response retries the same receipt without sending a later revision", async () => {
  let lose = true;
  const f = fixture({afterExecute(action) { if (action === "sendItems" && lose) { lose = false; throw Error("Send response lost"); } }});
  const handoff = f.create();
  await assert.rejects(handoff.send(), /response lost/);
  assert.equal(handoff.prepared, true);
  const pkg = (await f.service.get(owner, handoff.packageId)).package;
  const item = pkg.items[0];
  await f.service.execute(owner, {action: "saveItem", actionId: randomUUID(), packageId: pkg.id, itemId: item.id,
    type: "image", title: item.title, content: {assetIds: item.versions[0].assetIds}, reviewers});
  const result = await handoff.send();
  assert.equal(result.sentCount, 1);
  assert.equal(f.events().length, 1);
  const attempts = f.calls.filter(call => call.action === "sendItems");
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  const latest = (await f.service.get(owner, pkg.id)).package.items[0];
  assert.equal(latest.currentVersion, 2);
  assert.equal(latest.sentVersion, 1);
  assert.equal(f.renders.length, 1);
  assert.equal(f.uploads.length, 1);
});

test("an edit after preparation prevents the whole Studio send and retains drafts", async () => {
  const f = fixture({images: [image(), image()]});
  const handoff = f.create();
  const prepared = await handoff.run();
  const pkg = (await f.service.get(owner, prepared.packageId)).package;
  const item = pkg.items[1];
  await f.service.execute(owner, {action: "saveItem", actionId: randomUUID(), packageId: pkg.id, itemId: item.id,
    type: "image", title: item.title, content: {assetIds: item.versions[0].assetIds}, reviewers});
  await assert.rejects(handoff.send(), {status: 409, code: "stale_version"});
  assert.equal(f.events().length, 0);
  const latest = (await f.service.get(owner, pkg.id)).package;
  assert.ok(latest.items.every(item => item.sentVersion === null));
  assert.equal(f.transfers.length, 2);
});

test("recovering a lost save response never sends somebody else's later version", async () => {
  let lose = true;
  const f = fixture({afterExecute(action) { if (action === "saveStudioItems" && lose) { lose = false; throw Error("Save response lost"); } }});
  const handoff = f.create();
  await assert.rejects(handoff.send(), /response lost/);
  const pkg = (await f.service.get(owner, handoff.packageId)).package;
  const item = pkg.items[0];
  await f.service.execute(owner, {action: "saveItem", actionId: randomUUID(), packageId: pkg.id, itemId: item.id,
    type: "image", title: item.title, content: {assetIds: item.versions[0].assetIds}, reviewers});
  await assert.rejects(handoff.send(), {status: 409, code: "stale_version"});
  assert.equal(f.events().length, 0);
  assert.equal(f.calls.at(-1).fields.expectedVersions[item.id], 1);
  assert.equal(f.uploads.length, 1);
});

test("Studio status compares submitted artwork and tracks real review decisions without mixing package items", async () => {
  const f = fixture();
  const result = await f.create().send();
  const fingerprints = await studioArtworkFingerprints(project);
  let pkg = (await f.service.list(owner, {studioProjectId: project.id})).packages[0];
  assert.equal(pkg.studioItems[0].studioSource.artworkFingerprint, fingerprints.primary);
  assert.equal(studioApprovalStatus(project, pkg, fingerprints).status, "in_review");
  const itemId = pkg.studioItems[0].id;
  await f.service.execute(guest, {action: "submitReview", actionId: randomUUID(), packageId: result.packageId,
    reviews: [{itemId, version: 1, decision: "changes_requested", summary: "Change the date."}]});
  pkg = (await f.service.list(owner, {studioProjectId: project.id})).packages[0];
  assert.equal(studioApprovalStatus(project, pkg, fingerprints).status, "changes_requested");
  await f.service.execute(guest, {action: "submitReview", actionId: randomUUID(), packageId: result.packageId,
    reviews: [{itemId, version: 1, decision: "approved", summary: ""}]});
  pkg = (await f.service.list(owner, {studioProjectId: project.id})).packages[0];
  assert.equal(studioApprovalStatus(project, pkg, fingerprints).status, "approved");
  const edited = {...project, content: {...project.content, title: "Revised artwork"}};
  assert.equal(studioApprovalStatus(edited, pkg, await studioArtworkFingerprints(edited)).status, "unsubmitted_changes");
  assert.equal(f.packages().length, 1);
});

test("identical rendered artwork refreshes comparison metadata without extra versions or notifications", async () => {
  const f = fixture();
  const first = await f.create().send();
  let pkg = (await f.service.get(owner, first.packageId)).package;
  const next = {...project, content: {...project.content, title: "Different hidden text"}};
  // Rendered bytes can be identical for changes to invisible text or styling.
  const result = await f.create({project: next, targetPackage: pkg, mappings: studioApprovalMappings(next, pkg), reviewers: []}).send();
  assert.equal(result.changedCount, 0);
  assert.equal(result.sentCount, 0);
  assert.equal(f.uploads.length, 1);
  assert.equal(f.events().length, 1);
  pkg = (await f.service.list(owner, {studioProjectId: next.id})).packages[0];
  assert.equal(pkg.studioItems[0].currentVersion, 1);
  assert.equal(studioApprovalStatus(next, pkg, await studioArtworkFingerprints(next)).editedCount, 0);
  assert.equal(f.calls.filter(call => call.action === "saveStudioItems").at(-1).fields.entries[0].refreshArtwork, true);
});

test("2027 review items and request defaults follow the selected announcement, set and size", async () => {
  const f = fixture();
  const draft = createStudioProject(CP27_ID, 5);
  const original = structuredClone(draft);
  const first = await f.create({project: draft}).run();
  const [source] = studioApprovalSources(draft);
  const pkg = (await f.service.get(owner, first.packageId)).package;
  assert.equal(pkg.items.length, 1);
  assert.equal(pkg.items[0].studioSource.key, source.key);
  assert.match(pkg.items[0].title, /Men · Next Steps · Screen/);
  const unchanged = await studioArtworkFingerprints(original);
  draft.content.cards[10].one = "A different set";
  draft.content.cards[5].crops.Square = {px: 0.7, py: 0.6, zoom: 2};
  assert.deepEqual(await studioArtworkFingerprints(draft), unchanged);
  draft.content.format = "Story";
  assert.deepEqual(studioApprovalMappings(draft, pkg), {"cp27-5-story": null});
  const story = await f.create({project: draft}).run();
  const linked = (await f.service.list(owner, {studioProjectId: draft.id})).packages;
  assert.deepEqual(packagesForArtwork(original, linked).map(p => p.id), [first.packageId]);
  assert.deepEqual(packagesForArtwork(draft, linked).map(p => p.id), [story.packageId]);
  draft.content.active = 10;
  assert.deepEqual(packagesForArtwork(draft, linked), []);
  const [summary] = packagesForArtwork(original, linked);
  assert.equal(studioApprovalStatus(original, summary, unchanged).status, "draft");
  original.content.cards[5].one = "Edited";
  assert.equal(studioApprovalStatus(original, summary, await studioArtworkFingerprints(original)).status, "unsubmitted_changes");
  assert.equal(f.events().length, 0);
});
