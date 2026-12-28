import {resolveSocialLink} from "./test-keyword-link.js";
import test from "node:test";
import assert from "node:assert/strict";
import {createHmac, randomUUID} from "node:crypto";
import {createSermonLinksApi} from "./sermon-links.js";
import {createSermonWebhook} from "./sermon-webhook.js";
import {createPlanSync, listPlans} from "./sermon-plans.js";
import {accounts} from "./sermon-reply.js";
import {readRoutes, routeKey} from "./sermon-routes.js";

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");
const editor = {active: true, pageAccess: {planner: "edit"}};
const viewer = {active: true, pageAccess: {planner: "view"}};
const start = Date.parse("2027-03-07T15:00:00Z");
const iso = (minutes) => new Date(start + minutes * 60000).toISOString();
const video = {videoId: "video1234_-", title: "Hope this Sunday",
  scheduledAt: iso(40), short: true};
const caption = "Hope for this week. Comment SERMON for the full message.";
const plan = {action: "plan", platforms: ["facebook", "instagram"],
  scheduledAt: iso(20), caption, videoId: video.videoId};
const fb = {platform: "facebook", mediaId: accounts.facebook + "_100",
  caption, publishedAt: iso(20), url: "https://www.facebook.com/reel/200/"};
const ig = {platform: "instagram", mediaId: "200", caption,
  publishedAt: iso(19), url: "https://www.instagram.com/reel/ABC/"};

async function checkSentVideo({sent, db}) {
  const {message} = JSON.parse(sent[0]);
  const link = message.attachment?.payload.buttons[0].url ||
    message.text.split("\n").pop();
  assert.equal(await resolveSocialLink(db, link),
      "https://www.youtube.com/watch?v=" + video.videoId);
}

async function fixture(t) {
  const {initializeApp, deleteApp} = await import("firebase-admin/app");
  const {getFirestore} = await import("firebase-admin/firestore");
  const projectId = "demo-plans-" + randomUUID().slice(0, 8);
  const app = initializeApp({projectId}, randomUUID());
  const db = getFirestore(app);
  t.after(async () => {
    await db.terminate();
    await deleteApp(app);
  });
  const user = db.collection("centralAdmin/root/users").doc("editor");
  await user.set(editor);
  const f = {db, user, minutes: 0, clips: [], public: false, sent: []};
  const now = () => start + f.minutes * 60000;
  const env = {SERMON_REPLY_MODE: "live", SERMON_REPLY_FROM: iso(-1),
    SOCIAL_SERMON_FALLBACK: "true"};
  const catalog = async () => ({clips: f.clips,
    unavailable: f.unavailable || []});
  const uploads = Object.assign(async (videos) => videos, {
    scheduled: async () => f.public ? [] : [video],
    lookup: async (id) => id === video.videoId ? video : null,
    published: async (ids) => {
      assert.deepEqual(ids, [video.videoId]);
      if (f.duringCheck) await f.duringCheck();
      return f.public ? [{videoId: video.videoId, title: "Public title"}] : [];
    },
  });
  f.upcoming = [];
  const api = createSermonLinksApi({db, now, env, catalog, uploads,
    upcomingCatalog: async () => ({clips: f.upcoming,
      unavailable: f.upcomingUnavailable || []}),
    verifyToken: async () => ({uid: "editor"}), pageToken: () => "mock",
    videos: async () => [], verify: async () => null});
  f.request = async (body, status = 200) => {
    const response = {code: 200, set() {}, status(code) {
      this.code = code;
      return this;
    }, json(data) {
      this.body = data;
    }};
    await api({method: "POST", headers: {authorization: "Bearer mock"},
      body}, response);
    assert.equal(response.code, status, JSON.stringify(response.body));
    return response.body;
  };
  f.route = (clip) => db.collection("centralSermonLinks")
      .doc(routeKey(clip.platform, clip.mediaId));
  f.sync = createPlanSync({db, now, env, reels: catalog, uploads});
  const handler = createSermonWebhook({preparationMs: 5000,
    db, now, env, useRoutes: true,
    syncPlans: f.sync, appSecret: () => "mock", pageToken: () => "mock",
    latest: async () => ({videoId: "wrong1234_-"}),
    fetchImpl: async (url, init) => {
      if (init.method === "GET") {
        return Response.json({data: [{id: f.instagramId,
          timestamp: iso(f.minutes)}]});
      }
      f.sent.push(init.body);
      return Response.json({message_id: "test"});
    }});
  f.comment = async (id, code = 200, instagram = false) => {
    const value = {item: "comment", verb: "add", message: "SERMON",
      comment_id: id, post_id: fb.mediaId, from: {id: "42"},
      created_time: now() / 1000};
    f.instagramId = id;
    const rawBody = Buffer.from(JSON.stringify(instagram ?
      {object: "instagram", entry: [{id: accounts.instagram, time: now(),
        changes: [{field: "comments", value: {id, text: "SERMON",
          from: {id: "42"}, media: {id: ig.mediaId}}}]}]} :
      {object: "page", entry: [
        {id: accounts.facebook, changes: [{field: "feed", value}]}]}));
    const signature = createHmac("sha256", "mock").update(rawBody)
        .digest("hex");
    await handler({method: "POST", rawBody, get: () => "sha256=" + signature},
        {set() {}, status(result) {
          assert.equal(result, code);
          return {end() {}};
        }});
  };
  return f;
}

