import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {activity, createKeywordLink, startActivity}
  from "./keyword-activity.js";

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");
const now = Date.now();
const secret = "test-only-secret";
const original = "https://crosspointetv.churchcenter.com/registrations/events/123456789";
const live = {SERMON_REPLY_MODE: "live"};
const tracked = {...live, KEYWORD_TRACK_LINKS: "true",
  KEYWORD_ANALYTICS_FROM: new Date(now - 60000).toISOString()};

function request(url = original, extra = {}) {
  return {platform: "facebook", authorId: "fixture-person", mediaId: "123",
    workflow: {kind: "form", keyword: "LUNCH", message: "Register here",
      url, ...extra}};
}

async function database(t) {
  const {initializeApp, deleteApp} = await import("firebase-admin/app");
  const {getFirestore} = await import("firebase-admin/firestore");
  const projectId = "demo-links-" + randomUUID().slice(0, 8);
  const app = initializeApp({projectId}, randomUUID());
  const db = getFirestore(app);
  t.after(async () => {
    await db.terminate();
    await deleteApp(app);
  });
  return db;
}

async function visit(db, url) {
  const result = {headers: {}, statusCode: 200};
  const res = {
    set(name, value) {
      result.headers[name] = value; return this;
    },
    status(code) {
      result.statusCode = code; return this;
    },
    end() {
      return this;
    },
  };
  await createKeywordLink(db)({method: "GET", path: new URL(url).pathname,
    get: (key) => key === "user-agent" ? "Mozilla/5.0" : ""}, res);
  return result;
}

test("social shortening defaults on without analytics", {skip: !local},
    async (t) => {
      const db = await database(t);
      for (const flag of [undefined, true]) {
        const result = await startActivity(db, request(original,
            {shortenSocial: flag}), live, secret, now);
        assert.ok(result?.link);
        assert.match(result.link, /^https:\/\/central\.crosspointe\.tv\/k\//);
        assert.ok(result.link.length < 43);
        const response = await visit(db, result.link);
        assert.equal(response.statusCode, 302);
        assert.equal(response.headers.Location, original);
      }
    });

test("tracking uses distinct links and records one open", {skip: !local},
    async (t) => {
      const db = await database(t);
      const first = await startActivity(db, request(), tracked, secret, now);
      const second = await startActivity(db, request(), tracked, secret, now);
      assert.ok(first.link && second.link);
      assert.notEqual(first.link, second.link);
      assert.equal((await visit(db, first.link)).headers.Location, original);
      const after = (await first.ref.get()).data();
      assert.equal(after.opened, true);
      await visit(db, first.link);
      assert.deepEqual((await first.ref.get()).data(), after);
      const targets = await db.collection("centralKeywordDestinations").get();
      assert.ok(targets.size > 0);
      for (const row of targets.docs) {
        assert.doesNotMatch(JSON.stringify(row.data()), /fixture-person|actor/);
      }
    });

test("opt-out, short and unsafe destinations receive no override",
    {skip: !local}, async (t) => {
      const db = await database(t);
      for (const match of [request(original, {shortenSocial: false}),
        request("https://crosspointe.tv/"), request("https://example.com/a"),
        request("https://central.crosspointe.tv/k/RECURSIVE")]) {
        const result = await startActivity(db, match, tracked, secret, now);
        assert.ok(!result?.link);
      }
    });

test("issued links survive workflow edits, activity expiry, and legacy routes",
    {skip: !local}, async (t) => {
      const db = await database(t);
      const match = request();
      const issued = await startActivity(db, match, tracked, secret, now);
      assert.ok(issued.link);
      match.workflow.url = "https://crosspointe.tv/updated";
      await issued.ref.delete();
      assert.equal((await visit(db, issued.link)).headers.Location, original);

      const target = "A".repeat(24);
      const id = "B".repeat(24);
      await db.collection("centralKeywordDestinations").doc(target)
          .create({url: original});
      const old = "https://central.crosspointe.tv/k/" + target + "/" + id;
      assert.equal((await visit(db, old)).headers.Location, original);
      const missing = await db.collection(activity).doc(id).get();
      assert.equal(missing.exists, false);
    });
