import {resolveSocialLink} from "./test-keyword-link.js";
import test from "node:test";
import assert from "node:assert/strict";
import {createHmac, randomUUID} from "node:crypto";
import {createSermonWebhook} from "./sermon-webhook.js";
import {accounts} from "./sermon-reply.js";
import {effectiveVideoId, routeKey} from "./sermon-routes.js";

const clock = 1800000000000;
const pilot = {
  SERMON_FACEBOOK_POST_ID: "62276858269_1",
  SERMON_INSTAGRAM_MEDIA_ID: "111",
  SERMON_YOUTUBE_VIDEO_ID: "pilot1234_-",
};
const fb = {platform: "facebook", mediaId: "62276858269_1",
  active: true, videoId: "first1234_-"};
const ig = {platform: "instagram", mediaId: "111",
  active: true, videoId: "other1234_-"};

function comment({platform, mediaId}, id, fields = {}) {
  const page = platform === "facebook";
  const value = page ? {
    item: "comment", verb: "add", message: " sermon ", comment_id: id,
    post_id: mediaId, created_time: clock / 1000,
  } : {text: "SERMON", id, media: {id: mediaId}};
  return {object: page ? "page" : platform, entry: [{
    id: accounts[platform], time: clock,
    changes: [{field: page ? "feed" : "comments",
      value: {...value, from: {id: "42"}, ...fields}}],
  }]};
}

function fixture(routes, settings = {}, firestore, latest, syncPlans) {
  const reads = [];
  const workflows = new Map();
  const messages = new Map();
  const keywordReads = [];
  const lookups = [];
  const sends = [];
  const docs = new Map();
  const timestamps = new Map();
  const replySettings = {reads: 0};
  const db = {
    collection(name) {
      if (name === "centralSermonLinks") return {doc: (id) => ({id})};
      if (name === "centralSermonSettings") {
        return {doc: (id) => ({get: async () => {
          replySettings.reads++;
          if (replySettings.offline) throw new Error("offline");
          return {data: () => replySettings[id]};
        }})};
      }
      if (name === "centralSocialWorkflows") {
        return {
          doc: (id) => ({id, social: true}),
          where(field, op, value) {
            assert.deepEqual([field, op, value], ["active", "==", true]);
            return {select: () => ({get: async () => {
              keywordReads.push("index");
              return {docs: [...workflows.values()].filter((w) => w.active)
                  .map((w) => ({id: w.keyword}))};
            }})};
          },
        };
      }
      assert.equal(name, "centralSermonReceipts");
      return {doc: (id) => ({
        create(data) {
          if (docs.has(id)) throw Object.assign(new Error(), {code: 6});
          docs.set(id, data);
        },
        async update(data) {
          Object.assign(docs.get(id), data);
        },
      })};
    },
    runTransaction(work) {
      return work({get: async (ref) => ({data: () => workflows.get(ref.id)}),
        create: (ref, data) => ref.create(data)});
    },
    async getAll(...refs) {
      if (refs[0]?.social) {
        keywordReads.push(refs.map((ref) => ref.id));
        return refs.map(({id}) => ({id, data: () => workflows.get(id)}));
      }
      reads.push(refs.map((r) => r.id));
      return refs.map(({id}) => {
        const data = routes.find((r) => r.platform + "_" + r.mediaId === id);
        return {id, exists: Boolean(data), data: () => data};
      });
    },
  };
  const env = {SERMON_REPLY_MODE: "live",
    SERMON_REPLY_FROM: new Date(clock - 60000).toISOString(), ...settings};
  const handler = createSermonWebhook({preparationMs: 5000,
    db: firestore || db, env, useRoutes: true, now: () => clock, latest,
    syncPlans,
    appSecret: () => "fixture", pageToken: () => "fixture",
    async fetchImpl(url, init) {
      if (init.method === "GET") {
        const mediaId = new URL(url).pathname.split("/")[2];
        lookups.push(mediaId);
        return Response.json({data: timestamps.get(mediaId)});
      }
      const {recipient, message} = JSON.parse(init.body);
      const target = recipient.comment_id || "dm-" + recipient.id;
      const card = message.attachment?.payload;
      const rendered = card ? card.text + "\n" + card.buttons[0].url :
        message.text;
      messages.set(target, rendered);
      sends.push([target, rendered.split("watch?v=")[1]
          ?.split("\n")[0]]);
      return Response.json({message_id: "sent"});
    },
  });
  async function run(payload, secret = "fixture") {
    const rawBody = Buffer.from(JSON.stringify(payload));
    const mac = createHmac("sha256", secret).update(rawBody).digest("hex");
    const req = {method: "POST", rawBody, get: () => "sha256=" + mac};
    return handler(req, {set() {}, status: (code) => ({end: () => code})});
  }
  return {run, reads, lookups, sends, docs, timestamps, db, env,
    workflows, messages, keywordReads, replySettings};
}

