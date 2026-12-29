/* eslint-disable max-len, require-jsdoc */
import {test} from "node:test";
import assert from "node:assert/strict";
import {createDominoHandler} from "./handler.js";
import {restoreStep} from "./history.js";
import {getAnnualPlannerPageAccess_} from "../team-permissions.js";

function fixture(claims = {}) {
  const data = new Map();
  let mutations = 0;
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
        set: (r, value) => writes.push(() => data.set(r.path, value)),
        delete: (r) => writes.push(() => data.delete(r.path))});
      writes.forEach((write) => write());
      mutations += writes.length;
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
  return {data, call, user, mutationCount: () => mutations};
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
      expected.versions = [1];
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

const archivePath = "centralDominoYears/2027/history/versions";
const older = {...calendar, entries: [{...entry, title: "Retreat", notes: "Archived details"}],
  schedule: [{id: "prep", event: "Retreat", title: "Prepare room", start: entry.start,
    end: "", entryId: entry.id}]};
const current = {...calendar, entries: [{...entry, title: "Conference"}]};
const version = {action: "version", year: 2027, revision: 4, targetRevision: 2};
const restore = {...version, action: "restore"};

async function savedVersions() {
  const f = fixture();
  f.user("proposer", "propose");
  f.user("editor", "edit");
  f.user("viewer", "view");
  f.user("inactive", "admin", false);
  const publish = {action: "publish", year: 2027, revision: 0, calendar};
  assert.equal((await f.call("POST", publish, "editor")).statusCode, 200);
  const first = await f.call("POST", {...save, revision: 1, calendar: older, history: undefined}, "editor");
  assert.equal(first.statusCode, 200);
  assert.equal(Object.hasOwn(first.body.record, "versions"), false);
  const second = await f.call("POST", {...save, revision: 2}, "proposer");
  assert.equal(second.statusCode, 200);
  assert.deepEqual(second.body.record.versions, [2]);
  const third = await f.call("POST", {...save, revision: 3, calendar: current}, "editor");
  assert.equal(third.statusCode, 200);
  assert.deepEqual(third.body.record.versions, [3, 2]);
  assert.ok(f.data.has(archivePath));
  return f;
}

test("contributors can preview exact saved versions without writes or exposing archived calendars", async () => {
  const f = await savedVersions();
  const before = f.mutationCount();
  const preview = await f.call("POST", version, "proposer");
  assert.equal(preview.statusCode, 200);
  assert.deepEqual(preview.body, {calendar: older});
  assert.deepEqual((await f.call("POST", {...version, targetRevision: 3}, "editor")).body, {calendar});
  const workspace = await f.call("POST", {action: "workspace"}, "proposer");
  const {activity, ...record} = workspace.body.years[0];
  assert.ok(activity.length);
  assert.deepEqual(record, {year: 2027, revision: 4, published: calendar, draft: current,
    history, versions: [3, 2]});
  assert.doesNotMatch(JSON.stringify(workspace.body), /Archived details/);
  assert.deepEqual((await f.call("GET")).body, {years: [{year: 2027, published: calendar}]});
  assert.equal(f.mutationCount(), before);
});

test("preview and restore reject unauthorized, stale and unavailable selections without writes", async () => {
  const f = await savedVersions();
  const before = f.mutationCount();
  for (const request of [version, restore]) {
    assert.equal((await f.call("POST", request)).statusCode, 401);
    for (const uid of ["viewer", "inactive", "missing"]) {
      assert.equal((await f.call("POST", request, uid)).statusCode, 403);
    }
    assert.equal((await f.call("POST", {...request, revision: 3}, "editor")).statusCode, 409);
    for (const targetRevision of [undefined, -1, 0, "2", 2.5, 1, 4, 99]) {
      const result = await f.call("POST", {...request, targetRevision}, "editor");
      assert.ok([400, 404].includes(result.statusCode), request.action + " target " + targetRevision);
    }
  }
  assert.equal(f.mutationCount(), before);
});

test("restore uses the archive, preserves the publication and retains prior versions across a branch", async () => {
  const f = await savedVersions();
  const result = await f.call("POST", {...restore, calendar: {}, history: {redo: ["bogus"]}}, "proposer");
  assert.equal(result.statusCode, 200);
  const {record} = result.body;
  assert.equal(record.revision, 5);
  assert.deepEqual(record.versions, [4, 3, 2]);
  assert.deepEqual(record.draft, older);
  assert.deepEqual(record.published, calendar);
  assert.deepEqual(record.history.redo, []);
  assert.deepEqual(restoreStep(record.draft, record.history.undo[0]), current);
  assertActivity(record, [[5, "proposer"], [4, "editor"], [3, "proposer"], [2, "editor"]]);
  assert.match(record.activity[0].changes[0], /Restored.*\b2\b/);
  assert.deepEqual((await f.call("POST", {action: "workspace"}, "editor")).body.years, [record]);
  const branch = {...calendar, entries: [{...entry, title: "New branch"}]};
  const next = await f.call("POST", {...save, revision: 5, calendar: branch}, "editor");
  assert.equal(next.statusCode, 200);
  assert.deepEqual(next.body.record.versions, [5, 4, 3, 2]);
  for (const [targetRevision, expected] of [[2, older], [3, calendar], [4, current], [5, older]]) {
    const preview = await f.call("POST", {...version, revision: 6, targetRevision}, "proposer");
    assert.deepEqual(preview.body, {calendar: expected});
  }
});

