import test from "node:test";
import assert from "node:assert/strict";
import {createHmac, randomUUID} from "node:crypto";
import {createSermonWebhook, sermonReceipts} from "./sermon-webhook.js";

const env = {
  SERMON_YOUTUBE_VIDEO_ID: "abc123_-XYZ",
  SERMON_FACEBOOK_POST_ID: "62276858269_55",
  SERMON_INSTAGRAM_MEDIA_ID: "17999999999999999",
};
const fb = {object: "page", entry: [{id: "62276858269", changes: [{
  field: "feed",
  value: {
    item: "comment", verb: "add", message: "  sErMoN\n",
    post_id: env.SERMON_FACEBOOK_POST_ID,
    parent_id: env.SERMON_FACEBOOK_POST_ID,
    from: {id: "9001", name: "Example"}, comment_id: "55_77",
  },
}]}]};
const ig = {object: "instagram", entry: [{id: "17841400574553798", changes: [{
  field: "comments",
  value: {
    text: "SERMON", media: {id: env.SERMON_INSTAGRAM_MEDIA_ID},
    from: {id: "9002", username: "example"}, id: "17999999999999990",
  },
}]}]};

function modify(payload, fields) {
  const copy = structuredClone(payload);
  Object.assign(copy.entry[0].changes[0].value, fields);
  return copy;
}

function request(payload) {
  const rawBody = Buffer.from(JSON.stringify(payload, null, 2));
  const mac = createHmac("sha256", "fixture").update(rawBody).digest("hex");
  return {method: "POST", rawBody,
    get: (key) => key === "X-Hub-Signature-256" ? "sha256=" + mac : ""};
}

async function run(req, overrides = {}) {
  const response = {
    headers: {},
    set(k, v) {
      this.headers[k] = v; return this;
    },
    status(code) {
      this.code = code; return this;
    },
    type(mime) {
      this.mime = mime; return this;
    },
    send(body) {
      this.body = body;
    },
    end() {},
  };
  const handler = createSermonWebhook({
    appSecret: () => "fixture", verifyToken: () => "verify", env, ...overrides,
  });
  await handler(req, response);
  assert.equal(response.headers["Cache-Control"], "no-store");
  return response;
}

test("verified subscriptions echo a plain text challenge", async () => {
  const query = {"hub.mode": "subscribe", "hub.verify_token": "verify",
    "hub.challenge": "001234"};
  const req = {method: "GET", query};
  const ok = await run(req);
  assert.equal(ok.code, 200);
  assert.equal(ok.mime, "text/plain");
  assert.equal(ok.body, "001234");
  for (const diff of [{"hub.mode": "unsubscribe"}, {"hub.challenge": ["x"]},
    {"hub.verify_token": ["verify"]}, {"hub.verify_token": "forged"}]) {
    const res = await run({...req, query: {...query, ...diff}});
    assert.equal(res.code, 403);
    assert.equal(res.body, undefined);
  }
  assert.equal((await run(req, {verifyToken: () => ""})).code, 503);
  assert.equal((await run({method: "DELETE"})).code, 405);
});

test("authenticates original bytes before processing any events", async () => {
  const req = request(fb);
  for (const get of [() => undefined, () => "sha256=bad", request(ig).get]) {
    assert.equal((await run({...req, get})).code, 401);
  }
  const rawBody = Buffer.from(JSON.stringify(fb));
  assert.equal((await run({...req, rawBody})).code, 401);
  assert.equal((await run({...req, rawBody: null})).code, 400);
  assert.equal((await run({...req, rawBody: Buffer.alloc(1048577)})).code, 413);
  assert.equal((await run(req, {appSecret: () => ""})).code, 503);
  const broken = Buffer.from("{");
  const sig = createHmac("sha256", "fixture").update(broken).digest("hex");
  assert.equal((await run({...req, rawBody: broken,
    get: () => "sha256=" + sig})).code, 400);
  assert.equal((await run({...request({}), body: fb})).code, 200);
});

test("matches both Meta formats, batches and duplicate changes", () => {
  const alt = modify(ig, {comment_id: ig.entry[0].changes[0].value.id,
    id: undefined});
  const batch = structuredClone(fb);
  batch.entry.unshift(null, {changes: []});
  batch.entry[2].changes.unshift(null, {field: "messages"});
  const result = sermonReceipts([batch, fb, ig, alt], env);
  assert.deepEqual(result.map((m) => m.platform), ["facebook", "instagram"]);
  assert.deepEqual(sermonReceipts(alt, env), sermonReceipts(ig, env));
  assert.equal(sermonReceipts([fb, ig], {}).length, 0);
});