test("only canonical clip IDs and matching active destinations resolve", () => {
  assert.equal(routeKey("facebook", fb.mediaId), "facebook_62276858269_1");
  assert.equal(routeKey("instagram", "111"), "instagram_111");
  for (const [platform, id] of [
    ["page", fb.mediaId], ["facebook", "123_1"], ["facebook", "1"],
    ["facebook", fb.mediaId + "/x"], ["instagram", 111],
    ["instagram", "1_2"], ["instagram", "1".repeat(33)],
    ["instagram", " 1"], ["instagram", fb.mediaId], ["tiktok", "1"],
  ]) assert.equal(routeKey(platform, id), "");
  for (const link of [fb, ig]) {
    const resolve = (doc) =>
      effectiveVideoId(link.platform, link.mediaId, doc, pilot);
    assert.equal(resolve(undefined), pilot.SERMON_YOUTUBE_VIDEO_ID);
    assert.equal(resolve(link), link.videoId);
    for (const data of [null, {}, {...link, active: "true"},
      {...link, active: false}, {...link, platform: "page"},
      {...link, mediaId: "123"}, {...link, videoId: 12345678901},
      {...link, videoId: link.videoId + "&x=bad"}]) {
      assert.equal(resolve(data), "");
    }
  }
});

test("one signed batch routes multiple clips without pilot settings",
    async () => {
      const second = {...fb, mediaId: "62276858269_2", videoId: ig.videoId};
      const f = fixture([fb, second]);
      const batch = [comment(fb, "10"), comment(second, "11"),
        comment(second, "11"), comment(second, "12"),
        comment({...fb, mediaId: "62276858269_3"}, "13")];
      assert.equal(await f.run(batch), 200);
      assert.deepEqual(f.reads, [["facebook_62276858269_1",
        "facebook_62276858269_2", "facebook_62276858269_3"]]);
      assert.equal(await f.run(batch), 200);
      assert.deepEqual(f.sends, [["10", fb.videoId], ["11", ig.videoId],
        ["12", ig.videoId]]);
      assert.equal(f.docs.size, 3);
    });

test("Instagram verifies actual comment time on each matching clip",
    async () => {
      const second = {...ig, mediaId: "222", videoId: fb.videoId};
      const f = fixture([ig, second]);
      const recent = new Date(clock).toISOString();
      const stale = new Date(clock - 90000).toISOString();
      f.timestamps.set("111", [{id: "10", timestamp: recent},
        {id: "11", timestamp: recent}]);
      f.timestamps.set("222", [{id: "11", timestamp: stale},
        {id: "12", timestamp: recent}]);
      assert.equal(await f.run([comment(ig, "10"), comment(second, "11"),
        comment(second, "12"), comment(second, "13")]), 200);
      assert.deepEqual(f.lookups, ["111", "222"]);
      assert.deepEqual(f.sends, [["10", ig.videoId], ["12", fb.videoId]]);
      assert.equal([...f.docs.values()].filter((d) =>
        d.reply.status === "unverified_time").length, 2);
    });

