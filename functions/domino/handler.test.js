/* eslint-disable max-len, require-jsdoc */
import {test} from "node:test";
import assert from "node:assert/strict";
import {createDominoHandler} from "./handler.js";
import {getAnnualPlannerPageAccess_} from "../team-permissions.js";

function fixture(claims = {}) {
  const data = new Map();
  const snapshot = (path) => ({exists: data.has(path), data: () => data.get(path)});
  const ref = (path) => ({path, get: async () => snapshot(path)});
  const collection = (path) => ({
    doc: (id) => ref(`${path}/${id}`),
    get: async () => ({docs: [...data.entries()].filter(([key]) =>
      key.startsWith(path + "/") && !key.slice(path.length + 1).includes("/"))
        .map(([key, value]) => ({id: key.slice(path.length + 1), data: () => value}))}),
  });
  let queue = Promise.resolve();
  const firestore = {collection, doc: ref, runTransaction: (callback) => {
    const work = queue.then(async () => {
      const writes = [];
      const result = await callback({get: async (r) => snapshot(r.path),
        set: (r, value) => writes.push([r.path, value])});
      writes.forEach(([path, value]) => data.set(path, value));
      return result;
    });
    queue = work.catch(() => {});
    return work;
  }};
  const handler = createDominoHandler({firestore,
    verifyToken: async (token) => {
      if (token === "bad") throw new Error("bad token");
      return {uid: token, ...claims[token]};
    },
    permissionFor: getAnnualPlannerPageAccess_,
    serverTimestamp: () => "server-time",
  });
  const call = async (method, body, token) => {
    const response = {headers: {}, set(key, value) {
      this.headers[key] = value; return this;
    },
    status(status) {
      this.statusCode = status; return this;
    },
    json(result) {
      this.body = result; return this;
    }};
    await handler({method, body, get: () => token ? `Bearer ${token}` : ""}, response);
    return response;
  };
  const user = (uid, permission, active = true, profile = {}) => data.set(`centralAdmin/root/users/${uid}`,
      {active, pageAccess: {planner: permission}, ...profile});
  return {data, call, user};
}

function assertActivity(record, expected) {
  assert.ok(Array.isArray(record.activity));
  assert.deepEqual(record.activity.map(({revision, actor}) => [revision, actor]), expected);
  for (const item of record.activity) {
    assert.deepEqual(Object.keys(item).sort(), ["actor", "at", "changes", "revision"]);
    assert.equal(new Date(item.at).toISOString(), item.at);
    assert.ok(Array.isArray(item.changes) && item.changes.length > 0);
    assert.ok(item.changes.every((change) => typeof change === "string" && change.trim()));
  }
  return record.activity;
}

test("public output contains published calendars only and no private metadata", async () => {
  const f = fixture();
  f.data.set("centralDominoYears/2027", {revision: 3, published: {title: "Published"},
    draft: {title: "Private"}, updatedByUid: "secret"});
  f.data.set("centralDominoYears/2028", {revision: 1, draft: {title: "Draft"}});
  const result = await f.call("GET");
  assert.equal(result.statusCode, 200);
  assert.equal(result.headers["Cache-Control"], "no-store");
  assert.deepEqual(result.body, {years: [{year: 2027, published: {title: "Published"}}]});
});

test("workspace requires an active Planner contributor and marks publishers", async () => {
  const f = fixture();
  f.user("viewer", "view");
  f.data.set("centralAdmin/root/users/override", {active: true,
    pageAccess: {annualPlanner: "none", planner: "admin"}});
  f.data.set("centralAdmin/root/users/independent", {active: true,
    pageAccess: {annualPlanner: "edit", planner: "none"}});
  assert.equal((await f.call("POST", {action: "workspace"}, "independent")).body.canPublish, true);
  f.user("inactive", "admin", false);
  f.user("proposer", "propose");
  f.user("editor", "edit");
  assert.equal((await f.call("POST", {action: "workspace"})).statusCode, 401);
  assert.equal((await f.call("POST", {action: "workspace"}, "bad")).statusCode, 401);
  for (const uid of ["viewer", "inactive", "missing", "override"]) {
    assert.equal((await f.call("POST", {action: "workspace"}, uid)).statusCode, 403);
  }
  assert.equal((await f.call("POST", {action: "workspace"}, "proposer")).body.canPublish, false);
  assert.equal((await f.call("POST", {action: "workspace"}, "editor")).body.canPublish, true);
});

