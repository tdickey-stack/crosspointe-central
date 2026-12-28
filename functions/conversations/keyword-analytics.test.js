import test from "node:test";
import assert from "node:assert/strict";
import {createHmac, randomUUID} from "node:crypto";
import {createKeywordAnalytics, period} from "./keyword-analytics.js";
import {createKeywordLink, activity} from "./keyword-activity.js";
import {createSermonWebhook, sermonRecorder} from "./sermon-webhook.js";
import {accounts} from "./sermon-reply.js";

const headers = {authorization: "Bearer example"};
const user = {uid: "operator",
  email: "staff@example.org", email_verified: true};
const auth = {verifyIdToken: async (token, revoked) =>
  token === "example" && revoked ? user : {}};
const query = {action: "analytics", start: "2026-01-01", end: "2026-12-20"};
const stats = {uses: 100, unique: 80, partial: false, rows: [
  {keyword: "NEXT", uses: 40, unique: 32, steps: ["wait"]},
  {keyword: "GUIDE", uses: 60, unique: 55, steps: []},
]};
const outcomes = {forms: null, emails: 0, smsRequests: 0,
  rows: [], partial: false};
function response() {
  return {code: 200, set(k, v) {
    this[k] = v;
    return this;
  }, status(code) {
    this.code = code;
    return this;
  }, end() {
    return this;
  }, json(value) {
    this.payload = value;
    return this;
  }};
}
async function call(handler, body = query, status = 200, extra = {}) {
  const res = response();
  await handler({method: "POST", headers, body, ...extra}, res);
  assert.equal(res.code, status);
  assert.equal(res["Cache-Control"], "private, no-store");
  return res.payload;
}

test("Chicago dates respect DST and inclusive ranges up to 366 days", () => {
  const spring = period("2026-03-08", "2026-03-08");
  const fall = period("2026-11-01", "2026-11-01");
  assert.equal(spring.until - spring.from, 23 * 3600000);
  assert.equal(fall.until - fall.from, 25 * 3600000);
  period("2024-01-01", "2024-12-31");
  for (const [a, b] of [["2026-02-29", "2026-03-01"],
    ["2026-01-01", "2025-01-01"], ["2024-01-01", "2025-01-01"],
    [null, "2026-01-01"]]) assert.throws(() => period(a, b));
});

function fixture() {
  const profile = {active: true, pageAccess: {scoreboard: "view"}};
  const db = {collection: () => ({doc: () =>
    ({get: async () => ({data: () => profile})})})};
  let reads = 0;
  const options = {db, auth, env: {KEYWORD_SMS_CREATION: "true"},
    readSms: async () => {
      reads++;
      return stats;
    }, readOutcomes: async () => outcomes};
  const run = createKeywordAnalytics(options);
  return {profile, options, run, reads: () => reads};
}

test("only verified authorized staff can read aggregates and SMS steps",
    async () => {
      const f = fixture();
      const catalog = {action: "catalog"};
      await call(f.run, query, 405, {method: "GET"});
      await call(f.run, query, 401, {headers: {}});
      await call(f.run, catalog, 403);
      await call(f.run, {...query, start: ""}, 400);
      f.profile.active = false;
      await call(f.run, query, 403);
      f.profile.active = true;
      f.profile.email = "mismatch@example.org";
      await call(f.run, query, 403);
      f.profile.email = user.email;
      f.profile.pageAccess = {settings: "admin", planner: "none"};
      await call(f.run, query, 403);
      assert.equal(f.reads(), 0);
      for (const key of ["scoreboard", "reporting", "planner"]) {
        f.profile.pageAccess = {[key]: "view"};
        const result = await call(f.run);
        assert.equal(result.canManageKeywords, key === "planner");
        assert.equal(result.channels.sms.unique, 80);
        assert.equal(result.channels.facebook.uses, null);
        assert.equal(result.rows[0].sms.uses, 60);
        assert.equal(result.partial, true);
        assert.doesNotMatch(JSON.stringify(result), /wait|@|phoneNumber/);
      }
      f.profile.pageAccess = {planner: "edit", integrations: "admin"};
      const result = await call(f.run, catalog);
      assert.deepEqual(result.rows[0], {keyword: "NEXT", steps: ["wait"]});
      assert.equal(result.canCreateSms, true);
      f.profile.pageAccess.integrations = "view";
      assert.equal((await call(f.run, catalog)).canCreateSms, false);
    });