test("only a confirmed missing route permits the pilot fallback", async () => {
  const routes = [{...fb, active: false}, {...ig, active: false}];
  const f = fixture(routes, pilot);
  assert.equal(await f.run([comment(fb, "10"), comment(ig, "11")]), 200);
  assert.equal(f.docs.size, 0);
  assert.equal(f.lookups.length, 0);
  routes[0] = fb;
  assert.equal(await f.run(comment(fb, "12")), 200);
  routes.length = 0;
  assert.equal(await f.run(comment(fb, "13")), 200);
  assert.deepEqual(f.sends, [["12", fb.videoId],
    ["13", pilot.SERMON_YOUTUBE_VIDEO_ID]]);
  f.db.getAll = async () => [];
  assert.equal(await f.run(comment(fb, "14")), 503);
  f.db.getAll = async () => {
    throw new Error("offline");
  };
  assert.equal(await f.run(comment(fb, "15")), 503);
  assert.equal(f.docs.size, 2);
  assert.equal(f.sends.length, 2);
});

test("unverified and irrelevant changes never read routes", async () => {
  const f = fixture([fb], pilot);
  assert.equal(await f.run(comment(fb, "10"), "wrong"), 401);
  const foreign = comment(ig, "11");
  foreign.entry[0].id = "other";
  assert.equal(await f.run([foreign, comment(fb, "12", {message: "other"}),
    comment(ig, "13", {parent_id: "2"}), comment(fb, "14", {verb: "edit"}),
    comment(ig, "15", {from: {id: accounts.instagram}}),
    comment(fb, "16", {post_id: "123_456"}),
    comment(ig, "17"), comment({...ig, mediaId: "222"}, "17")]), 200);
  const large = Array.from({length: 51}, (_, i) =>
    comment({...ig, mediaId: String(111 + i)}, String(i + 1)));
  assert.equal(await f.run(large), 503);
  assert.equal(f.reads.length, 0);
  assert.equal(f.docs.size, 0);
  assert.equal(f.sends.length, 0);
});

test("activating routes does not bypass off mode or test limits", async () => {
  const second = {...fb, mediaId: "62276858269_2"};
  const f = fixture([fb, second], {SERMON_REPLY_MODE: "off",
    SERMON_TEST_FACEBOOK_AUTHOR_ID: "42"});
  assert.equal(await f.run(comment(fb, "10")), 200);
  f.env.SERMON_REPLY_MODE = "test";
  assert.equal(await f.run([comment(fb, "10"),
    comment(second, "11", {from: {id: "999"}})]), 200);
  assert.equal(f.sends.length, 0);
  assert.equal(await f.run([comment(fb, "12"), comment(second, "13")]), 200);
  assert.equal(f.sends.length, 1);
});

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");
test("Firestore resolves saved, paused and missing clips in one read",
    {skip: !local}, async (t) => {
      const {initializeApp, deleteApp} = await import("firebase-admin/app");
      const {getFirestore} = await import("firebase-admin/firestore");
      const app = initializeApp({projectId: "demo-sermon"}, randomUUID());
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const id = "90" + Date.now();
      const custom = {...fb, mediaId: accounts.facebook + "_" + id};
      const paused = {...ig, mediaId: id, active: false};
      const fallback = {...fb, mediaId: custom.mediaId + "0"};
      const links = db.collection("centralSermonLinks");
      await Promise.all([custom, paused].map((r) =>
        links.doc(routeKey(r.platform, r.mediaId)).create(r)));
      const f = fixture([], {
        ...pilot, SERMON_FACEBOOK_POST_ID: fallback.mediaId,
        SERMON_INSTAGRAM_MEDIA_ID: paused.mediaId,
      }, db);
      const batch = [comment(custom, id), comment(paused, id),
        comment(fallback, id + "0")];
      assert.deepEqual(await Promise.all([f.run(batch), f.run(batch)]),
          [200, 200]);
      assert.equal(f.sends.length, 2);
      for (const [key, video] of [[id, fb.videoId],
        [id + "0", pilot.SERMON_YOUTUBE_VIDEO_ID]]) {
        const link = f.messages.get(key).split("\n").pop();
        assert.equal(await resolveSocialLink(db, link),
            "https://www.youtube.com/watch?v=" + video);
      }
      assert.deepEqual(f.lookups, []);
    });

