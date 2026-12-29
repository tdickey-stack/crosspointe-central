/* eslint-disable max-len, require-jsdoc */
import {test} from "node:test";
import assert from "node:assert/strict";
import {createDominoHandler} from "./handler.js";
import {getAnnualPlannerPageAccess_} from "../team-permissions.js";

function fixture() {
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
      return {uid: token};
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
  const user = (uid, permission, active = true) => data.set(`centralAdmin/root/users/${uid}`,
      {active, pageAccess: {planner: permission}});
  return {data, call, user};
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
  assert.deepEqual(result.body.record, {year: 2027, revision: 1, published: null, draft: calendar});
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