test("unavailable and incomplete readings stay unknown", async () => {
  const f = fixture();
  const offline = async () => {
    throw new Error("provider secrets");
  };
  const result = await call(createKeywordAnalytics({...f.options,
    readSms: offline, readOutcomes: offline,
    env: {KEYWORD_ANALYTICS_FROM: "2026-01-01T00:00:00Z"},
    now: () => Date.parse("2026-12-20T12:00:00Z")}));
  assert.equal(result.partial, true);
  assert.equal(result.outcomes.emails, null);
  assert.equal(result.channels.sms.uses, null);
  assert.equal(result.coverage.socialError, true);
  assert.doesNotMatch(JSON.stringify(result), /provider secrets/);
});

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");
test("signed requests dedupe, count repeats and link opens without raw users",
    {skip: !local}, async (t) => {
      const {initializeApp, deleteApp} = await import("firebase-admin/app");
      const {getFirestore} = await import("firebase-admin/firestore");
      const projectId = "demo-usage-" + randomUUID().slice(0, 8);
      const app = initializeApp({projectId}, randomUUID());
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const now = Date.now();
      const start = new Date(now - 86400000).toISOString();
      const env = {KEYWORD_ANALYTICS_FROM: start, KEYWORD_TRACK_LINKS: "true",
        SERMON_REPLY_MODE: "live", SERMON_REPLY_FROM: start,
        SOCIAL_SERMON_FALLBACK: "true", SOCIAL_SERMON_DMS: "true"};
      const bodies = [];
      const webhook = createSermonWebhook({preparationMs: 5000,
        db, env, useRoutes: true,
        now: () => now, latest: async () => ({videoId: "abcdefghijk"}),
        pageToken: () => "mock", appSecret: () => "fixture-secret",
        fetchImpl: async (url, init) => {
          bodies.push(JSON.parse(init.body).message.attachment.payload);
          return Response.json({message_id: "ok"});
        }});
      const id = accounts.facebook;
      const from = {id: "902100000007"};
      const message = {text: "SERMON", mid: "private-mid"};
      const changes = ["12345", "12346"].map((commentId) => ({
        field: "feed", value: {item: "comment", verb: "add", message: "sermon",
          from, post_id: id + "_12", created_time: now, comment_id: commentId},
      }));
      const send = async (mid) => {
        const rawBody = Buffer.from(JSON.stringify({object: "page", entry: [
          {id, changes, messaging: [{sender: from, recipient: {id},
            message: {...message, mid}, timestamp: now}]},
        ]}));
        const mac = createHmac("sha256", "fixture-secret")
            .update(rawBody).digest("hex");
        await webhook({method: "POST", rawBody, get: () => "sha256=" + mac},
            response());
      };
      await Promise.all([send(message.mid), send(message.mid)]);
      assert.equal(bodies.length, 3);
      const links = bodies.map((s) => new URL(s.buttons[0].url));
      assert.equal(new Set(links.map((u) => u.href)).size, 3);
      for (const card of bodies) {
        assert.equal(card.buttons[0].title, "Watch sermon");
        assert.doesNotMatch(card.text, /https:|automated reply|@/);
      }
      const go = createKeywordLink(db);
      const open = async (method, ua, i = 0, extra = {}) => {
        const res = response();
        await go({method, path: links[i].pathname,
          get: (h) => h === "user-agent" ? ua : extra[h]}, res);
        assert.equal(res.code, 302);
        assert.equal(res["Referrer-Policy"], "no-referrer");
        assert.equal(res["Cache-Control"], "no-store");
        assert.equal(res.Location, "https://www.youtube.com/watch?v=abcdefghijk");
      };
      await open("HEAD", "browser");
      await open("GET", "facebookexternalhit");
      await open("GET", "meta-externalagent/1.1");
      await open("GET", "browser", 0, {"sec-purpose": "prefetch;prerender"});
      await open("GET", "browser", 0, {purpose: "preview"});
      const operator = db.collection("centralAdmin/root/users").doc(user.uid);
      await operator.set({active: true, pageAccess: {planner: "view"}});
      await db.collection("centralSocialWorkflows").doc("PRAYER")
          .set({keyword: "PRAYER", kind: "link", active: false});
      const report = createKeywordAnalytics({auth, db, now: () => now,
        env, readSms: async () => stats});
      const range = {...query, start: start.slice(0, 10),
        end: new Date(now + 86400000).toISOString().slice(0, 10)};
      assert.equal((await call(report, range)).channels.facebook.clicks, 0);
      await Promise.all([open("GET", "browser"), open("GET", "browser")]);
      const result = await call(report, range);
      assert.deepEqual(result.channels.facebook, {uses: 3, unique: 1,
        accepted: 3, tracked: 3, clicks: 1, uniqueOpens: 1, failed: 0,
        unknown: 0, dms: 1, comments: 2});
      await open("GET", "Instagram 401.0", 1);
      const twice = await call(report, range);
      assert.equal(twice.channels.facebook.clicks, 2);
      assert.equal(twice.channels.facebook.uniqueOpens, 1);
      assert.equal(twice.channels.instagram.uniqueOpens, null);
      const byWord = twice.rows.find((r) => r.keyword === "SERMON");
      assert.equal(byWord.facebook.uniqueOpens, 1);
      assert.doesNotMatch(JSON.stringify(twice),
          /openedBy|authors|902100000007/);
      const prayer = result.rows.find((r) => r.keyword === "PRAYER");
      assert.equal(prayer.facebook.uses, 0);
      assert.equal(prayer.sms.uses, null);
      assert.equal(result.top[0].uses, 2);
      assert.equal(result.top[0].unique, 1);
      assert.equal(result.rows.find((r) => r.keyword === "SERMON").sms.uses,
          null);
      env.SERMON_REPLY_MODE = "test";
      env.SERMON_TEST_FACEBOOK_AUTHOR_ID = from.id;
      await send("test-mid");
      const paused = await call(report, range);
      assert.equal(paused.channels.facebook.uses, 3);
      assert.equal(paused.coverage.socialPaused, true);
      assert.equal(paused.partial, true);
      const events = await db.collection(activity).get();
      assert.equal(events.size, 3);
      const stored = events.docs.map((d) => d.data());
      assert.doesNotMatch(JSON.stringify(stored),
          /private-mid|902100000007|fixture-secret/);
      assert.doesNotMatch(JSON.stringify(result), /actor|902100000007/);
      await operator.set({active: true, pageAccess: {scoreboard: "view"}});
      assert.deepEqual((await call(report, range)).top, []);
      await Promise.all(events.docs.map((d) => d.ref.delete()));
      await open("GET", "browser");
    });