function keywordFixture(settings = {}) {
  const f = fixture([fb], {SOCIAL_KEYWORD_REPLIES: "true", ...settings});
  const guide = {keyword: "GUIDE", message: "Your discussion guide",
    revision: 1, active: true, items: [fb, ig], kind: "link",
    updatedAt: new Date(clock - 10000), url: "https://crosspointe.tv/guide"};
  f.workflows.set("GUIDE", guide);
  f.workflows.set("NEXT", {...guide, keyword: "NEXT", kind: "next",
    message: "Your next step", items: [ig], url: "https://evil.test"});
  f.workflows.set("PRAY_2", {...guide, keyword: "PRAY_2", items: [fb]});
  return f;
}

test("mixed signed delivery shares dedupe and Instagram checks across routes",
    async () => {
      const f = keywordFixture();
      const batch = [comment(fb, "90001"), comment(fb, "90002",
          {message: " Guide "}), comment(ig, "90003", {text: "nExt"}),
      comment(ig, "90004", {text: "guide"}), comment(fb, "90005",
          {message: "pray_2"}), comment(fb, "90006", {message: "NEXT"}),
      comment(fb, "90007", {message: "GUIDE"}),
      comment(fb, "90007"), comment(ig, "90008", {text: "next"}),
      comment(fb, "90009", {message: "GUIDE", created_time: clock - 11000}),
      comment(fb, "90010", {message: "GUIDE", from: undefined})];
      f.timestamps.set(ig.mediaId, ["90003", "90004", "90008"].map((id) =>
        ({id, timestamp: new Date(clock - (id === "90008" ? 15000 : 1000))
            .toISOString()})));
      assert.equal(await f.run(batch), 200);
      assert.deepEqual(f.keywordReads, ["index", ["GUIDE", "NEXT", "PRAY_2"]]);
      assert.deepEqual(f.reads, [["facebook_" + fb.mediaId]]);
      assert.equal(await f.run(batch), 200);
      assert.deepEqual(f.lookups, [ig.mediaId]);
      assert.equal(f.sends.length, 5);
      assert.match(f.messages.get("90001"), /youtube\.com/);
      assert.match(f.messages.get("90002"),
          /^Your discussion guide\nhttps:\/\/crosspointe\.tv\/guide$/);
      assert.match(f.messages.get("90003"),
          /central\.crosspointe\.tv\/next-step\?source=NEXT/);
      assert.equal(f.messages.get("90002"), f.messages.get("90004"));
      assert.equal(f.messages.get("90002"), f.messages.get("90005"));
      assert.equal(f.docs.size, 6);
      assert.doesNotMatch(JSON.stringify([...f.docs.values()]),
          /9000\d|author|comment|evil|guide|discussion/);
      assert.ok([...f.docs.values()].some((row) => row.keyword === "NEXT" &&
        row.revision === 1 && row.reply.status === "unverified_time"));
    });

test("keyword gate, exact matches, tester and freshness precede lookups",
    async () => {
      const request = comment(fb, "901", {message: "GUIDE"});
      for (const config of [{SOCIAL_KEYWORD_REPLIES: undefined},
        {SOCIAL_KEYWORD_REPLIES: "yes"}, {SERMON_REPLY_MODE: "off"},
        {SERMON_REPLY_MODE: "test", SERMON_TEST_FACEBOOK_AUTHOR_ID: "999"},
        {SERMON_REPLY_FROM: ""}]) {
        const f = keywordFixture(config);
        assert.equal(await f.run(request), 200);
        assert.deepEqual(f.keywordReads, []);
        assert.equal(f.docs.size, 0);
      }
      const f = keywordFixture();
      assert.equal(await f.run(request, "wrong"), 401);
      assert.equal(await f.run([comment(fb, "912", {message: "GUIDE!"}),
        comment(ig, "913", {text: "Guide please"}),
        comment(ig, "914", {text: "Guıde"}),
        comment(ig, "915", {text: "next", parent_id: "123"}),
        comment(fb, "916", {message: "guide", created_time: clock - 70000}),
        comment(fb, "917", {message: "guide", verb: "edit"})]), 200);
      assert.deepEqual(f.keywordReads, []);
      for (const message of ["Amen", "YES", "great"]) {
        assert.equal(await f.run(comment(fb, "919", {message})), 200);
      }
      assert.deepEqual(f.keywordReads, ["index"]);
      assert.deepEqual(f.reads, []);
      assert.equal(f.docs.size, 0);
    });

