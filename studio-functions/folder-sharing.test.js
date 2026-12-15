import assert from "node:assert/strict";
import test from "node:test";
import {FieldValue} from "firebase-admin/firestore";
import {changeStudioFolder} from "./folder-sharing.js";

const organization = "centralStudioOrganization/owner";
const project = (id) => `centralStudioProjects/${id}`;
const projection = (id) => `centralStudioSharedFolders/${id}`;
const account = (id) => `centralAdmin/root/users/${id}`;
const editor = (email) => ({email, active: true, pageAccess: {studio: "edit"}});
const alpha = "alpha@example.org";
const beta = "beta@example.org";
const primary = {name: "Design", slug: "DESIGN"};

// Keep all reads before writes, enforce create-only IDs, and commit only
// on success. The emulator tests exercise actual Firestore transactions.
function fixture() {
  const docs = new Map([
    [organization, {schemaVersion: 1, folders: {a: primary, b: {name: "Other", slug: ""}}, assignments: {p: "a"}}],
    [project("p"), {ownerUid: "owner", revision: 5}],
    [project("q"), {ownerUid: "owner", revision: 9}],
    ["centralStudioMemberships/alpha_p", {permission: "edit"}],
    [account("owner"), editor("owner@example.org")],
    [account("alpha"), editor(alpha)],
    [account("beta"), editor(beta)],
  ]);
  let nextId = 0;
  const ref = (path) => ({path, id: path.split("/").at(-1)});
  const snapshot = (item) => ({
    ref: item, id: item.id, exists: docs.has(item.path),
    data: () => structuredClone(docs.get(item.path)),
  });
  const db = {
    doc: ref,
    collection(path) {
      return {
        doc: (id = `generated${++nextId}`) => ref(`${path}/${id}`),
        where(field, operator, email) {
          assert.deepEqual([path, field, operator], ["centralAdmin/root/users", "email", "=="]);
          return {limit: (limit) => ({email, limit})};
        },
      };
    },
    async runTransaction(run) {
      const staged = new Map();
      const result = await run({
        async get(item) {
          assert.equal(staged.size, 0);
          if (!item.email) return snapshot(item);
          const matches = [...docs.keys()].filter((path) =>
            path.startsWith(account("")) && docs.get(path).email === item.email);
          return {docs: matches.slice(0, item.limit).map((path) => snapshot(ref(path)))};
        },
        async getAll(...items) {
          assert.equal(staged.size, 0);
          assert.ok(items.pop().fieldMask.includes("ownerUid"));
          return items.map(snapshot);
        },
        create(item, value) {
          assert.ok(!docs.has(item.path), "projection collision");
          staged.set(item.path, value);
        },
        set: (item, value) => staged.set(item.path, value),
        delete: (item) => staged.set(item.path, undefined),
        update(item, patch) {
          assert.deepEqual(Object.keys(patch), ["folderMemberUids"]);
          assert.ok(docs.has(item.path));
          const updated = {...docs.get(item.path), ...patch};
          if (updated.folderMemberUids === FieldValue.delete()) delete updated.folderMemberUids;
          staged.set(item.path, updated);
        },
      });
      for (const [path, value] of staged) {
        if (value) docs.set(path, structuredClone(value));
        else docs.delete(path);
      }
      return result;
    },
  };
  const change = (body) => changeStudioFolder(db, "owner", body);
  function expected(id) {
    const folder = docs.get(organization).folders[id];
    return {expectedShareId: folder?.shareId || "", expectedMemberUids: (folder?.members || []).map((m) => m.uid)};
  }
  function share(emails, id = "a", overrides = {}) {
    const {assignments} = docs.get(organization);
    const expectedProjectIds = Object.keys(assignments).filter((key) => assignments[key] === id);
    return change({action: "share", id, emails, expectedProjectIds, ...expected(id), ...overrides});
  }
  const move = (projectId, folderId, overrides = {}) =>
    change({action: "move", projectId, folderId, ...expected(folderId), ...overrides});
  return {docs, change, share, move};
}