test("plans validate both platforms and keep private data editor-only",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      const {request, user} = f;
      for (const invalid of [{platforms: []}, {platforms: ["youtube"]},
        {platforms: ["facebook", "facebook"]}, {caption: "bad"},
        {scheduledAt: iso(-1)}, {videoId: "other1234_-"}]) {
        await request({...plan, ...invalid}, 400);
      }
      const {plans} = await request({...plan, title: "forged"});
      assert.equal(plans.length, 2);
      assert.equal(plans[0].title, video.title);
      await request({...plan, scheduledAt: iso(25)}, 409);
      assert.deepEqual((await request({action: "list"})).scheduledVideos,
          [video]);
      await user.set(viewer);
      const view = await request({action: "list"});
      assert.deepEqual(view.plans, []);
      assert.deepEqual(view.scheduledVideos, []);
      await request(plan, 403);
      await request({action: "verify", videoId: video.videoId}, 403);
      const cancel = {action: "cancelPlan", id: plans[0].id};
      await request(cancel, 403);
      await user.set(editor);
      await request(cancel);
      await request(cancel, 409);
      f.minutes = 20;
      f.clips = [fb, ig];
      await f.sync();
      assert.equal((await f.route(fb).get()).exists, false);
      assert.equal((await f.route(ig).get()).data().pending, true);
    });

test("first comment and scheduler hold both links until public",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      await f.request(plan);
      f.minutes = 20;
      f.clips = [fb, ig];
      await f.comment("123");
      assert.deepEqual(f.sent, []);
      assert.equal((await listPlans(f.db)).length, 1);
      await f.sync();
      assert.equal((await listPlans(f.db)).length, 0);
      const list = await f.request({action: "list"});
      assert.ok(list.clips.every((c) => c.pending &&
        c.videoId === video.videoId && c.scheduledAt === video.scheduledAt));
      await f.user.set(viewer);
      const view = await f.request({action: "list"});
      assert.ok(!JSON.stringify(view).includes(video.videoId));
      await f.user.set(editor);
      f.minutes = 41;
      await f.sync();
      assert.equal((await f.route(ig).get()).data().active, false);
      f.public = true;
      f.minutes = 45;
      await f.sync();
      const linked = (await f.route(ig).get()).data();
      assert.equal(linked.active, true);
      assert.equal(linked.revision, 2);
      assert.equal(linked.nextCheckAt, undefined);
      await f.comment("124");
      await f.comment("124");
      assert.equal(f.sent.length, 1);
      await checkSentVideo(f);
    });

test("ambiguous or missing clips stay unresolved, manual choices win",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      await f.request(plan);
      f.minutes = 21;
      f.public = true;
      f.unavailable = ["facebook"];
      await f.comment("101", 503);
      f.unavailable = [];
      f.clips = [fb, {...fb, mediaId: accounts.facebook + "_101"},
        {...ig, caption: caption + "!"}];
      await f.comment("102");
      f.clips = [{...fb, caption: caption + "!"}];
      await f.comment("103");
      assert.deepEqual(f.sent, []);
      assert.equal((await listPlans(f.db)).length, 2);
      await f.route(fb).set({...fb, active: false, videoId: "", revision: 3});
      f.clips = [fb, {...ig, publishedAt: iso(31)}];
      await f.sync();
      assert.equal((await f.route(fb).get()).data().revision, 3);
      assert.equal((await f.route(ig).get()).exists, false);
      f.clips = [fb, ig];
      await f.sync();
      assert.equal((await f.route(ig).get()).data().active, true);
      assert.equal((await listPlans(f.db)).length, 1);
    });

