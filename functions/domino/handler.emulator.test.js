/* eslint-disable require-jsdoc, max-len */
import assert from "node:assert/strict";
import test from "node:test";
import {initializeApp, deleteApp} from "firebase-admin/app";
import {getFirestore, FieldValue} from "firebase-admin/firestore";
import {assertFails, initializeTestEnvironment} from "@firebase/rules-unit-testing";
import {doc, getDoc, setDoc} from "firebase/firestore";
import {createDominoHandler} from "./handler.js";
import {getAnnualPlannerPageAccess_} from "../team-permissions.js";

const endpoint = process.env.FIRESTORE_EMULATOR_HOST || "";
test("Domino access and concurrent writes use Firestore transactions", {skip: !endpoint}, async () => {
  const projectId = process.env.GCLOUD_PROJECT || "demo-central-domino";
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(endpoint) || !projectId.startsWith("demo-")) {
    throw new Error("Use a loopback emulator and demo project.");
  }
  const [host, port] = endpoint.split(":");
  const app = initializeApp({projectId}, "domino-emulator-" + Date.now());
  const db = getFirestore(app);
  const environment = await initializeTestEnvironment({projectId, firestore: {host, port: Number(port)}});
  const userRef = (uid) => db.doc("centralAdmin/root/users/" + uid);
  const year = 2198;
  const yearRef = db.doc("centralDominoYears/" + year);
  const archiveRef = db.doc(yearRef.path + "/history/versions");
  const namedRef = db.doc(yearRef.path + "/namedVersions/3");
  const currentRef = db.doc(yearRef.path + "/namedVersions/9");
  const calendar = {year, entries: [{id: "one", title: "Sunday", kind: "domino",
    start: "2198-01-03", end: "", parentId: "", notes: ""}], schedule: []};
  const handler = createDominoHandler({firestore: db, verifyToken: async (uid) => ({uid}),
    permissionFor: getAnnualPlannerPageAccess_, serverTimestamp: () => FieldValue.serverTimestamp()});
  const call = async (method, body, uid) => {
    const response = {set() {
      return this;
    }, status(value) {
      this.statusCode = value; return this;
    },
    json(value) {
      this.body = value; return this;
    }};
    await handler({method, body, get: () => uid ? "Bearer " + uid : ""}, response);
    return response;
  };
  const users = ["domino-proposer", "domino-editor", "domino-viewer", "domino-inactive"];
  const names = ["Casey Morgan", "Jordan Lee"];
  try {
    await Promise.all([
      userRef(users[0]).set({active: true, displayName: names[0], pageAccess: {planner: "propose"}}),
      userRef(users[1]).set({active: true, displayName: names[1], pageAccess: {planner: "edit"}}),
      userRef(users[2]).set({active: true, pageAccess: {planner: "view"}}),
      userRef(users[3]).set({active: false, pageAccess: {planner: "admin"}}),
      yearRef.delete(), archiveRef.delete(), namedRef.delete(), currentRef.delete(),
    ]);
    for (const uid of users.slice(2)) {
      assert.equal((await call("POST", {action: "workspace"}, uid)).statusCode, 403);
    }
    const step = (title) => ({entries: [[0, 1, {...calendar.entries[0], title}]], schedule: []});
    const history = {undo: [step("Old title")], redo: [step("Future title")]};
    const fake = {revision: 99, actor: "Forged actor", at: "2001-01-01T00:00:00.000Z",
      changes: ["Forged change"]};
    const write = {action: "save", year, revision: 0, calendar, history, activity: [fake]};
    const competing = {...write, history: {undo: [step("Other editor")], redo: []}};
    const workspaceYear = async (uid) => {
      const workspace = await call("POST", {action: "workspace"}, uid);
      assert.equal(workspace.statusCode, 200);
      return workspace.body.years.find((record) => record.year === year);
    };
    const race = await Promise.all([call("POST", write, users[0]), call("POST", competing, users[1])]);
    assert.deepEqual(race.map((result) => result.statusCode).sort(), [200, 409]);
    const winner = race.findIndex((result) => result.statusCode === 200);
    const winningHistory = [write, competing][winner].history;
    assert.deepEqual(race[winner].body.record.history, winningHistory);
    const activity = race[winner].body.record.activity;
    assert.equal(activity.length, 1);
    assert.equal(activity[0].actor, names[winner]);
    assert.equal(activity[0].revision, 1);
    assert.doesNotMatch(JSON.stringify(activity), /Forged/);
    const shared = await workspaceYear(users[1 - winner]);
    assert.deepEqual(shared.history, winningHistory);
    assert.deepEqual(shared.activity, activity);
    assert.equal((await yearRef.get()).get("revision"), 1);
    assert.deepEqual((await call("GET")).body.years, []);
    const publish = {action: "publish", year, revision: 1, calendar};
    assert.equal((await call("POST", publish, users[0])).statusCode, 403);
    assert.deepEqual(await workspaceYear(users[0]), shared);
    assert.equal((await call("POST", publish, users[1])).statusCode, 200);
    assert.deepEqual(await workspaceYear(users[0]), {year, revision: 2, published: calendar, draft: null});
    assert.equal((await call("POST", {...write, revision: 2}, users[0])).statusCode, 200);
    const reopened = await workspaceYear(users[1]);
    assert.deepEqual(reopened.history, history);
    assert.deepEqual(reopened.activity.map(({actor, revision}) => [actor, revision]), [[names[0], 3]]);
    assert.deepEqual((await call("GET")).body.years, [{year, published: calendar}]);
    const stored = (await yearRef.get()).data();
    assert.equal(stored.revision, 3);
    assert.equal(stored.updatedByUid, users[0]);
    assert.ok(stored.updatedAt);
    const edited = {...calendar, entries: [{...calendar.entries[0], title: "Changed title"}]};
    const edit = {...write, revision: 3, calendar: edited};
    const saved = await call("POST", edit, users[1]);
    assert.equal(saved.statusCode, 200);
    assert.deepEqual(saved.body.record.versions, [3]);
    assert.equal((await archiveRef.get()).exists, true);
    const nameVersion = {action: "nameVersion", year, revision: 4, targetRevision: 3, name: "Staff review"};
    for (const uid of users.slice(2)) {
      assert.equal((await call("POST", nameVersion, uid)).statusCode, 403);
    }
    const named = await call("POST", {...nameVersion, calendar: edited}, users[1]);
    assert.equal(named.statusCode, 200);
    const {namedVersions, ...unchanged} = named.body.record;
    assert.deepEqual(unchanged, saved.body.record);
    assert.equal(namedVersions[0].actor, names[0]);
    assert.equal((await namedRef.get()).exists, true);
    for (const context of [environment.unauthenticatedContext(), environment.authenticatedContext(users[1])]) {
      const client = context.firestore();
      for (const ref of [yearRef, archiveRef, namedRef]) {
        await assertFails(getDoc(doc(client, ref.path)));
        await assertFails(setDoc(doc(client, ref.path), {}));
      }
    }
    const rename = {...nameVersion, expectedName: "Staff review"};
    const renames = await Promise.all([call("POST", {...rename, name: "First choice"}, users[0]),
      call("POST", {...rename, name: "Second choice"}, users[1])]);
    assert.deepEqual(renames.map((result) => result.statusCode).sort(), [200, 409]);
    const renamed = renames.find((result) => result.statusCode === 200).body.record;
    assert.equal(renamed.revision, 4);
    assert.equal((await call("POST", {...rename, name: null}, users[0])).statusCode, 409);
    const preview = {action: "version", year, revision: 4, targetRevision: 3};
    const restore = {...preview, action: "restore"};
    for (const request of [preview, restore]) {
      for (const uid of users.slice(2)) {
        assert.equal((await call("POST", request, uid)).statusCode, 403);
      }
    }
    assert.deepEqual((await call("POST", preview, users[0])).body, {calendar});
    assert.deepEqual(await workspaceYear(users[0]), renamed);
    const branch = {...calendar, entries: [{...calendar.entries[0], title: "Concurrent change"}]};
    const writes = await Promise.all([call("POST", restore, users[0]),
      call("POST", {...write, revision: 4, calendar: branch}, users[1])]);
    assert.deepEqual(writes.map((result) => result.statusCode).sort(), [200, 409]);
    const latest = await workspaceYear(users[0]);
    assert.equal(latest.revision, 5);
    assert.deepEqual(latest.versions, [4, 3]);
    assert.deepEqual(latest.namedVersions, renamed.namedVersions);
    assert.deepEqual(latest.draft, writes[0].statusCode === 200 ? calendar : branch);
    assert.equal((await call("POST", preview, users[1])).statusCode, 409);
    assert.equal((await call("POST", restore, users[1])).statusCode, 409);
    const previous = {...preview, revision: 5, targetRevision: 4};
    assert.deepEqual((await call("POST", previous, users[1])).body, {calendar: edited});
    const restored = await call("POST", {...previous, action: "restore"}, users[0]);
    assert.equal(restored.statusCode, 200);
    assert.deepEqual(restored.body.record.draft, edited);
    assert.deepEqual(restored.body.record.versions, [5, 4, 3]);
    assert.deepEqual(restored.body.record.namedVersions, renamed.namedVersions);
    assert.deepEqual((await call("GET")).body.years, [{year, published: calendar}]);
    const discard = {action: "discard", year, revision: 6};
    assert.equal((await call("POST", discard, users[0])).statusCode, 200);
    assert.deepEqual(await workspaceYear(users[1]), {year, revision: 7, published: calendar, draft: null});
    assert.equal((await archiveRef.get()).exists, false);
    assert.equal((await namedRef.get()).exists, false);
    assert.equal((await call("POST", {...write, revision: 7}, users[0])).statusCode, 200);
    assert.equal((await call("POST", {...edit, revision: 8}, users[0])).statusCode, 200);
    assert.equal((await archiveRef.get()).exists, true);
    const nameCurrent = {...nameVersion, revision: 9, targetRevision: 9};
    assert.equal((await call("POST", nameCurrent, users[0])).statusCode, 200);
    assert.equal((await currentRef.get()).exists, true);
    assert.equal((await call("POST", {...publish, revision: 9, calendar: edited}, users[1])).statusCode, 200);
    assert.equal((await archiveRef.get()).exists, false);
    assert.equal((await currentRef.get()).exists, false);
    assert.deepEqual(await workspaceYear(users[0]), {year, revision: 10, published: edited, draft: null});
  } finally {
    await Promise.all([yearRef.delete(), archiveRef.delete(), namedRef.delete(), currentRef.delete(),
      ...users.map((uid) => userRef(uid).delete())]);
    await environment.cleanup();
    await deleteApp(app);
  }
});