test("discard retains a revision tombstone and conflicts serialize", async () => {
  const f = fixture();
  f.user("editor", "edit");
  const body = {action: "discard", year: 2028, revision: 0};
  const results = await Promise.all([f.call("POST", body, "editor"), f.call("POST", body, "editor")]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
  assert.deepEqual(f.data.get("centralDominoYears/2028"), {revision: 1, published: null,
    draft: null, updatedAt: "server-time", updatedByUid: "editor"});
  assert.equal((await f.call("GET")).body.years.length, 0);
});

test("rejects malformed requests and unsupported methods", async () => {
  const f = fixture();
  f.user("editor", "edit");
  assert.equal((await f.call("DELETE")).statusCode, 405);
  for (const body of [{action: "discard", year: 2026, revision: 0},
    {action: "discard", year: 2027, revision: -1}, {action: "bogus", year: 2027, revision: 0}]) {
    assert.equal((await f.call("POST", body, "editor")).statusCode, 400);
  }
});

test("contributors save drafts; only publishers can publish, and discard preserves publication", async () => {
  const f = fixture();
  f.user("proposer", "propose");
  f.user("editor", "edit");
  const calendar = {year: 2027, entries: [{id: "one", title: "Sunday", kind: "domino",
    start: "2027-01-03", end: "", parentId: "", notes: ""}], schedule: []};
  const save = {action: "save", year: 2027, revision: 0, calendar};
  let result = await f.call("POST", save, "proposer");
  assert.equal(result.statusCode, 200);
  const activity = assertActivity(result.body.record, [[1, "proposer"]]);
  assert.deepEqual(result.body.record, {year: 2027, revision: 1, published: null, draft: calendar, activity});
  assert.deepEqual((await f.call("GET")).body.years, []);
  result = await f.call("POST", {...save, action: "publish", revision: 1}, "proposer");
  assert.equal(result.statusCode, 403);
  result = await f.call("POST", {...save, action: "publish", revision: 1}, "editor");
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body.record, {year: 2027, revision: 2, published: calendar, draft: null});
  result = await f.call("POST", {...save, revision: 2}, "proposer");
  assert.equal(result.statusCode, 200);
  result = await f.call("POST", {action: "discard", year: 2027, revision: 3}, "proposer");
  assert.deepEqual(result.body.record, {year: 2027, revision: 4, published: calendar, draft: null});
  assert.equal((await f.call("POST", {...save, revision: 4, calendar: {}}, "editor")).statusCode, 400);
});

const entry = {id: "one", title: "Sunday", kind: "domino",
  start: "2027-01-03", end: "", parentId: "", notes: ""};
const calendar = {year: 2027, entries: [entry], schedule: []};
const step = (changes) => ({entries: [[0, 1, {...entry, ...changes}]], schedule: []});
const history = {undo: [step({notes: "Private old note"})], redo: [step({title: "Unapplied brunch"})]};
const save = {action: "save", year: 2027, revision: 0, calendar, history};

test("activity uses trusted identities, time and actual edits, ignoring supplied activity and stale writes", async () => {
  const f = fixture({proposer: {name: "Token name", email: "token@example.org"},
    editor: {name: "Jordan Lee", email: "editor@example.org"}});
  f.user("proposer", "propose", true, {displayName: "Casey Morgan"});
  f.user("editor", "edit");
  const fake = {revision: 99, actor: "Forged actor", at: "2001-01-01T00:00:00.000Z",
    changes: ["Forged change"]};
  const before = Date.now();
  const first = await f.call("POST", {...save, activity: [fake]}, "proposer");
  assert.equal(first.statusCode, 200);
  const [initial] = assertActivity(first.body.record, [[1, "Casey Morgan"]]);
  assert.ok(Date.parse(initial.at) >= before && Date.parse(initial.at) <= Date.now());
  const revised = {...calendar, entries: [{...entry, title: "Family weekend"}]};
  const edit = {...save, calendar: revised, revision: 1, activity: [{...fake, revision: 1}]};
  const second = await f.call("POST", edit, "editor");
  assert.equal(second.statusCode, 200);
  const activity = assertActivity(second.body.record, [[2, "Jordan Lee"], [1, "Casey Morgan"]]);
  assert.deepEqual(activity[1], initial);
  assert.equal(activity[0].changes.length, 1);
  assert.match(activity[0].changes[0], /Sunday.*Family weekend/);
  assert.doesNotMatch(JSON.stringify(activity), /Forged|Private old note|Unapplied brunch/);
  assert.equal((await f.call("POST", edit, "proposer")).statusCode, 409);
  const workspace = await f.call("POST", {action: "workspace"}, "proposer");
  assert.deepEqual(workspace.body.years[0].activity, activity);
  assert.deepEqual((await f.call("GET")).body, {years: []});
});

test("an authenticated email identifies activity when the editor has no name", async () => {
  const f = fixture({editor: {email: "editor@example.org"}});
  f.user("editor", "edit");
  const result = await f.call("POST", save, "editor");
  assert.equal(result.statusCode, 200);
  assertActivity(result.body.record, [[1, "editor@example.org"]]);
});