test("both clips resolve to the configured sermon only", () => {
  const url = "https://www.youtube.com/watch?v=abc123_-XYZ";
  assert.deepEqual(sermonReceipts([fb, ig], env).map((r) => r.sermonUrl),
      [url, url]);
  for (const bad of ["", undefined, 12345678901, "abc123_-XYZ&x", url]) {
    assert.deepEqual(sermonReceipts([fb, ig],
        {...env, SERMON_YOUTUBE_VIDEO_ID: bad}), []);
  }
  const single = {...env, SERMON_INSTAGRAM_MEDIA_ID: ""};
  assert.deepEqual(sermonReceipts([fb, ig], single).map((r) => r.platform),
      ["facebook"]);
});

test("discards unrelated accounts, posts, replies and non-keywords", () => {
  const ignored = [null, {}, {object: "user", entry: fb.entry},
    modify(fb, {item: "post"}), modify(fb, {verb: "edited"}),
    modify(fb, {verb: "remove"}), modify(fb, {comment_id: ""}),
    modify(fb, {post_id: "elsewhere", parent_id: undefined}),
    modify(fb, {message: "SERMON notes"}), modify(ig, {media: {id: "1"}}),
    modify(ig, {text: "sermons"}), modify(ig, {text: "ſermon"}),
    modify(ig, {id: 123}), modify(ig, {text: 2})];
  for (const event of [fb, ig]) {
    const other = structuredClone(event);
    other.entry[0].id = "other";
    const unrelated = structuredClone(event);
    unrelated.entry[0].changes[0].field = "live_comments";
    ignored.push(other, unrelated, modify(event, {parent_id: "123"}),
        modify(event, {from: {id: event.entry[0].id}}));
  }
  assert.deepEqual(sermonReceipts(ignored, env), []);
});

test("partial write failures retry without duplicating receipts", async () => {
  const records = new Map();
  let fail = true;
  const db = {collection: () => ({doc: (key) => ({
    async create(data) {
      if (data.platform === "instagram" && fail) throw new Error("offline");
      if (records.has(key)) throw Object.assign(new Error(), {code: 6});
      records.set(key, data);
    },
  })})};
  const req = request([fb, ig]);
  assert.equal((await run(req, {db})).code, 503);
  assert.equal(records.size, 1);
  fail = false;
  assert.equal((await run(req, {db})).code, 200);
  assert.equal(records.size, 2);
  for (const [key, data] of records) {
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.deepEqual(Object.keys(data).sort(),
        ["mediaId", "platform", "receivedAt", "sermonUrl"]);
  }
});

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");
test("Firestore handles simultaneous deliveries exactly once", {skip: !local},
    async (t) => {
      const {initializeApp, deleteApp} = await import("firebase-admin/app");
      const {getFirestore} = await import("firebase-admin/firestore");
      const app = initializeApp({projectId: "demo-sermon"}, randomUUID());
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const payload = modify(ig, {id: randomUUID()});
      const req = request(payload);
      const results = await Promise.all([run(req, {db}), run(req, {db})]);
      assert.deepEqual(results.map((r) => r.code), [200, 200]);
      const [{key}] = sermonReceipts(payload, env);
      const ref = db.collection("centralSermonReceipts").doc(key);
      const row = (await ref.get()).data();
      assert.equal(row.platform, "instagram");
      assert.equal(row.mediaId, env.SERMON_INSTAGRAM_MEDIA_ID);
      assert.equal(row.sermonUrl, "https://www.youtube.com/watch?v=abc123_-XYZ");
      assert.ok(row.receivedAt.toMillis() > 0);

      const {config, requests} = pilot({
        SERMON_REPLY_FROM: new Date(clock - 1000 -
          Math.floor(Math.random() * 50000)).toISOString(),
      });
      const input = modify(fbComment, {comment_id: String(Date.now())});
      const attempts = await Promise.all(Array.from({length: 5}, () =>
        run(request(input), {...config, db})));
      assert.ok(attempts.every((r) => r.code === 200));
      assert.equal(requests.length, 1);
      const [sent] = sermonReceipts(input, env);
      const doc = await db.collection("centralSermonReceipts").doc(sent.key)
          .get();
      assert.deepEqual(doc.data().reply, {status: "accepted"});
    });

