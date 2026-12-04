import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {createStudioApprovalHandoff, parseApprovalReviewers, studioApprovalsAccess} from "../src/studio/approvals.js";
import {createApprovalsService} from "../functions/approvals/service.js";
import {memoryStore} from "../functions/approvals/testing/memory-store.js";

const pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6n0AAAAAASUVORK5CYII=", "base64");
const owner = {uid: "owner", email: "owner@example.com", name: "Owner", canCreate: true, guest: false};
const reviewers = [{email: "reviewer@example.com", name: ""}];
const project = {name: "Christmas artwork", content: {image: "blob:local-artwork", internalNotes: "not part of the brief"}};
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
    client, project, reviewers, renderPngs: async snapshot => { renders.push(snapshot); return images; },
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
  const source = structuredClone(project);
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
  assert.deepEqual(f.renders, [project]);
  assert.equal(f.events().length, 0);
  assert.ok(f.calls.every(call => ["createPackage", "saveItem"].includes(call.action)));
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
  assert.equal(f.calls.filter(call => call.action === "saveItem").length, 1);
  assert.equal((await f.service.get(owner, result.packageId)).package.items[0].title, project.name);
  assert.equal(f.events().length, 0);
});

test("ambiguous create and save responses retry the original receipts without duplicate packages or versions", async () => {
  let loseCreate = true;
  let loseSave = true;
  const f = fixture({afterExecute(action) {
    if (action === "createPackage" && loseCreate) { loseCreate = false; throw new TypeError("Connection lost after create"); }
    if (action === "saveItem" && loseSave) { loseSave = false; throw new TypeError("Connection lost after save"); }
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
  for (const action of ["createPackage", "saveItem"]) {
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
  assert.equal((await f.service.get(owner, handoff.packageId)).package.items.length, 1);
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
  assert.equal(f.calls.filter(call => call.action === "saveItem").length, 2);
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
  const handoff = f.create({title: "A".repeat(240), renderPngs: async snapshot => {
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