test("workflow cache never supplies a stale destination or bypasses a pause",
    async () => {
      const f = keywordFixture();
      const run = (id) => f.run(comment(fb, id, {message: "GUIDE"}));
      assert.equal(await run("10"), 200);
      const guide = f.workflows.get("GUIDE");
      guide.active = false;
      assert.equal(await run("11"), 200);
      guide.active = true;
      guide.url = "https://evil.test";
      assert.equal(await run("12"), 200);
      guide.url = "https://crosspointe.tv/new-guide";
      guide.updatedAt = new Date(clock + 1000);
      assert.equal(await run("13"), 200);
      guide.updatedAt = new Date(clock - 1000);
      assert.equal(await run("14"), 200);
      assert.equal(f.sends.length, 2);
      assert.match(f.messages.get("14"), /new-guide/);
      f.db.getAll = async () => [];
      assert.equal(await run("15"), 503);
      assert.equal(f.sends.length, 2);
    });

test("SERMON and keywords share the same single test allowance", async () => {
  const f = keywordFixture({SERMON_REPLY_MODE: "test",
    SERMON_TEST_FACEBOOK_AUTHOR_ID: "42"});
  assert.equal(await f.run(comment(fb, "901", {message: "GUIDE"})), 200);
  assert.equal(await f.run(comment(fb, "902")), 200);
  assert.equal(f.sends.length, 1);
  assert.match(f.messages.get("901"), /discussion guide/);
});

test("new action types retain opt-in gates, exact messages and shared dedupe",
    async () => {
      const f = keywordFixture({SOCIAL_KEYWORD_REPLIES: "false"});
      const base = f.workflows.get("GUIDE");
      const form = "https://crosspointetv.churchcenter.com/people/forms/123";
      const video = "https://www.youtube.com/watch?v=" + ig.videoId;
      const news = "https://central.crosspointe.tv/next-step?" +
        "topic=newsletter&source=UPDATES";
      const items = [
        ["HELLO", "message", "https://evil.test", ""],
        ["JOIN", "form", form, form],
        ["UPDATES", "newsletter", "https://evil.test", news],
        ["WATCH", "sermon", video, video],
      ];
      const batch = items.map(([keyword, kind, url], i) => {
        f.workflows.set(keyword, {...base, keyword, kind, url});
        return comment(fb, String(200 + i), {message: keyword.toLowerCase()});
      });
      assert.equal(await f.run(batch), 200);
      f.env.SOCIAL_KEYWORD_REPLIES = "true";
      f.env.SERMON_REPLY_MODE = "off";
      assert.equal(await f.run(batch), 200);
      f.env.SERMON_REPLY_MODE = "test";
      assert.equal(await f.run(batch), 200);
      assert.equal(f.docs.size, 0);
      assert.deepEqual(f.keywordReads, []);
      f.env.SERMON_REPLY_MODE = "live";
      assert.equal(await f.run(batch), 200);
      assert.equal(f.messages.has("202"), false);
      assert.equal(f.sends.length, items.length - 1);
      Object.assign(f.env, {SOCIAL_OPTIN_NEWSLETTER_ENABLED: "true",
        SOCIAL_OPTIN_EMAIL_ENABLED: "true",
        REPORTING_CLEARSTREAM_ACCOUNT_ID: "1",
        SOCIAL_OPTIN_NEWSLETTER_LIST_ID: "2", SOCIAL_OPTIN_SMS_LIST_ID: "3"});
      assert.equal(await f.run(batch), 200);
      assert.equal(await f.run(batch), 200);
      assert.equal(f.sends.length, items.length);
      items.forEach(([, , , url], i) => {
        assert.equal(f.messages.get(String(200 + i)),
            base.message + (url ? "\n" + url : ""));
      });
      assert.deepEqual(f.reads, []);
      f.workflows.get("WATCH").url = "https://evil.test";
      f.workflows.get("JOIN").url = video;
      assert.equal(await f.run([comment(fb, "301", {message: "WATCH"}),
        comment(fb, "302", {message: "JOIN"})]), 200);
      assert.equal(f.sends.length, items.length);
    });

