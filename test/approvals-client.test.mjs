import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, createCommandRunner } from "../src/approvals/client.mjs";
import {
  availableToSend, createPin, isLocalPreview, partitionReviewDrafts,
  reviewDecision, safePreviewUrl, textAnchor, uploadDescriptor,
} from "../src/approvals/model.mjs";
import { createPreviewClient, simulateRevision } from "../src/approvals/preview.mjs";

const actor = { email: "Tester@example.test" };
const item = (id, currentVersion = 1, sentVersion = currentVersion) => ({
  id, currentVersion, sentVersion, reviewers: [{ email: "tester@example.test" }],
});

test("preview activation requires an explicit loopback request", () => {
  assert.equal(isLocalPreview(new URL("http://localhost:5000/approvals?preview=1")), true);
  assert.equal(isLocalPreview(new URL("http://[::1]:5000/approvals?preview=1")), true);
  assert.equal(isLocalPreview(new URL("https://central.crosspointe.tv/approvals?preview=1")), false);
  assert.equal(isLocalPreview(new URL("https://localhost.example.test/approvals?preview=1")), false);
  assert.equal(isLocalPreview(new URL("http://127.0.0.1:5000/approvals")), false);
});

test("review submission excludes stale, unassigned, closed, and unsent revisions", () => {
  const first = item("first");
  const second = item("second", 3, 2);
  const third = item("third", 2);
  const denied = { ...item("denied"), reviewers: [{ email: "other@example.test" }] };
  const pkg = { status: "in_review", items: [first, second, third, denied] };
  const drafts = {
    first: { itemId: "first", version: 1, decision: "approved", summary: " Looks good. " },
    second: { itemId: "second", version: 2, decision: "changes_requested", summary: "Revise." },
    third: { itemId: "third", version: 1, decision: "approved", summary: "" },
    denied: { itemId: "denied", version: 1, decision: "approved", summary: "" },
  };
  assert.deepEqual(partitionReviewDrafts(pkg, actor, drafts), {
    ready: [{ ...drafts.first, summary: "Looks good." }],
    stale: [drafts.second, drafts.third, drafts.denied],
  });
  assert.equal(partitionReviewDrafts({ ...pkg, status: "approved" }, actor, drafts).stale.length, 4);
  assert.equal(partitionReviewDrafts(pkg, actor, { first: { ...drafts.first, outdated: true } }).ready.length, 0);
});

test("latest decision is shown for the current sent version", () => {
  const earlier = { version: 2, email: actor.email, decision: "changes_requested" };
  const later = { ...earlier, decision: "approved" };
  assert.equal(reviewDecision({ ...item("proof", 3, 2), decisions: [earlier, later, { ...later, version: 3 }] }, actor), later);
});

test("send selection permits ready or processing drafts once and excludes previously sent items", () => {
  assert.equal(availableToSend(item("new", 1, 0)), true);
  assert.equal(availableToSend({ ...item("video", 2, 1), status: "processing" }), true);
  assert.equal(availableToSend({ ...item("already queued", 2, 1), sendRequested: true }), false);
  assert.equal(availableToSend(item("unchanged")), false);
});

test("upload descriptors and URL validation match supported attachment types", () => {
  assert.deepEqual(uploadDescriptor({ name: "CLIP.MOV", type: "", size: 1024 ** 3 }, "video"), {
    fileName: "CLIP.MOV", contentType: "video/quicktime", size: 1024 ** 3,
  });
  assert.throws(() => uploadDescriptor({ name: "clip.mp4", size: 1024 ** 3 + 1 }, "video"), /1 GiB/);
  assert.throws(() => uploadDescriptor({ name: "clip.mov", size: 18 }, "image"), /not an accepted/);
  assert.throws(() => uploadDescriptor({ name: "proof.pdf", size: 0 }, "pdf"), /25 MiB/);
  assert.equal(safePreviewUrl("https://example.test/preview"), "https://example.test/preview");
  assert.equal(safePreviewUrl("https://name:pass@example.test/"), "");
  assert.equal(safePreviewUrl("javascript:alert(1)"), "");
  assert.equal(safePreviewUrl("http://example.test/"), "");
});

test("annotation offsets retain exact Unicode text and normalize pin location", () => {
  const text = "First 🎄\nSecond";
  assert.deepEqual(textAnchor(text, 6, 8), { kind: "text", start: 6, end: 8, quote: "🎄" });
  assert.equal(textAnchor(text, 8, 9), null);
  assert.deepEqual(createPin({ left: 10, top: 20, width: 100, height: 200 }, 35, 100, 2, "proof"),
    { kind: "pin", x: .25, y: .4, page: 2, assetId: "proof" });
  assert.equal(createPin({ left: 0, top: 0, width: 0, height: 100 }, 0, 0, 1, "proof"), null);
});

test("retrying an ambiguous mutation reuses its receipt ID", async () => {
  let count = 0;
  const calls = [];
  const run = createCommandRunner(async (action, fields, id) => {
    calls.push({ action, fields, id });
    if (calls.length === 1) throw new TypeError("Connection interrupted");
    if (calls.length === 3) throw new ApiError("Stale version", 409, "stale_version");
    return { ok: true };
  }, () => `action-${++count}`);
  const fields = { packageId: "proof", itemIds: ["first"] };
  await assert.rejects(run("sendItems", fields), /interrupted/);
  await run("sendItems", fields);
  await assert.rejects(run("sendItems", fields), /Stale version/);
  await run("sendItems", fields);
  assert.deepEqual(calls.map(call => call.id), ["action-1", "action-1", "action-2", "action-3"]);
});

test("preview keeps drafts private, dispatches a subset, and rejects stale bulk review atomically", async () => {
  const creator = createPreviewClient("creator");
  const reviewer = createPreviewClient("reviewer");
  const { package: initial } = await creator.get("christmas-eve");
  assert.equal(initial.items.length, 5);
  assert.equal((await reviewer.get(initial.id)).package.items.length, 4);
  const pendingItem = initial.items.find(entry => entry.id === "landing");
  assert.equal(pendingItem.sentVersion, 0);
  await creator.execute("sendItems", { packageId: initial.id, itemIds: [pendingItem.id] });
  assert.equal((await reviewer.get(initial.id)).package.items.length, 5);
  assert.equal(simulateRevision(initial.id), true);
  const invalid = [
    { itemId: "key-art", version: 1, decision: "approved", summary: "" },
    { itemId: "invite-copy", version: 1, decision: "changes_requested", summary: "New wording." },
  ];
  await assert.rejects(reviewer.execute("submitReview", { packageId: initial.id, reviews: invalid }), /newer version/);
  assert.equal((await reviewer.get(initial.id)).package.items.find(entry => entry.id === "invite-copy").decisions.length, 0);
  const valid = [{ ...invalid[0], version: 2 }, invalid[1]];
  const { package: reviewed } = await reviewer.execute("submitReview", { packageId: initial.id, reviews: valid });
  assert.equal(reviewed.items.find(entry => entry.id === "key-art").decisions[0].decision, "approved");
  assert.equal(reviewed.items.find(entry => entry.id === "invite-copy").decisions[0].decision, "changes_requested");
});