test("shared undo and redo are visible only to contributors and follow the draft revision", async () => {
  const f = fixture();
  f.user("viewer", "view");
  f.user("proposer", "propose");
  f.user("editor", "edit");
  const published = {...calendar, entries: [{...entry, title: "Published"}]};
  f.data.set("centralDominoYears/2027", {revision: 1, published});
  const write = {...save, revision: 1};
  const result = await f.call("POST", write, "proposer");
  assert.equal(result.statusCode, 200);
  const activity = assertActivity(result.body.record, [[2, "proposer"]]);
  const expected = {year: 2027, revision: 2, published, draft: calendar, history, activity};
  assert.deepEqual(result.body.record, expected);
  assert.deepEqual((await f.call("GET")).body, {years: [{year: 2027, published}]});
  assert.equal((await f.call("POST", {action: "workspace"}, "viewer")).statusCode, 403);
  assert.equal((await f.call("POST", {...save, revision: 2}, "viewer")).statusCode, 403);
  const stale = {...write, history: {undo: [], redo: [step({title: "Stale edit"})]}};
  assert.equal((await f.call("POST", stale, "editor")).statusCode, 409);
  const workspace = await f.call("POST", {action: "workspace"}, "editor");
  assert.deepEqual(workspace.body.years, [expected]);
});

test("publishing, discarding and saving without history clear both stacks", async () => {
  for (const action of ["publish", "discard", "save"]) {
    const f = fixture();
    f.user("editor", "edit");
    const initial = await f.call("POST", save, "editor");
    assert.deepEqual(initial.body.record.history, history);
    const next = {action, year: 2027, revision: 1};
    if (action !== "discard") next.calendar = calendar;
    const result = await f.call("POST", next, "editor");
    assert.equal(result.statusCode, 200, action);
    const expected = {year: 2027, revision: 2, published: action === "publish" ? calendar : null,
      draft: action === "save" ? calendar : null};
    if (action === "save") {
      expected.activity = assertActivity(result.body.record, [[2, "editor"], [1, "editor"]]);
      assert.deepEqual(expected.activity[1], initial.body.record.activity[0]);
    } else {
      assert.equal(Object.hasOwn(f.data.get("centralDominoYears/2027"), "activity"), false, action);
    }
    assert.deepEqual(result.body.record, expected, action);
    const workspace = await f.call("POST", {action: "workspace"}, "editor");
    assert.deepEqual(workspace.body.years, [expected], action);
    assert.equal(Object.hasOwn(f.data.get("centralDominoYears/2027"), "history"), false, action);
  }
});

test("each history stack replays in order starting from the current calendar", async () => {
  const f = fixture();
  f.user("editor", "edit");
  const add = {entries: [[1, 0, {...entry, id: "two"}]], schedule: []};
  const remove = {entries: [[1, 1]], schedule: []};
  const clear = {entries: [[0, 1]], schedule: []};
  const invalid = {undo: [clear, step({title: "Missing entry"})], redo: []};
  assert.equal((await f.call("POST", {...save, history: invalid}, "editor")).statusCode, 400);
  const valid = {undo: [add, remove, clear], redo: [step({title: "Revised"})]};
  const result = await f.call("POST", {...save, history: valid}, "editor");
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body.record.history, valid);
});

test("save rejects malformed history and invalid reconstructed calendars in either direction", async () => {
  const f = fixture();
  f.user("editor", "edit");
  const badRow = {id: "plan", title: "Meeting", event: "Sunday",
    start: entry.start, end: "", entryId: "missing"};
  const invalid = [
    {undo: []},
    {undo: [], redo: "invalid"},
    {undo: [step({})], redo: []},
    {undo: [{entries: [[0, 1, "missing"]], schedule: []}], redo: []},
    {undo: [{entries: [[-1, 1]], schedule: []}], redo: []},
    {undo: [], redo: [{entries: [], schedule: [[0, 0, badRow]]}]},
    {undo: [step({start: "2028-01-02"})], redo: []},
    {undo: [], redo: [step({title: ""})]},
    {undo: [step({notes: "x".repeat(1001)})], redo: history.redo},
  ];
  for (const [index, candidate] of invalid.entries()) {
    const result = await f.call("POST", {...save, history: candidate}, "editor");
    assert.equal(result.statusCode, 400, "invalid history " + index);
  }
  assert.equal(f.data.has("centralDominoYears/2027"), false);
});

test("history limits count undo and redo together and measure UTF-8 bytes", async () => {
  const f = fixture();
  f.user("editor", "edit");
  const steps = (prefix, notes = "") => Array.from({length: 25}, (_, i) =>
    step({title: prefix + i, notes}));
  const full = {undo: steps("Undo "), redo: steps("Redo ")};
  const tooMany = {...full, redo: [...full.redo, step({title: "51st edit"})]};
  const notes = "界".repeat(1000);
  const tooLarge = {undo: steps("U".repeat(100), notes), redo: steps("R".repeat(100), notes)};
  assert.ok(JSON.stringify(tooLarge).length < 160000);
  assert.ok(Buffer.byteLength(JSON.stringify(tooLarge)) > 160000);
  for (const candidate of [tooMany, tooLarge]) {
    assert.equal((await f.call("POST", {...save, history: candidate}, "editor")).statusCode, 400);
  }
  const result = await f.call("POST", {...save, history: full}, "editor");
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body.record.history, full);
});