test("share, rename, change editors and revoke keep emails private and leave link memberships intact", async () => {
  const {docs, change, share, move} = fixture();
  const {data} = await share(["  ALPHA@Example.org ", beta]);
  const {shareId} = data.folders.a;
  assert.ok(shareId);
  assert.equal(data.shared, true);
  assert.deepEqual(data.folders.a.members, [{uid: "alpha", email: alpha}, {uid: "beta", email: beta}]);
  assert.deepEqual(docs.get(projection(shareId)), {
    ...primary, ownerUid: "owner", projectIds: ["p"], memberUids: ["alpha", "beta"],
  });
  assert.deepEqual(docs.get(project("p")), {ownerUid: "owner", revision: 5, folderMemberUids: ["alpha", "beta"]});
  await change({action: "update", id: "a", name: " Café ", slug: "Café & kids"});
  assert.equal(docs.get(projection(shareId)).slug, "CAFE-AND-KIDS");
  await move("q", "a");
  assert.deepEqual(docs.get(projection(shareId)).projectIds, ["p", "q"]);
  await share([beta], "a", {expectedMemberUids: ["beta", "alpha"], expectedProjectIds: ["q", "p"]});
  assert.deepEqual(docs.get(projection(shareId)).memberUids, ["beta"]);
  for (const id of ["p", "q"]) assert.deepEqual(docs.get(project(id)).folderMemberUids, ["beta"]);
  docs.delete(account("beta"));
  const revoked = await share([]);
  assert.deepEqual(revoked.data.folders.a, {name: "Café", slug: "CAFE-AND-KIDS"});
  assert.ok(!("shared" in revoked.data));
  assert.ok(!docs.has(projection(shareId)));
  for (const id of ["p", "q"]) assert.ok(!("folderMemberUids" in docs.get(project(id))));
  assert.deepEqual(docs.get("centralStudioMemberships/alpha_p"), {permission: "edit"});
});

test("moving between shared folders, creating with a project and removing folders sync both sides", async () => {
  const {docs, change, share, move} = fixture();
  const {data: {folders}} = await share([alpha]);
  const a = projection(folders.a.shareId);
  const b = projection((await share([beta], "b")).data.folders.b.shareId);
  await move("p", "b");
  assert.deepEqual(docs.get(a).projectIds, []);
  assert.deepEqual(docs.get(b).projectIds, ["p"]);
  assert.deepEqual(docs.get(project("p")).folderMemberUids, ["beta"]);
  const {createdFolderId, data} = await change({action: "create", name: "Mine", projectId: "p"});
  assert.equal(data.assignments.p, createdFolderId);
  assert.deepEqual(data.folders[createdFolderId], {name: "Mine", slug: ""});
  assert.deepEqual(docs.get(b).projectIds, []);
  assert.ok(!("folderMemberUids" in docs.get(project("p"))));
  await move("p", "a");
  await move("p", createdFolderId);
  assert.ok(!("folderMemberUids" in docs.get(project("p"))));
  await move("q", "b");
  await change({action: "remove", id: "b"});
  assert.ok(!docs.has(b));
  assert.ok(!("folderMemberUids" in docs.get(project("q"))));
  assert.equal(docs.get(organization).shared, true);
  assert.deepEqual(docs.get(organization).assignments, {p: createdFolderId});
  await change({action: "remove", id: "a"});
  assert.ok(!docs.has(a));
  assert.ok(!("shared" in docs.get(organization)));
});

test("sharing and future assignments require unique, active Studio editors", async () => {
  const {docs, share, move} = fixture();
  docs.set(account("viewer"), {email: "view@example.org", active: true, pageAccess: {studio: "view"}});
  docs.set(account("inactive"), {...editor("inactive@example.org"), active: false});
  const before = structuredClone(docs);
  for (const emails of [null, [null], ["bad"], ["unknown@example.org"], ["owner@example.org"],
    [alpha, alpha.toUpperCase()], ["view@example.org"], ["inactive@example.org"],
    Array.from({length: 21}, (_, i) => `user${i}@example.org`)]) {
    await assert.rejects(share(emails), {status: 400});
  }
  assert.deepEqual(docs, before);
  docs.set(account("duplicate"), editor(alpha));
  await assert.rejects(share([alpha]), {status: 400});
  docs.delete(account("duplicate"));
  await share([alpha]);
  docs.get(account("alpha")).active = false;
  await assert.rejects(move("q", "a"), {status: 400});
  docs.delete(account("alpha"));
  docs.set(account("replacement"), editor(alpha));
  await assert.rejects(move("q", "a"), {status: 409});
  await assert.rejects(share([alpha]), {status: 409});
  assert.ok(!docs.get(project("q")).folderMemberUids);
});