const enabled = {SOCIAL_SERMON_DMS: "true", SOCIAL_SERMON_FALLBACK: "true"};
const latestSermon = {videoId: "latest12345"};
function inbox(platform, text = "SERMON", mid = "opaque-mid",
    sender = "8877331122", timestamp = clock) {
  const id = accounts[platform];
  return {object: platform === "facebook" ? "page" : "instagram",
    entry: [{id, messaging: [{recipient: {id}, sender: {id: sender},
      timestamp, message: {text, mid}}]}]};
}

test("SERMON intro follows linked, latest and DM sends without changing links",
    async () => {
      const f = fixture([fb], enabled, null, async () => latestSermon);
      const message = "Thanks for watching!";
      f.replySettings.socialReply = {message, revision: 1, url: "https://evil.test"};
      const batch = [comment(fb, "301"),
        comment({...fb, mediaId: "62276858269_202"}, "302"),
        inbox("instagram")];
      const expected = (intro, video) => intro +
        "\nhttps://www.youtube.com/watch?v=" + video.videoId;
      assert.equal(await f.run(batch), 200);
      assert.equal(await f.run(batch), 200);
      assert.equal(f.replySettings.reads, 1);
      assert.equal(f.messages.get("301"), expected(message, fb));
      assert.equal(f.messages.get("302"), expected(message, latestSermon));
      assert.equal(f.messages.get("dm-8877331122"),
          expected(message, latestSermon));
      f.replySettings.socialReply = {message: "Enjoy!", revision: 2};
      assert.equal(await f.run(comment(fb, "303")), 200);
      assert.equal(f.messages.get("303"), expected("Enjoy!", fb));
      const original =
        "Here’s the full sermon you requested from CrossPointe Church:";
      f.replySettings.socialReply.message = "Visit evil.test";
      assert.equal(await f.run(comment(fb, "304")), 200);
      assert.equal(f.messages.get("304"), expected(original, fb));
      f.replySettings.offline = true;
      assert.equal(await f.run(comment(fb, "305")), 200);
      assert.equal(f.messages.get("305"), expected(original, fb));
      assert.doesNotMatch(JSON.stringify([...f.docs.values()]),
          /Thanks|Enjoy|evil/);
    });

test("global actions work on unseen posts and DMs on enabled channels only",
    async () => {
      const f = keywordFixture();
      Object.assign(f.workflows.get("GUIDE"), {items: [],
        channels: ["facebook", "instagram"]});
      Object.assign(f.workflows.get("NEXT"), {items: [],
        channels: ["instagram"]});
      const post = {...fb, mediaId: accounts.facebook + "_331"};
      const photo = {...ig, mediaId: "441"};
      const batch = [comment(post, "101", {message: "Guide",
        parent_id: post.mediaId}), comment(photo, "102", {text: "GUIDE"}),
      comment(post, "103", {message: "NEXT"}),
      comment(photo, "104", {text: "PRAY_2"}),
      comment(post, "105", {message: "PRAY_2"}),
      inbox("facebook", " GuIde ", "101", "111"),
      inbox("instagram", "next", "102", "222"),
      inbox("facebook", "NEXT", "103", "333"),
      inbox("instagram", "PRAY_2", "104", "444"),
      inbox("facebook", "pRay_2", "105", "555"),
      inbox("facebook"), inbox("instagram")];
      f.timestamps.set(photo.mediaId, ["102", "104"].map((id) =>
        ({id, timestamp: new Date(clock).toISOString()})));
      assert.equal(await f.run(batch, "wrong"), 401);
      assert.deepEqual(f.keywordReads, []);
      assert.deepEqual(await Promise.all([f.run(batch), f.run(batch)]),
          [200, 200]);
      assert.deepEqual(f.reads, []);
      assert.deepEqual(f.lookups, [photo.mediaId]);
      assert.equal(f.sends.length, 6);
      assert.equal(f.replySettings.reads, 0);
      assert.deepEqual([...f.messages.keys()].sort(),
          ["101", "102", "105", "dm-111", "dm-222", "dm-555"]);
      for (const id of ["101", "102", "105", "dm-111", "dm-555"]) {
        assert.match(f.messages.get(id), /https:\/\/crosspointe\.tv\/guide/);
      }
      assert.match(f.messages.get("dm-222"), /next-step\?source=NEXT/);
      assert.equal(f.docs.size, 6);
    });