test("competing restores commit one revision and archive the former draft once", async () => {
  const f = await savedVersions();
  const race = await Promise.all([f.call("POST", restore, "proposer"),
    f.call("POST", {...restore, targetRevision: 3}, "editor")]);
  assert.deepEqual(race.map((result) => result.statusCode).sort(), [200, 409]);
  const winner = race.findIndex((result) => result.statusCode === 200);
  const {record} = race[winner].body;
  assert.deepEqual(record.draft, [older, calendar][winner]);
  assert.deepEqual(record.versions, [4, 3, 2]);
  assert.equal(record.revision, 5);
  assert.deepEqual((await f.call("POST", {action: "workspace"}, "editor")).body.years, [record]);
  const preview = await f.call("POST", {...version, revision: 5, targetRevision: 4}, "editor");
  assert.deepEqual(preview.body, {calendar: current});
});

const namedPath = (revision) => "centralDominoYears/2027/namedVersions/" + revision;
const nameVersion = {...version, action: "nameVersion", name: "Team review"};

test("publishing and discarding delete archived and named versions and start the next draft without them", async () => {
  for (const action of ["publish", "discard"]) {
    const f = await savedVersions();
    for (const targetRevision of [2, 4]) {
      const request = {...nameVersion, targetRevision, name: "Milestone " + targetRevision};
      assert.equal((await f.call("POST", request, "proposer")).statusCode, 200);
      assert.ok(f.data.has(namedPath(targetRevision)));
    }
    const body = {action, year: 2027, revision: 4};
    if (action === "publish") body.calendar = current;
    const result = await f.call("POST", body, "editor");
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body.record, {year: 2027, revision: 5, draft: null,
      published: action === "publish" ? current : calendar});
    assert.equal(f.data.has(archivePath), false);
    assert.equal(f.data.has(namedPath(2)), false);
    assert.equal(f.data.has(namedPath(4)), false);
    const next = await f.call("POST", {...save, revision: 5}, "proposer");
    assert.equal(next.statusCode, 200);
    assert.equal(Object.hasOwn(next.body.record, "versions"), false);
    assert.equal(Object.hasOwn(next.body.record, "namedVersions"), false);
    for (const request of [version, restore]) {
      const unavailable = await f.call("POST", {...request, revision: 6}, "editor");
      assert.ok([400, 404].includes(unavailable.statusCode));
    }
  }
});

test("naming current and past saves changes only private metadata and uses the original snapshot", async () => {
  const f = await savedVersions();
  const before = (await f.call("POST", {action: "workspace"}, "editor")).body.years[0];
  const fake = {revision: 99, name: "Injected", actor: "Other editor", calendar};
  const request = {...nameVersion, expectedName: null, name: "  Team review  ",
    calendar, snapshot: calendar, namedVersions: [fake], actor: fake.actor};
  const named = await f.call("POST", request, "proposer");
  assert.equal(named.statusCode, 200);
  const {namedVersions, ...after} = named.body.record;
  assert.deepEqual(after, before);
  assert.equal(namedVersions.length, 1);
  const original = before.activity.find((item) => item.revision === 2);
  assert.equal(namedVersions[0].name, "Team review");
  assert.equal(namedVersions[0].revision, 2);
  assert.equal(namedVersions[0].actor, original.actor);
  assert.equal(namedVersions[0].at, original.at);
  assert.doesNotMatch(JSON.stringify(namedVersions), /Archived details|Injected|Other editor/);
  assert.ok(f.data.has(namedPath(2)));
  const currentName = {...nameVersion, targetRevision: 4, name: "Latest plan"};
  const second = await f.call("POST", currentName, "editor");
  assert.equal(second.statusCode, 200);
  assert.ok(f.data.has(namedPath(4)));
  assert.deepEqual(second.body.record.namedVersions.map((item) => item.revision).sort(), [2, 4]);
  const workspace = await f.call("POST", {action: "workspace"}, "proposer");
  assert.deepEqual(workspace.body.years, [second.body.record]);
  assert.doesNotMatch(JSON.stringify(workspace.body), /Archived details/);
  assert.deepEqual((await f.call("GET")).body, {years: [{year: 2027, published: calendar}]});
});