test("share and move reject stale destination, member and project lists", async () => {
  const {docs, share, move} = fixture();
  await share([alpha, beta]);
  await move("q", "a");
  const before = structuredClone(docs);
  for (const changed of [{expectedShareId: ""}, {expectedMemberUids: ["alpha", "alpha"]}, {expectedMemberUids: undefined}]) {
    await assert.rejects(share([], "a", changed), {status: 409});
    await assert.rejects(move("p", "a", changed), {status: 409});
  }
  for (const expectedProjectIds of [["p"], ["p", "p"], undefined]) {
    await assert.rejects(share([alpha], "a", {expectedProjectIds}), {status: 409});
  }
  assert.deepEqual(docs, before);
});

test("forged assignments cannot grant rights and missing or replaced projects never block cleanup", async () => {
  for (const replacement of [null, {ownerUid: "other", folderMemberUids: ["someone"]}]) {
    const {docs, share, move} = fixture();
    if (replacement) docs.set(project("q"), replacement);
    else docs.delete(project("q"));
    await move("q", "a");
    const before = structuredClone(docs);
    await assert.rejects(share([alpha]), {status: 403});
    assert.deepEqual(docs, before);
    await move("q", "");
    await share([alpha]);
    await assert.rejects(move("q", "a"), {status: 403});
    docs.delete(project("p"));
    await move("p", "");
    assert.deepEqual(docs.get(organization).assignments, {});
    docs.set(project("p"), {ownerUid: "owner"});
    await move("p", "a");
    if (replacement) docs.set(project("p"), replacement);
    else docs.delete(project("p"));
    await share([]);
    assert.deepEqual(docs.get(project("p")), replacement || undefined);
  }
});

test("removing one member skips deleted projects and never grants to replacement records", async () => {
  const {docs, share, move} = fixture();
  await move("q", "a");
  await share([alpha, beta]);
  docs.delete(project("q"));
  await share([alpha]);
  assert.deepEqual(docs.get(project("p")).folderMemberUids, ["alpha"]);
  docs.set(project("q"), {ownerUid: "owner"});
  await assert.rejects(share([alpha, beta]), {status: 409});
  assert.deepEqual(docs.get(project("p")).folderMemberUids, ["alpha"]);
  assert.deepEqual(docs.get(project("q")), {ownerUid: "owner"});
});

test("an unfiled project cannot inherit from a folder named by the undefined string", async () => {
  const {docs, share, move} = fixture();
  docs.get(organization).folders.undefined = {name: "Other", slug: ""};
  await share([beta], "undefined");
  await share([alpha]);
  await move("p", "");
  assert.deepEqual(docs.get(project("p")), {ownerUid: "owner", revision: 5});
});

test("reject malformed actions, IDs, names and slugs", async () => {
  const {change, move} = fixture();
  for (const body of [null, {action: "bogus"}, {action: "create", name: " "},
    {action: "create", name: "x".repeat(81)}, {action: "create", name: "x", slug: "x".repeat(49)},
    {action: "create", name: "x", projectId: "__proto__"}]) {
    await assert.rejects(change(body), {status: 400});
  }
  for (const id of ["prototype", "__create__", "constructor", "__proto__", "a/b", "a".repeat(129)]) {
    await assert.rejects(move(id, "a"), {status: 400});
    await assert.rejects(move("p", id), {status: 404});
  }
});

test("reject malformed stored grants and collisions with other owners", async () => {
  const {docs, share, move} = fixture();
  docs.set(projection("generated1"), {ownerUid: "other"});
  await assert.rejects(share([alpha]), /collision/u);
  assert.equal(docs.get(projection("generated1")).ownerUid, "other");
  const {data} = await share([alpha]);
  docs.get(projection(data.folders.a.shareId)).ownerUid = "other";
  await assert.rejects(share([]), {status: 409});
  delete docs.get(organization).shared;
  await assert.rejects(move("q", "a"), {status: 409});
});

test("bound private storage and keep every shared folder small enough to revoke atomically", async () => {
  const {docs, share, move, change} = fixture();
  const {folders, assignments} = docs.get(organization);
  for (let i = 2; i < 100; i++) folders[`f${i}`] = primary;
  await assert.rejects(change({action: "create", name: "Too many"}), /limit/u);
  for (let i = 1; i < 2000; i++) assignments[`p${i}`] = "a";
  await assert.rejects(move("q", "a"), /limit/u);
  await assert.rejects(share([alpha]), /450/u);
  for (let i = 450; i < 2000; i++) delete assignments[`p${i}`];
  for (let i = 1; i < 450; i++) docs.set(project(`p${i}`), {ownerUid: "owner"});
  await share([alpha]);
  await assert.rejects(move("q", "a"), /450/u);
  await share([]);
  assert.deepEqual(docs.get(project("p449")), {ownerUid: "owner"});
});
