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
  try {
    await Promise.all([
      userRef(users[0]).set({active: true, pageAccess: {planner: "propose"}}),
      userRef(users[1]).set({active: true, pageAccess: {planner: "edit"}}),
      userRef(users[2]).set({active: true, pageAccess: {planner: "view"}}),
      userRef(users[3]).set({active: false, pageAccess: {planner: "admin"}}), yearRef.delete(),
    ]);
    for (const uid of users.slice(2)) {
      assert.equal((await call("POST", {action: "workspace"}, uid)).statusCode, 403);
    }
    const write = {action: "save", year, revision: 0, calendar};
    const race = await Promise.all([call("POST", write, users[0]), call("POST", write, users[1])]);
    assert.deepEqual(race.map((result) => result.statusCode).sort(), [200, 409]);
    assert.equal((await yearRef.get()).get("revision"), 1);
    assert.deepEqual((await call("GET")).body.years, []);
    assert.equal((await call("POST", {...write, action: "publish", revision: 1}, users[0])).statusCode, 403);
    assert.equal((await call("POST", {...write, action: "publish", revision: 1}, users[1])).statusCode, 200);
    assert.equal((await call("POST", {...write, revision: 2}, users[0])).statusCode, 200);
    assert.deepEqual((await call("GET")).body.years, [{year, published: calendar}]);
    const stored = (await yearRef.get()).data();
    assert.equal(stored.revision, 3);
    assert.equal(stored.updatedByUid, users[0]);
    assert.ok(stored.updatedAt);
    for (const context of [environment.unauthenticatedContext(), environment.authenticatedContext(users[1])]) {
      const client = context.firestore();
      await assertFails(getDoc(doc(client, "centralDominoYears/" + year)));
      await assertFails(setDoc(doc(client, "centralDominoYears/" + year), {}));
    }
  } finally {
    await Promise.all([yearRef.delete(), ...users.map((uid) => userRef(uid).delete())]);
    await environment.cleanup();
    await deleteApp(app);
  }
});
