import test from "node:test";
import assert from "node:assert/strict";
import {createStudioFolderStore} from "../src/studio/project-folders.js";

function storage() {
  const values = new Map();
  return {getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value)};
}

test("preview folders normalize slugs, persist, move and unfile without project writes", async () => {
  const local = storage();
  const store = createStudioFolderStore({storage: local});
  const created = await store.create({name: " Christmas ", slug: "Cátm & kids"}, "project-a");
  const id = created.createdFolderId;
  assert.equal(created.assignments["project-a"], id);
  assert.notEqual(id, "__create__");
  assert.deepEqual(created.folders, [{id, name: "Christmas", slug: "CATM-AND-KIDS"}]);
  await store.move("project-a", id);
  await store.move("project-b", id);
  const secondStore = createStudioFolderStore({storage: local});
  assert.equal((await secondStore.load()).assignments["project-a"], id);
  await secondStore.update(id, {name: "CATM", slug: "catm"});
  assert.equal((await store.load()).folders[0].slug, "CATM");
  await store.move("project-a", "");
  assert.deepEqual((await store.load()).assignments, {"project-b": id});
  assert.deepEqual(await store.remove(id), {folders: [], assignments: {}});
});

test("preview state is scoped per user and rejects invalid or stale edits", async () => {
  const local = storage();
  const store = createStudioFolderStore({storage: local, user: {uid: "one"}});
  await store.create({name: "Private"});
  assert.deepEqual(await createStudioFolderStore({storage: local, user: {uid: "two"}}).load(), {folders: [], assignments: {}});
  for (const fields of [{name: " "}, {name: "n".repeat(81)}, {name: "Valid", slug: "S".repeat(49)}]) {
    await assert.rejects(store.create(fields));
  }
  await assert.rejects(store.move("p", "missing"));
  await assert.rejects(store.move("__proto__", ""));
  await assert.rejects(store.update("missing", {name: "Oops"}));
  await assert.rejects(store.remove("missing"));
});

test("preview capacity is bounded and failures preserve existing state", async () => {
  const store = createStudioFolderStore();
  for (let index = 0; index < 100; index++) await store.create({name: `Folder ${index}`});
  await assert.rejects(store.create({name: "Too many"}), /limit/);
  assert.equal((await store.load()).folders.length, 100);
});

test("cloud failures never fall back to local data", async () => {
  const local = {getItem() {throw new Error("Unexpected local read");}, setItem() {throw new Error("Unexpected local write");}};
  const firestore = {collection: () => ({doc: () => ({id: "new", get: async () => {throw new Error("Offline");}})}), runTransaction: async () => {throw new Error("Offline");}};
  const store = createStudioFolderStore({firestore, user: {uid: "one"}, storage: local});
  await assert.rejects(store.load(), /Offline/);
  await assert.rejects(store.create({name: "Folder"}), /Offline/);
  assert.throws(() => createStudioFolderStore({firestore}), /Sign in/);
});

test("preview subscriptions deliver changes and stop after unsubscribe", async () => {
  const store = createStudioFolderStore();
  const seen = [];
  const unsubscribe = store.subscribe((data) => seen.push(data));
  await Promise.resolve();
  assert.deepEqual(seen, [{folders: [], assignments: {}}]);
  await store.create({name: "One"});
  assert.equal(seen.at(-1).folders.length, 1);
  unsubscribe();
  await store.create({name: "Two"});
  assert.equal(seen.length, 2);
  const stop = store.subscribe(() => assert.fail("Disposed initial callback"));
  stop();
  await Promise.resolve();
});

test("cloud subscriptions validate authoritative state and unsubscribe", () => {
  let callback;
  let stopped = false;
  const firestore = {collection: () => ({doc: () => ({
    onSnapshot(options, onData) {callback = onData; assert.equal(options.includeMetadataChanges, true); return () => {stopped = true;};},
  })})};
  const store = createStudioFolderStore({firestore, user: {uid: "user@example.com"}});
  const seen = [];
  const errors = [];
  const stop = store.subscribe((data) => seen.push(data), (error) => errors.push(error));
  callback({exists: false, metadata: {fromCache: true}});
  callback({exists: false, metadata: {hasPendingWrites: true}});
  assert.equal(seen.length, 0);
  callback({exists: false, metadata: {fromCache: false}});
  assert.deepEqual(seen, [{folders: [], assignments: {}}]);
  callback({exists: true, data: () => ({schemaVersion: 999})});
  assert.equal(errors.length, 1);
  stop();
  callback({exists: false});
  assert.equal(seen.length, 1);
  assert.equal(stopped, true);
});