test("destination outages retain GUIDE counts and delivery", async () => {
  const time = Date.now();
  const start = new Date(time - 60000).toISOString();
  const env = {SERMON_REPLY_MODE: "live", SERMON_REPLY_FROM: start,
    SOCIAL_KEYWORD_REPLIES: "true", KEYWORD_TRACK_LINKS: "true",
    KEYWORD_ANALYTICS_FROM: start};
  const {guideUrl} = await import("../../src/sermon-links/workflows.mjs");
  let metric;
  let sent;
  const db = {collection: (name) => ({doc: () => ({
    create: async (value) => {
      if (name === "centralKeywordDestinations") throw new Error("offline");
      if (name === activity) metric = value;
    },
    update: async (value) => {
      if (name === activity) Object.assign(metric, value);
    },
  })})};
  db.runTransaction = (work) => work({
    get: async () => ({data: () => ({active: true, revision: 1})}),
    create: (ref, row) => ref.create(row),
  });
  const {record} = sermonRecorder({db, env, analyticsKey: "mock",
    now: () => time, pageToken: () => "fixture",
    fetchImpl: async (_, req) => {
      sent = JSON.parse(req.body).message.attachment.payload;
      return Response.json({message_id: "ok"});
    }});
  await record({key: "sample", platform: "facebook", authorId: "21",
    mediaId: "123", commentId: "123_1", createdTime: time, keyword: "GUIDE",
    workflow: {keyword: "GUIDE", active: true, channels: ["facebook"],
      revision: 1, since: time - 50000, kind: "link",
      url: guideUrl, message: "Here is the booklet."}});
  assert.deepEqual(sent, {template_type: "button",
    text: "Here is the booklet.",
    buttons: [{type: "web_url", title: "Open booklet", url: guideUrl}],
  });
  assert.equal(metric.keyword, "GUIDE");
  assert.equal(metric.status, "accepted");
  assert.equal(metric.target, undefined);
});