const clock = 1800000000000;
const testEnv = {
  ...env,
  SERMON_REPLY_FROM: new Date(clock - 60000).toISOString(),
  SERMON_REPLY_MODE: "test",
  SERMON_TEST_FACEBOOK_AUTHOR_ID: "9001",
  SERMON_TEST_INSTAGRAM_AUTHOR_ID: "9002",
};
const fbComment = modify(fb, {created_time: clock / 1000});
const igComment = structuredClone(ig);
igComment.entry[0].time = clock;

function pilot(settings = {}) {
  const requests = [];
  const docs = new Map();
  const db = {collection: () => ({doc: (key) => ({
    async create(data) {
      if (docs.has(key)) throw Object.assign(new Error(), {code: 6});
      docs.set(key, structuredClone(data));
    },
    async update(data) {
      Object.assign(docs.get(key), structuredClone(data));
    },
  })})};
  const config = {
    db,
    now: () => clock,
    env: {...testEnv, ...settings},
    pageToken: () => "test-page-token",
    fetchImpl: async (url, init) => {
      if (init.method === "GET") {
        return Response.json({data: [{id: "17999999999999990",
          timestamp: new Date(clock).toISOString()}]});
      }
      requests.push({url, init});
      return Response.json({message_id: "fake", recipient_id: "sensitive"});
    },
  };
  return {requests, docs, config};
}

test("one comment-addressed private reply per platform under replay",
    async () => {
      const {requests, docs, config} = pilot();
      const req = request([fbComment, igComment, fbComment]);
      const results = await Promise.all([run(req, config), run(req, config)]);
      assert.deepEqual(results.map((r) => r.code), [200, 200]);
      assert.equal(requests.length, 2);
      const endpoint = "https://graph.facebook.com/v27.0/";
      for (const [i, acct, comment] of [
        [0, "62276858269", "55_77"],
        [1, "17841400574553798", "17999999999999990"],
      ]) {
        const {url, init} = requests[i];
        assert.equal(url, endpoint + acct + "/messages");
        assert.equal(init.method, "POST");
        assert.equal(init.redirect, "error");
        assert.equal(init.headers.Authorization, "Bearer test-page-token");
        assert.ok(init.signal instanceof AbortSignal);
        const body = JSON.parse(init.body);
        assert.deepEqual(Object.keys(body), ["recipient", "message"]);
        assert.deepEqual(body.recipient, {comment_id: comment});
        const link = "https://www.youtube.com/watch?v=abc123_-XYZ";
        const text = "Here’s the full sermon you requested from " +
          "CrossPointe Church:";
        if (i === 0) {
          assert.deepEqual(body.message, {attachment: {
            type: "template", payload: {template_type: "button", text,
              buttons: [{type: "web_url", title: "Watch sermon", url: link}]},
          }});
        } else {
          assert.deepEqual(body.message, {text: text + "\n" + link});
        }
      }
      for (const row of docs.values()) {
        if (row.testAttempt) continue;
        assert.deepEqual(row.reply, {status: "accepted"});
        assert.doesNotMatch(JSON.stringify(row),
            /test-page-token|sensitive|55_77|17999999999999990|9001|9002/);
      }
    });

test("fails closed on bad settings, missing author, time and wrong clip",
    async () => {
      for (const settings of [
        {SERMON_REPLY_MODE: "off"}, {SERMON_REPLY_MODE: "true"},
        {SERMON_REPLY_FROM: "0"}, {SERMON_REPLY_FROM: "2026-02-31"},
        {SERMON_REPLY_MODE: undefined}, {SERMON_REPLY_FROM: ""},
        {SERMON_REPLY_FROM: new Date(clock + 60000).toISOString()},
        {SERMON_TEST_INSTAGRAM_AUTHOR_ID: "9001",
          SERMON_TEST_FACEBOOK_AUTHOR_ID: "9002"},
      ]) {
        const {requests, config} = pilot(settings);
        await run(request([fbComment, igComment]), config);
        assert.equal(requests.length, 0);
      }
      const {requests, config} = pilot({SERMON_REPLY_MODE: "live",
        SERMON_REPLY_FROM: new Date(clock - 3600000).toISOString()});
      const invalid = [fb, ig, modify(igComment, {from: undefined}),
        modify(igComment, {from: {id: "17841400574553798"}}),
        modify(igComment, {id: "invalid"}), modify(fbComment, {verb: "edit"}),
        modify(igComment, {parent_id: "124"}),
        modify(fbComment, {created_time: clock - 1800000}),
        modify(fbComment, {created_time: clock + 90000}),
        modify(igComment, {text: "help"}), modify(fbComment, {post_id: "123"})];
      for (const payload of invalid) {
        await run(request(payload), {...config, db: pilot().config.db});
      }
      assert.equal(requests.length, 0);
      const forged = {...request(fbComment), get: () => "sha256=bad"};
      assert.equal((await run(forged, config)).code, 401);
      assert.equal(requests.length, 0);
      await run(request(modify(igComment, {from: {id: "111"}})), config);
      assert.equal(requests.length, 1);
    });