test("invalid names, unavailable targets and unauthorized requests never write snapshots", async () => {
  const f = await savedVersions();
  const before = f.mutationCount();
  assert.equal((await f.call("POST", nameVersion)).statusCode, 401);
  for (const uid of ["viewer", "inactive", "missing"]) {
    assert.equal((await f.call("POST", nameVersion, uid)).statusCode, 403);
  }
  assert.equal((await f.call("POST", {...nameVersion, revision: 3}, "editor")).statusCode, 409);
  for (const name of [undefined, "", "  ", 12, {}, "x".repeat(81)]) {
    assert.equal((await f.call("POST", {...nameVersion, name}, "editor")).statusCode, 400);
  }
  for (const targetRevision of [undefined, -1, 0, 1, "2", 2.5, 5]) {
    assert.equal((await f.call("POST", {...nameVersion, targetRevision}, "editor")).statusCode, 400);
  }
  assert.equal(f.mutationCount(), before);
  const valid = {...nameVersion, name: "A".repeat(80)};
  assert.equal((await f.call("POST", valid, "editor")).statusCode, 200);
  const duplicate = {...nameVersion, targetRevision: 4, name: "  " + "a".repeat(80) + "  "};
  assert.equal((await f.call("POST", duplicate, "proposer")).statusCode, 400);
  assert.equal(f.data.has(namedPath(4)), false);
});

test("concurrent renames and removals require the current name even at the same draft revision", async () => {
  const f = await savedVersions();
  assert.equal((await f.call("POST", nameVersion, "editor")).statusCode, 200);
  const rename = {...nameVersion, expectedName: nameVersion.name};
  const race = await Promise.all([f.call("POST", {...rename, name: "First"}, "proposer"),
    f.call("POST", {...rename, name: "Second"}, "editor")]);
  assert.deepEqual(race.map((result) => result.statusCode).sort(), [200, 409]);
  const winner = race.findIndex((result) => result.statusCode === 200);
  const winningName = ["First", "Second"][winner];
  const record = race[winner].body.record;
  assert.equal(record.revision, 4);
  assert.equal(record.namedVersions[0].name, winningName);
  const before = f.mutationCount();
  for (const expectedName of [undefined, null, nameVersion.name]) {
    for (const name of ["Replacement", null]) {
      const stale = {...nameVersion, name, expectedName};
      assert.equal((await f.call("POST", stale, "proposer")).statusCode, 409);
    }
  }
  assert.equal(f.mutationCount(), before);
  const remove = {...nameVersion, expectedName: winningName, name: null};
  const removed = await f.call("POST", remove, "editor");
  assert.equal(removed.statusCode, 200);
  assert.equal(removed.body.record.revision, 4);
  assert.equal(Object.hasOwn(removed.body.record, "namedVersions"), false);
  assert.equal(f.data.has(namedPath(2)), false);
  assert.deepEqual((await f.call("POST", version, "editor")).body, {calendar: older});
});

test("a named version survives archive expiry, rename, preview and restore without trusting client data", async () => {
  const f = await savedVersions();
  const named = await f.call("POST", {...nameVersion, calendar: current, snapshot: current}, "proposer");
  assert.equal(named.statusCode, 200);
  const fake = [{revision: 3, name: "Injected", calendar}];
  let record = named.body.record;
  for (let revision = 4; revision < 55; revision++) {
    const draft = {...calendar, entries: [{...entry, title: "Update " + revision}]};
    const update = {...save, revision, calendar: draft, namedVersions: fake};
    const saved = await f.call("POST", update, "editor");
    assert.equal(saved.statusCode, 200);
    record = saved.body.record;
    assert.deepEqual(record.namedVersions, named.body.record.namedVersions);
  }
  assert.equal(record.versions.includes(2), false);
  assert.equal(record.versions.includes(3), false);
  const expired = {...nameVersion, revision: 55, targetRevision: 3, name: "Expired"};
  assert.equal((await f.call("POST", expired, "editor")).statusCode, 400);
  const rename = {...nameVersion, revision: 55, expectedName: nameVersion.name, name: "Approved"};
  const renamed = await f.call("POST", rename, "editor");
  assert.equal(renamed.statusCode, 200);
  assert.equal(renamed.body.record.namedVersions[0].name, "Approved");
  const preview = await f.call("POST", {...version, revision: 55}, "proposer");
  assert.deepEqual(preview.body, {calendar: older});
  const result = await f.call("POST", {...restore, revision: 55, namedVersions: fake, calendar}, "proposer");
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.record.revision, 56);
  assert.deepEqual(result.body.record.draft, older);
  assert.deepEqual(result.body.record.namedVersions, renamed.body.record.namedVersions);
  assert.deepEqual(result.body.record.published, calendar);
});

test("twenty named versions fit and removing one frees a slot", async () => {
  const f = await savedVersions();
  for (let revision = 4; revision < 22; revision++) {
    assert.equal((await f.call("POST", {...save, revision}, "editor")).statusCode, 200);
  }
  const request = (targetRevision) => ({...nameVersion, revision: 22, targetRevision, name: "Save " + targetRevision});
  for (let revision = 2; revision <= 21; revision++) {
    assert.equal((await f.call("POST", request(revision), "editor")).statusCode, 200);
  }
  assert.equal((await f.call("POST", request(22), "proposer")).statusCode, 400);
  assert.equal(f.data.has(namedPath(22)), false);
  const remove = {...request(2), name: null, expectedName: "Save 2"};
  assert.equal((await f.call("POST", remove, "editor")).statusCode, 200);
  const replacement = await f.call("POST", request(22), "proposer");
  assert.equal(replacement.statusCode, 200);
  assert.equal(replacement.body.record.namedVersions.length, 20);
});