test("custom DM rechecks activation, timestamps, destination and test budget",
    async () => {
      const f = keywordFixture({SERMON_REPLY_MODE: "test",
        SERMON_TEST_FACEBOOK_AUTHOR_ID: "42"});
      const dm = (mid, sender = "42", time = clock) =>
        inbox("facebook", "GUIDE", mid, sender, time);
      await f.run([dm("wrong", "43"), dm("stale", "42", clock - 70000)]);
      assert.deepEqual(f.keywordReads, []);
      await f.run(dm("before-update", "42", clock - 11000));
      const guide = f.workflows.get("GUIDE");
      guide.active = false;
      await f.run(dm("paused"));
      guide.active = true;
      guide.url = "https://evil.test";
      await f.run(dm("unsafe"));
      guide.kind = "newsletter";
      await f.run(dm("newsletter"));
      assert.equal(f.docs.size, 0);
      guide.kind = "message";
      await f.run(dm("valid"));
      await f.run(comment(fb, "106"));
      assert.deepEqual(f.sends, [["dm-42", undefined]]);
      assert.equal(f.messages.get("dm-42"), "Your discussion guide");
    });

test("one signed batch keeps clip priority and resolves all other requests",
    async () => {
      let calls = 0;
      const f = fixture([fb], enabled, null, async () => {
        calls++;
        return latestSermon;
      });
      const batch = [comment(fb, "200"), comment(ig, "201"),
        comment({...fb, mediaId: "62276858269_877"}, "202"),
        inbox("facebook"), inbox("instagram")];
      f.timestamps.set(ig.mediaId,
          [{id: "201", timestamp: new Date(clock).toISOString()}]);
      assert.equal(await f.run(batch, "wrong-signature"), 401);
      assert.equal(calls, 0);
      assert.equal(await f.run(batch), 200);
      assert.equal(calls, 1);
      assert.equal(await f.run(batch), 200);
      assert.equal(f.sends.length, 5);
      assert.deepEqual(f.sends.find(([id]) => id === "200"),
          ["200", fb.videoId]);
      assert.equal(f.sends.filter(([, id]) =>
        id === latestSermon.videoId).length, 4);
      assert.deepEqual(f.lookups, [ig.mediaId]);
      const dms = [...f.docs.entries()].filter(([, d]) => d.source === "dm");
      assert.equal(dms.length, 2);
      assert.doesNotMatch(JSON.stringify(dms),
          /8877331122|opaque-mid|mediaId|authorId/);
    });

test("explicit unlink restores latest, paused and broken links stay quiet",
    async () => {
      const routes = [{...fb, videoId: "", active: false, revision: 2}];
      const f = fixture(routes, {...pilot, ...enabled}, null,
          async () => latestSermon);
      await f.run(comment(fb, "200"));
      routes[0] = {...fb, active: false};
      await f.run(comment(fb, "201"));
      routes[0] = {...fb, videoId: "malformed"};
      await f.run(comment(fb, "202"));
      routes.length = 0;
      await f.run(comment(fb, "203"));
      assert.deepEqual(f.sends, [["200", latestSermon.videoId],
        ["203", pilot.SERMON_YOUTUBE_VIDEO_ID]]);
    });

test("unavailable playlist retries without losing or duplicating links",
    async () => {
      let online = false;
      const f = fixture([fb], enabled, null, async () => {
        if (!online) throw new Error("offline");
        return latestSermon;
      });
      const batch = [comment(fb, "200"), inbox("facebook")];
      assert.equal(await f.run(batch), 503);
      assert.deepEqual(f.sends, [["200", fb.videoId]]);
      online = true;
      assert.equal(await f.run(batch), 200);
      assert.deepEqual(f.sends, [["200", fb.videoId],
        ["dm-8877331122", latestSermon.videoId]]);
    });