test("old disabled matches are never replayed when armed", async () => {
  const {requests, config} = pilot({SERMON_REPLY_MODE: "off"});
  await run(request(fbComment), config);
  config.env.SERMON_REPLY_MODE = "live";
  await run(request(fbComment), config);
  assert.equal(requests.length, 0);
});

test("timeouts, bad responses and permission failures never resend",
    async () => {
      for (const [response, expected] of [
        [() => {
          throw new Error("test-page-token");
        }, {status: "unknown"}],
        [() => Response.json({}), {status: "unknown"}],
        [() => new Response("unavailable", {status: 503}), {status: "unknown"}],
        [() => Response.json({error: {code: 190, message: "sensitive"}},
            {status: 400}), {status: "rejected", code: 190}],
      ]) {
        const {docs, config} = pilot();
        let attempts = 0;
        config.fetchImpl = async () => {
          attempts++;
          return response();
        };
        const req = request(fbComment);
        await run(req, config);
        await run(req, config);
        assert.equal(attempts, 1);
        assert.deepEqual([...docs.values()][0].reply, expected);
      }
      const {docs, config, requests} = pilot();
      const res = await run(request(fbComment),
          {...config, pageToken: () => ""});
      assert.equal(res.code, 503);
      assert.equal(requests.length, 0);
      assert.equal(docs.size, 0);
    });

test("a failed outcome write cannot repeat a successful send", async () => {
  const {requests, config} = pilot();
  const collection = config.db.collection();
  config.db.collection = () => ({doc: (key) => ({
    ...collection.doc(key),
    async update() {
      throw new Error("store unavailable");
    },
  })});
  const req = request(fbComment);
  assert.equal((await run(req, config)).code, 503);
  assert.equal((await run(req, config)).code, 200);
  assert.equal(requests.length, 1);
});

test("Instagram checks actual timestamps once per batch before sending",
    async () => {
      const {config, requests, docs} = pilot();
      const realFetch = config.fetchImpl;
      const lookups = [];
      config.fetchImpl = async (url, init) => {
        if (init.method !== "GET") return realFetch(url, init);
        lookups.push({url, init});
        return Response.json({data: [
          {id: "111", timestamp: new Date(clock - 90000).toISOString()},
          {id: "222", timestamp: new Date(clock).toISOString()},
        ]});
      };
      const mixed = ["111", "222", "333"].map((id) => modify(igComment, {id}));
      await run(request(mixed), config);
      assert.equal(lookups.length, 1);
      assert.equal(lookups[0].url, "https://graph.facebook.com/v27.0/" +
        env.SERMON_INSTAGRAM_MEDIA_ID +
        "/comments?fields=id,timestamp&limit=50");
      assert.equal(lookups[0].init.redirect, "error");
      assert.equal(requests.length, 1);
      const {recipient} = JSON.parse(requests[0].init.body);
      assert.equal(recipient.comment_id, "222");
      assert.deepEqual([...docs.values()].filter((r) => r.reply)
          .map((r) => r.reply.status),
      ["unverified_time", "accepted", "unverified_time"]);
    });

test("unavailable Instagram metadata cannot trigger a private message",
    async () => {
      const {config, docs} = pilot();
      const methods = [];
      config.fetchImpl = async (url, init) => {
        methods.push(init.method);
        return new Response(null, {status: 403});
      };
      await run(request(igComment), config);
      assert.deepEqual(methods, ["GET"]);
      assert.equal([...docs.values()][0].reply.status, "lookup_failed");
    });

test("test mode expires after 24 hours even for new comments", async () => {
  const {config, requests} = pilot({
    SERMON_REPLY_FROM: new Date(clock - 86400000).toISOString(),
  });
  await run(request([fbComment, igComment]), config);
  assert.equal(requests.length, 0);
});

test("distinct comments race for just one test send per platform", async () => {
  const {config, requests} = pilot();
  await Promise.all(["123", "456", "789"].map((id) =>
    run(request(modify(fbComment, {comment_id: id})), config)));
  await run(request(igComment), config);
  assert.equal(requests.length, 2);
  assert.equal(new Set(requests.map((r) => r.url)).size, 2);
});
