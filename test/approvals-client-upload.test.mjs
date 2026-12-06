import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "../src/approvals/client.mjs";

const packageId = "draft";
const originalCreateId = "5bb7bd59-cec7-4619-a249-1b826935a992";
const originalCompleteId = "addbe4df-7dbd-41b6-83e0-238da7cbe099";
const failure = (code, status = 409) => Response.json({ error: { code, message: code } }, { status });

function fixture(t, { write, complete, reserve } = {}) {
  const calls = [];
  const stored = new Set();
  const progress = [];
  const entry = {
    file: new File(["image bytes"], "slide.png", { type: "image/png" }),
    createId: originalCreateId,
    completeId: originalCompleteId,
    saveId: "save-studio-slide",
  };
  t.mock.method(globalThis, "fetch", async (path, request) => {
    assert.equal(path, "/api/approvals");
    const command = JSON.parse(request.body);
    assert.equal(command.packageId, packageId);
    calls.push(command);
    if (command.action === "createUpload") {
      const assetId = command.actionId;
      return reserve?.(command) ?? Response.json({ assetId, storagePath: assetId, maxBytes: 1024 });
    }
    assert.equal(command.action, "completeUpload");
    return complete?.(command) ?? (stored.has(command.assetId)
      ? Response.json({ asset: { id: command.assetId, status: "ready" } })
      : failure("upload_pending"));
  });
  const client = createClient({
    user: { getIdToken: async () => "test-token" },
    storage: { ref(assetId) {
      return { put(file, metadata) {
        assert.equal(file, entry.file);
        assert.deepEqual(metadata, { contentType: "image/png" });
        calls.push({ action: "put", assetId });
        assert.ok(!stored.has(assetId), "upload reservation paths are write-once");
        return { on(event, step, reject, resolve) {
          assert.equal(event, "state_changed");
          const outcome = write?.(assetId);
          if (outcome?.committed !== false) stored.add(assetId);
          if (outcome?.error) reject(outcome.error);
          else {
            step({ bytesTransferred: 5, totalBytes: 10 });
            resolve();
          }
        } };
      } };
    } },
  });
  return {
    entry, calls, progress,
    upload: () => client.upload(packageId, entry, "image", value => progress.push(value)),
    actions: () => calls.map(call => call.action),
  };
}

test("retry finalizes a write whose success callback was lost without writing again", async t => {
  const lost = new Error("Storage success response lost");
  const f = fixture(t, { write: () => ({ committed: true, error: lost }) });
  await assert.rejects(f.upload(), error => error === lost);
  assert.equal(f.entry.uploadAttempted, true);
  assert.equal(await f.upload(), originalCreateId);
  assert.deepEqual(f.actions(), ["createUpload", "put", "completeUpload"]);
  assert.equal(f.calls[2].actionId, originalCompleteId);
  assert.deepEqual(f.progress, [1]);
});

test("retry probes completion and reuses the original path when no object was committed", async t => {
  let interrupted = true;
  const f = fixture(t, { write() {
    if (!interrupted) return;
    interrupted = false;
    return { committed: false, error: new Error("Upload interrupted") };
  } });
  await assert.rejects(f.upload(), /Upload interrupted/);
  assert.equal(await f.upload(), originalCreateId);
  assert.deepEqual(f.actions(), ["createUpload", "put", "completeUpload", "createUpload", "put", "completeUpload"]);
  assert.equal(f.calls[3].actionId, originalCreateId);
  assert.deepEqual(f.calls.filter(call => call.action === "completeUpload").map(call => call.actionId),
    [originalCompleteId, originalCompleteId]);
});

for (const cleanedUp of [false, true]) {
  test(`replaces an expired reservation ${cleanedUp ? "after" : "before"} cleanup`, async t => {
    const f = fixture(t, {
      write: id => id === originalCreateId ? { committed: false, error: new Error("Upload interrupted") } : undefined,
      complete: ({ assetId }) => assetId === originalCreateId
        ? cleanedUp ? Response.json({ asset: { id: assetId, status: "deleted" } }) : failure("upload_expired")
        : undefined,
    });
    await assert.rejects(f.upload(), /Upload interrupted/);
    const newAsset = await f.upload();
    assert.deepEqual(f.actions(), ["createUpload", "put", "completeUpload", "createUpload", "put", "completeUpload"]);
    assert.notEqual(newAsset, originalCreateId);
    assert.equal(f.entry.createId, newAsset);
    assert.notEqual(f.entry.completeId, originalCompleteId);
    assert.equal(f.entry.saveId, "save-studio-slide");
    assert.equal(f.calls[5].actionId, f.entry.completeId);
  });
}

test("automatic replacement is bounded to one reservation per upload invocation", async t => {
  const f = fixture(t, { complete: () => failure("upload_expired") });
  await assert.rejects(f.upload(), { code: "upload_expired" });
  assert.deepEqual(f.actions(), ["createUpload", "put", "completeUpload", "createUpload", "put", "completeUpload"]);
});

test("a replacement may retry ambiguous create and complete responses under the same receipt IDs", async t => {
  let replacementCreates = 0;
  let replacementCompletes = 0;
  const f = fixture(t, {
    reserve({ actionId }) {
      if (actionId !== originalCreateId && ++replacementCreates <= 2) throw new TypeError("Reservation response lost");
    },
    complete({ assetId }) {
      if (assetId === originalCreateId) return failure("upload_expired");
      if (++replacementCompletes <= 2) throw new TypeError("Completion response lost");
    },
  });
  await assert.rejects(f.upload(), /Reservation response lost/);
  const { createId, completeId } = f.entry;
  assert.notEqual(createId, originalCreateId);
  assert.notEqual(completeId, originalCompleteId);
  await assert.rejects(f.upload(), /Completion response lost/);
  assert.equal(await f.upload(), createId);
  assert.deepEqual(f.calls.filter(call => call.action === "createUpload").map(call => call.actionId),
    [originalCreateId, createId, createId, createId]);
  assert.deepEqual(f.calls.filter(call => call.action === "completeUpload").map(call => call.actionId),
    [originalCompleteId, completeId, completeId, completeId]);
  assert.deepEqual(f.calls.filter(call => call.action === "put").map(call => call.assetId), [originalCreateId, createId]);
});

for (const [code, status] of [["invalid_media", 422], ["forbidden", 403]]) {
  test(`retains the original reservation and surfaces ${code}`, async t => {
    const f = fixture(t, { complete: () => failure(code, status) });
    await assert.rejects(f.upload(), { code, status });
    await assert.rejects(f.upload(), { code, status });
    assert.deepEqual(f.actions(), ["createUpload", "put", "completeUpload", "completeUpload"]);
    assert.equal(f.entry.createId, originalCreateId);
    assert.equal(f.entry.completeId, originalCompleteId);
  });
}