test("direct and default replies are independently gated", async () => {
  for (const settings of [{}, {...enabled, SERMON_REPLY_MODE: "off"},
    {...enabled, SERMON_REPLY_MODE: "test"}]) {
    let calls = 0;
    const f = fixture([], settings, null, async () => {
      calls++;
      return latestSermon;
    });
    await f.run([comment(fb, "200"), inbox("facebook")]);
    assert.equal(calls, 0);
    assert.equal(f.docs.size, 0);
  }
  for (const key of Object.keys(enabled)) {
    const f = fixture([], {[key]: "true"}, null, async () => latestSermon);
    await f.run([comment(fb, "200"), inbox("facebook")]);
    assert.deepEqual(f.sends, [[key === "SOCIAL_SERMON_DMS" ?
      "dm-8877331122" : "200", latestSermon.videoId]]);
  }
});

test("Firestore deduplicates parallel direct requests without raw sender IDs",
    {skip: !local}, async (t) => {
      const {initializeApp, deleteApp} = await import("firebase-admin/app");
      const {getFirestore} = await import("firebase-admin/firestore");
      const projectId = "demo-dm-" + randomUUID().slice(0, 8);
      const app = initializeApp({projectId}, randomUUID());
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const f = fixture([], enabled, db, async () => latestSermon);
      const dm = inbox("instagram");
      assert.deepEqual(await Promise.all([f.run(dm), f.run(dm)]), [200, 200]);
      assert.equal(f.sends.length, 1);
      const result = await db.collection("centralSermonReceipts").get();
      assert.equal(result.size, 1);
      const row = result.docs[0].data();
      assert.equal(row.source, "dm");
      assert.equal(row.reply.status, "accepted");
      assert.doesNotMatch(JSON.stringify(row), /8877331122|opaque-mid/);

      Object.assign(f.env, {SOCIAL_KEYWORD_REPLIES: "true",
        KEYWORD_ANALYTICS_FROM: f.env.SERMON_REPLY_FROM});
      await db.collection("centralSocialWorkflows").doc("GUIDE").create({
        keyword: "GUIDE", active: true, revision: 3, channels: ["instagram"],
        items: [], updatedAt: new Date(clock - 10000), kind: "link",
        message: "Discussion guide", url: "https://crosspointe.tv/guide",
      });
      const guide = inbox("instagram", "Guide", "opaque-guide-mid");
      const batch = [dm, guide];
      assert.deepEqual(await Promise.all([f.run(batch), f.run(batch)]),
          [200, 200]);
      assert.equal(f.sends.length, 2);
      const activity = await db.collection("centralKeywordActivity").get();
      assert.equal(activity.size, 1);
      const metric = activity.docs[0].data();
      assert.equal(metric.keyword, "GUIDE");
      assert.equal(metric.platform, "instagram");
      assert.equal(metric.source, "dm");
      assert.equal(metric.status, "accepted");
      const receipts = await db.collection("centralSermonReceipts").get();
      const custom = receipts.docs.map((d) => d.data())
          .find((r) => r.keyword === "GUIDE");
      assert.equal(custom.revision, 3);
      assert.equal(custom.source, "dm");
      assert.doesNotMatch(JSON.stringify([custom, metric]),
          /8877331122|opaque|mediaId|authorId|sermonUrl|Discussion guide/);
    });

test("plan lookup outage allows known replies and retries the missing link",
    async () => {
      const fallback = async () => ({videoId: ig.videoId});
      const f = fixture([fb], {SOCIAL_SERMON_FALLBACK: "true"}, undefined,
          fallback, async () => {
            throw new Error("Meta unavailable");
          });
      const other = {...fb, mediaId: "62276858269_2"};
      const batch = [comment(fb, "10"), comment(other, "11")];
      assert.equal(await f.run(batch), 503);
      assert.equal(await f.run(batch), 503);
      assert.deepEqual(f.sends, [["10", fb.videoId]]);
    });

test("a deleted match cannot claim a social send", async () => {
  const f = keywordFixture();
  const run = f.db.runTransaction;
  f.db.runTransaction = (work) => {
    f.workflows.set("GUIDE", {deleted: true, revision: 2});
    return run(work);
  };
  assert.equal(await f.run(comment(fb, "9876", {message: "GUIDE"})), 200);
  assert.equal(f.sends.length + f.docs.size, 0);
});