test("published Reel can reserve a scheduled Short, then safely unlink",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      f.clips = [fb];
      const save = {action: "save", videoId: video.videoId,
        items: [{...fb, revision: 0, videoId: ""}]};
      const {updates} = await f.request(save);
      assert.equal(updates[0].pending, true);
      const routes = await readRoutes(f.db, [fb]);
      await f.request({...save, items: updates, videoId: ""});
      f.public = true;
      await f.sync([fb], routes);
      const stored = (await f.route(fb).get()).data();
      assert.equal(stored.videoId, "");
      assert.equal(stored.pending, undefined);
      assert.equal(stored.active, false);
    });

test("stale unmatched plans expire without changing an active link",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      await f.request(plan);
      f.minutes = 20;
      f.public = true;
      f.clips = [fb];
      await f.sync();
      assert.equal((await listPlans(f.db)).length, 1);
      f.minutes = 31 * 24 * 60;
      f.clips.push(ig);
      await f.sync();
      assert.equal((await listPlans(f.db)).length, 0);
      assert.equal((await f.route(fb).get()).data().active, true);
      assert.equal((await f.route(ig).get()).exists, false);
    });

const scheduled = {...fb, scheduledAt: "", publishedAt: "", uploadedAt: iso(-5),
  thumbnail: "https://images.fbcdn.net/cover.jpg"};
const reserve = {action: "saveUpcoming", videoId: video.videoId,
  items: [{...scheduled, caption: "forged", revision: 0, videoId: ""}]};

test("Scheduled mirrors Published without leaking unpublished Reel data",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      await f.user.set({active: true,
        pageAccess: {planner: "none", keywordManager: "edit"}});
      f.upcoming = [scheduled];
      const {upcomingClips} = await f.request({action: "list"});
      assert.equal(upcomingClips.length, 1);
      assert.equal(upcomingClips[0].scheduledAt, "");
      assert.equal(upcomingClips[0].thumbnail, scheduled.thumbnail);
      await f.request({...reserve, videoId: "foreign1234"}, 400);
      await f.request({...reserve, items: [...reserve.items,
        {...ig, revision: 0, videoId: ""}]}, 409);
      assert.equal((await f.route(fb).get()).exists, false);
      const {updates} = await f.request(reserve);
      assert.equal(updates[0].caption, caption);
      assert.equal(updates[0].pending, true);
      assert.equal(updates[0].videoScheduledAt, video.scheduledAt);
      const data = (await f.route(fb).get()).data();
      assert.equal(data.active, false);
      assert.equal(data.thumbnail, undefined);
      await f.request(reserve, 409);
      await f.request({...reserve, action: "save", items: updates}, 409);
      await f.user.set({active: true,
        pageAccess: {planner: "admin", keywordManager: "view"}});
      await f.request(reserve, 403);
      const view = await f.request({action: "list"});
      assert.equal(view.upcomingClips, undefined);
      assert.ok(!JSON.stringify(view).includes(caption));
      assert.ok(!JSON.stringify(view).includes(video.videoId));
      await f.user.set(editor);
      f.upcoming = [];
      f.upcomingUnavailable = ["facebook"];
      const outage = await f.request({action: "list"});
      assert.equal(outage.upcomingUnavailable, true);
      assert.equal(outage.upcomingClips[0].missing, true);
      await f.request({...reserve, items: updates}, 409);
      await f.request({...reserve, items: updates, videoId: ""});
      assert.equal((await f.route(fb).get()).exists, false);
    });

test("first Facebook comment publishes exact ID and both pending routes",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      f.upcoming = [scheduled];
      await f.request(reserve);
      f.clips = [{...fb, mediaId: accounts.facebook + "_101"}];
      f.minutes = 20;
      await f.sync();
      assert.equal((await f.route(fb).get()).data().upcoming, true);
      const edited = "Caption changed after scheduling.";
      f.clips = [{...fb, caption: edited}, {...ig, caption: edited}];
      await f.comment("1201");
      assert.deepEqual(f.sent, []);
      for (const c of [fb, ig]) {
        const route = (await f.route(c).get()).data();
        assert.equal(route.pending, true);
        assert.equal(route.active, false);
        assert.equal(route.caption, edited);
      }
      f.minutes = 41;
      f.public = true;
      await f.sync();
      const list = await f.request({action: "list"});
      assert.equal(list.upcomingClips.length, 0);
      assert.equal(list.clips.length, 2);
      assert.ok(list.clips.every((c) => !c.pending &&
        c.videoId === video.videoId));
      await f.comment("1202");
      assert.equal(f.sent.length, 1);
      await checkSentVideo(f);
    });