test("slow destination setup falls back to a direct untracked link",
    async () => {
      const time = Date.now();
      const start = new Date(time - 60000).toISOString();
      const env = {SERMON_REPLY_MODE: "live", SERMON_REPLY_FROM: start,
        KEYWORD_TRACK_LINKS: "true", KEYWORD_ANALYTICS_FROM: start};
      const updates = [];
      let release;
      const slow = new Promise((resolve) => {
        release = resolve;
      });
      const db = {collection: (name) => ({doc: () => ({
        get: async () => ({data: () => undefined}),
        create: async () => name === "centralKeywordDestinations" ? slow : {},
        update: async (payload) => updates.push(payload),
      })})};
      const bodies = [];
      const {record} = sermonRecorder({db, env, analyticsKey: "mock",
        now: () => time, pageToken: () => "fixture",
        fetchImpl: async (_, req) => {
          bodies.push(JSON.parse(req.body).message.attachment.payload);
          release();
          return Response.json({message_id: "ok"});
        }});
      const giveUp = setTimeout(release, 1800);
      try {
        const sermonUrl = "https://www.youtube.com/watch?v=abcdefghijk";
        await record({key: "sample", platform: "facebook", authorId: "21",
          mediaId: "123", commentId: "123_1", createdTime: time, sermonUrl});
        assert.equal(bodies[0].buttons[0].url, sermonUrl);
        assert.ok(updates.some((u) => u.target === null &&
          u.status === "accepted"));
      } finally {
        clearTimeout(giveUp);
      }
    });

test("workflow choices require Keyword Manager and survive SMS outages",
    async () => {
      const f = fixture();
      let calls = 0;
      const handler = createKeywordAnalytics({...f.options,
        listAutomations: async () => {
          calls++;
          if (calls > 1) throw new Error("private");
          return [{id: "42", name: "Welcome", extra: "private"}];
        }});
      const body = {action: "catalog"};
      await call(handler, body, 403);
      assert.equal(calls, 0);
      f.profile.pageAccess = {keywordManager: "edit", planner: "none"};
      const data = await call(handler, body);
      assert.deepEqual(data.automations, [{id: "42", name: "Welcome"}]);
      const outage = await call(handler, body);
      assert.equal(outage.automationError, true);
      assert.deepEqual(outage.rows, data.rows);
      assert.doesNotMatch(JSON.stringify(outage), /private/);
    });

test("Keyword Manager controls detailed data while Reporting keeps totals",
    async () => {
      const f = fixture();
      const catalog = {action: "catalog"};
      f.profile.pageAccess = {keywordManager: "none", planner: "admin",
        integrations: "admin"};
      await call(f.run, catalog, 403);
      await call(f.run, query, 403);
      assert.equal(f.reads(), 0);
      f.profile.pageAccess.reporting = "view";
      const report = await call(f.run);
      assert.equal(report.canManageKeywords, false);
      assert.deepEqual(report.top, []);
      await call(f.run, catalog, 403);
      f.profile.pageAccess = {keywordManager: "view", planner: "none",
        integrations: "admin"};
      assert.equal((await call(f.run)).canManageKeywords, true);
      assert.equal((await call(f.run, catalog)).canCreateSms, false);
      f.profile.pageAccess.keywordManager = "edit";
      assert.equal((await call(f.run, catalog)).canCreateSms, true);
      f.profile.pageAccess.integrations = "none";
      f.profile.pageAccess.settings = "admin";
      assert.equal((await call(f.run, catalog)).canCreateSms, false);
    });