test("Instagram can appear before Facebook without a premature link",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      f.upcoming = [scheduled];
      await f.request(reserve);
      f.minutes = 19;
      f.public = true;
      f.clips = [ig];
      const held = await f.sync([ig], new Map());
      assert.equal(held.get(routeKey("instagram", ig.mediaId)).active, false);
      assert.equal((await f.route(ig).get()).exists, false);
      f.minutes = 20;
      f.clips = [ig, {...fb, caption: "  " + caption.toUpperCase()}];
      const matched = await f.sync([ig], new Map());
      assert.equal(matched.get(routeKey("instagram", ig.mediaId)).active, true);
      assert.equal((await f.route(fb).get()).data().active, true);
    });

test("later Instagram copy uses actual publish time and the full caption",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      f.upcoming = [scheduled];
      await f.request(reserve);
      f.minutes = 20;
      f.public = true;
      const full = "Caption ".repeat(80) + "Sunday";
      f.clips = [{...fb, caption: full}];
      await f.sync();
      const waiting = (await f.request({action: "list"})).clips[0];
      assert.equal(waiting.instagramMatch, "waiting");
      f.minutes = 30;
      f.clips.push({...ig, publishedAt: iso(30), caption: full + "!"});
      await f.sync();
      assert.equal((await f.route(ig).get()).exists, false);
      const held = await f.sync([ig], new Map());
      assert.equal(held.get(routeKey("instagram", ig.mediaId)).active, false);
      f.clips[1].caption = full;
      await f.sync();
      assert.equal((await f.route(ig).get()).data().videoId, video.videoId);
      assert.equal((await f.route(fb).get()).data().autoInstagram, false);
    });

test("duplicate captions on either side and late Reels require review",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      f.upcoming = [scheduled];
      await f.request(reserve);
      f.public = true;
      f.minutes = 30;
      f.clips = [fb, ig, {...ig, mediaId: "300"}];
      await f.sync();
      assert.equal((await f.route(ig).get()).exists, false);
      f.clips = [fb, ig, {...fb, mediaId: accounts.facebook + "_102"}];
      await f.sync();
      assert.equal((await f.route(ig).get()).exists, false);
      f.minutes = 81;
      f.clips = [fb, {...ig, publishedAt: iso(31)}];
      await f.sync();
      assert.equal((await f.route(ig).get()).exists, false);
      assert.equal((await f.route(fb).get()).data().instagramMatch, "review");
    });

test("automatic pairing respects prior Instagram decisions",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      f.upcoming = [scheduled];
      await f.request(reserve);
      const manual = {...ig, active: false, videoId: "", revision: 4};
      await f.route(ig).set(manual);
      f.public = true;
      f.minutes = 20;
      f.clips = [fb, ig];
      await f.sync();
      assert.deepEqual((await f.route(ig).get()).data(), manual);
      assert.equal((await f.route(fb).get()).data().active, true);
    });

test("first signed Instagram comment uses the reserved video exactly once",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      f.upcoming = [scheduled];
      await f.request(reserve);
      f.public = true;
      f.minutes = 20;
      f.clips = [fb, ig];
      f.unavailable = ["instagram"];
      await f.comment("1210", 503, true);
      assert.deepEqual(f.sent, []);
      f.unavailable = [];
      await f.comment("1210", 200, true);
      await f.comment("1210", 200, true);
      assert.equal(f.sent.length, 1);
      await checkSentVideo(f);
      assert.doesNotMatch(f.sent[0], /wrong1234_-/);
    });

test("a cancellation during the publication check cannot recreate a link",
    {skip: !local}, async (t) => {
      const f = await fixture(t);
      f.upcoming = [scheduled];
      const {updates} = await f.request(reserve);
      f.public = true;
      f.minutes = 20;
      f.clips = [fb, ig];
      f.duringCheck = () =>
        f.request({...reserve, videoId: "", items: updates});
      await f.sync();
      for (const clip of [fb, ig]) {
        assert.equal((await f.route(clip).get()).exists, false);
      }
    });
