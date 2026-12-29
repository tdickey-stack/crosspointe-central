import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import test from "node:test";
import {seedPlan} from "../devotional-seed.js";
import {combine} from "./keyword-analytics.js";
import {createSermonLinksApi} from "./sermon-links.js";
import {accounts} from "./sermon-reply.js";
import {createSermonWebhook} from "./sermon-webhook.js";
import {resolveSocialLink} from "./test-keyword-link.js";

const clock = Date.parse(seedPlan.publishedAt) + 86400000;
const editor = {active: true, pageAccess: {keywordManager: "edit"}};
const viewer = {active: true, pageAccess: {keywordManager: "view"}};
const facebook = {platform: "facebook", mediaId: accounts.facebook + "_11",
  caption: "Facebook post", publishedAt: seedPlan.publishedAt,
  url: "https://www.facebook.com/example/posts/11/"};
const instagram = {platform: "instagram", mediaId: "22",
  caption: "Instagram reel", publishedAt: seedPlan.publishedAt,
  url: "https://www.instagram.com/reel/abc/"};
const another = {...facebook, mediaId: accounts.facebook + "_33"};
const list = {action: "listDevotionals"};
const path = "/api/devotionals";
const other = {...seedPlan, id: "new-plan", title: "Next", revision: 0,
  reply: "Start today.\n\nPick up where you left off.", button: "Begin now"};

// A serialized transaction queue with atomic writes, missing document
// snapshots, duplicate-create errors and Firestore's reads-before-writes rule.
function store() {
  const rows = new Map();
  let queue = Promise.resolve();
  const create = (key, value) => {
    if (rows.has(key)) throw Object.assign(new Error(), {code: 6});
    rows.set(key, value);
  };
  function collection(name) {
    const doc = (id) => {
      const key = name + "/" + id;
      const ref = {id, key, get: async () => ({
        ref, id, exists: rows.has(key),
        data: () => structuredClone(rows.get(key)),
      }), create: async (value) => create(key, value),
      update: async (value) => Object.assign(rows.get(key), value)};
      return ref;
    };
    const get = async () => ({docs: await Promise.all([...rows.keys()]
        .filter((key) => key.startsWith(name + "/"))
        .map((key) => doc(key.split("/").at(-1)).get()))});
    return {doc, get, select: () => ({get})};
  }
  function runTransaction(fn) {
    const result = queue.then(async () => {
      const writes = [];
      const get = (ref) => {
        assert.equal(writes.length, 0);
        return ref.get();
      };
      const value = await fn({
        get, getAll: (...refs) => Promise.all(refs.map(get)),
        create: (ref, data) => writes.push(() => create(ref.key, data)),
        set: (ref, data) => writes.push(() =>
          rows.set(ref.key, structuredClone(data))),
        delete: (ref) => writes.push(() => rows.delete(ref.key)),
      });
      writes.forEach((apply) => apply());
      return value;
    });
    queue = result.catch(() => {});
    return result;
  }
  return {rows, collection, runTransaction};
}

function fixture() {
  const db = store();
  const uid = "staff";
  const profile = "centralAdmin/root/users/" + uid;
  db.rows.set(profile, editor);
  const state = {clips: [facebook, instagram, another], loads: 0};
  const handler = createSermonLinksApi({db, now: () => clock,
    verifyToken: async (token) => ({uid, approvalsGuest: token === "guest"}),
    pageToken: () => "fake",
    postCatalog: async () => {
      state.loads++;
      if (state.revoke) db.rows.set(profile, viewer);
      return {clips: state.clips};
    }});
  async function request(body, status = 200, options = {}) {
    const res = {code: 200, set() {}, status(code) {
      this.code = code;
      return this;
    }, json(value) {
      this.value = value;
    }};
    await handler({method: "POST", path: "/api/sermon-links", body,
      headers: {authorization: "Bearer editor"}, ...options}, res);
    assert.equal(res.code, status, JSON.stringify(res.value));
    return res.value;
  }
  return {db, state, profile, request,
    save: (plan, publish, status) =>
      request({action: "saveDevotional", plan, publish}, status),
    publicList: () => request(list, 200, {method: "GET", path, headers: {}})};
}

test("only the public GET bypasses active Keyword Manager access", async () => {
  const {db, profile, request, save, publicList} = fixture();
  await request(list, 405, {method: "GET"});
  await request(list, 405, {method: "GET", path: path + "/admin"});
  await request(list, 405, {path});
  await request(list, 401, {headers: {}});
  await request(list, 401, {headers: {authorization: "Bearer guest"}});
  db.rows.set(profile, {...editor, active: false});
  await request(list, 403);
  assert.deepEqual(await publicList(), {plans: [], currentId: ""});
  db.rows.set(profile, viewer);
  assert.equal((await request(list)).canEdit, false);
  await save(other, true, 403);
  db.rows.set(profile, editor);
  assert.equal((await request(list)).canEdit, true);
  const workflow = {keyword: "READ", kind: "message", message: "Private",
    channels: ["facebook"], items: [], revision: 0, active: true};
  await request({action: "saveWorkflow", workflow}, 400);
  await request({action: "deleteWorkflow", keyword: "READ", confirm: "READ",
    revision: 1}, 400);
});

test("validates content, safe URLs, post IDs and explicit publication",
    async () => {
      const {save, state, request} = fixture();
      const day = other.days[0];
      const item = (changes) => ({days: [{...day, ...changes}]});
      await request({action: "saveDevotional", plan: other}, 400);
      for (const changes of [{id: "One/Two"}, {id: "one--two"},
        {revision: -1}, {revision: "0"}, {days: []}, {days: [day, day]},
        item({refs: []}), item({refs: ["INVALID.3"]}), item({body: ""}),
        item({refs: ["Romans 1:16", "ROM.1.16"]}),
        item({reflect: ""}), item({respond: ""}),
        item({body: "x".repeat(12001)}), {reply: "Try https://evil.test/"},
        {reply: ""}, {button: "x".repeat(21)}, {button: "Open\nlink"},
        {posts: [instagram, instagram]}, {posts: [null]},
        {posts: [{platform: "facebook", mediaId: "999_777"}]}]) {
        await save({...other, ...changes}, true, 400);
      }
      for (const url of ["javascript:alert(1)", "http://example.com",
        "https://name:pw@example.com/", "//example.com", "/local/file",
        "https://example.com/?access_token=secret"]) {
        await save({...other, artwork: url}, true, 400);
        await save({...other, ...item({links: [{label: "Link", url}]})},
            false, 400);
      }
      await save({...other, posts: [{...instagram, mediaId: "99"}]}, true, 409);
      state.revoke = true;
      await save({...other, posts: [instagram]}, true, 403);
      assert.equal((await request(list)).plans.length, 1);
    });

test("drafts, republishing and trusted metadata preserve public history",
    async () => {
      const {request, save, publicList, state} = fixture();
      const initial = await publicList();
      assert.deepEqual(initial, {plans: [], currentId: ""});
      const seed = (await request(list)).plans[0];
      assert.equal(seed.hasDraft, true);
      assert.equal(seed.publishedAt, "");
      assert.equal(seed.days[0].refs[0], "ACT.21.27-22.22");
      const seedDraft = await save({...seedPlan, title: "Draft title"}, false);
      assert.equal(seedDraft.plan.hasDraft, true);
      assert.equal(seedDraft.plan.revision, seedPlan.revision + 1);
      const draft = await save({...other, days: [], reply: "", button: "",
        posts: [{...facebook, caption: "forged"}, instagram]}, false);
      assert.equal(draft.currentId, "");
      assert.deepEqual(draft.plan.posts, [facebook, instagram]);
      assert.deepEqual(draft.plan.publishedPosts, []);
      assert.deepEqual(await publicList(), initial);
      assert.equal((await request(list)).plans.length, 2);
      await save(seedPlan, true, 409);
      await save(other, true, 409);
      state.clips = [];
      const links = [{label: "More", url: "https://example.org/articles"}];
      const result = await save({...other, revision: draft.plan.revision,
        posts: draft.plan.posts, publishedAt: "2099-01-01T00:00:00Z",
        days: [{...other.days[0], refs: ["Romans 1:16-17"], internal: true,
          links: [{...links[0], internal: true}]}]}, true);
      assert.equal(state.loads, 1);
      assert.equal(result.currentId, other.id);
      assert.equal(result.plan.hasDraft, false);
      assert.deepEqual(result.plan.publishedPosts, [facebook, instagram]);
      const live = await publicList();
      assert.equal(live.currentId, other.id);
      assert.equal(live.plans[0].publishedAt, new Date(clock).toISOString());
      assert.deepEqual(live.plans[0].days[0].refs, ["ROM.1.16-17"]);
      assert.deepEqual(live.plans[0].days[0].links, links);
      assert.deepEqual(live.plans[1], initial.plans[0]);
      assert.doesNotMatch(JSON.stringify(live),
          /internal|posts|reply|button|revision|hasDraft|updatedBy|updatedAt/i);
      await save({...result.plan, posts: [], title: "Never public"}, false);
      assert.deepEqual(await publicList(), live);
      const published = await save(seedDraft.plan, true);
      assert.equal(published.currentId, seedPlan.id);
      const after = await publicList();
      assert.equal(after.currentId, seedPlan.id);
      assert.equal(after.plans[0].title, "Draft title");
      assert.deepEqual(after.plans[1], live.plans[0]);
    });

test("post reservations survive draft removal and prevent competing publishes",
    async () => {
      const {save, request} = fixture();
      const first = await save({...seedPlan, posts: [facebook]}, true);
      const draft = await save({...first.plan, posts: [instagram]}, false);
      assert.deepEqual(draft.plan.publishedPosts, [facebook]);
      for (const post of [facebook, instagram]) {
        await save({...other, posts: [post]}, true, 409);
      }
      await save(draft.plan, true);
      const race = ["one", "two"].map((id) => request({
        action: "saveDevotional", plan: {...other, id, posts: [facebook]},
        publish: true,
      }, id === "one" ? 200 : 409));
      await Promise.all(race);
      assert.equal((await request(list)).plans.length, 2);
    });

function webhook(db) {
  const sent = [];
  const time = clock + 60000;
  const env = {SERMON_REPLY_MODE: "live", SOCIAL_KEYWORD_REPLIES: "true",
    SOCIAL_SERMON_FALLBACK: "true", SERMON_REPLY_FROM: seedPlan.publishedAt,
    KEYWORD_ANALYTICS_FROM: seedPlan.publishedAt, KEYWORD_TRACK_LINKS: "true"};
  const handler = createSermonWebhook({db, env, useRoutes: true,
    pageToken: () => "test", appSecret: () => "fixture", now: () => time,
    fetchImpl: async (_, options) => {
      if (options.method === "GET") {
        return Response.json({data: [{id: "24",
          timestamp: new Date(time).toISOString()}]});
      }
      sent.push(JSON.parse(options.body));
      return Response.json({message_id: "ok"});
    }});
  async function run(events) {
    const rawBody = Buffer.from(JSON.stringify(events));
    const mac = createHmac("sha256", "fixture").update(rawBody).digest("hex");
    const code = await handler({method: "POST", rawBody,
      get: () => "sha256=" + mac}, {set() {}, status: (n) => ({end: () => n})});
    assert.equal(code, 200);
  }
  function event({platform, mediaId}, id, dm = false, timestamp = time) {
    const account = accounts[platform];
    const fb = platform === "facebook";
    const entry = {id: account, time: timestamp};
    if (dm) {
      entry.messaging = [{recipient: {id: account}, sender: {id: "9001"},
        timestamp, message: {mid: id, text: "  reAd "}}];
    } else {
      const fields = fb ? {item: "comment", verb: "add", message: "READ",
        comment_id: id, post_id: mediaId, created_time: timestamp / 1000} :
        {id, text: "Read", media: {id: mediaId}};
      entry.changes = [{field: fb ? "feed" : "comments",
        value: {...fields, from: {id: "9001"}}}];
    }
    return {object: fb ? "page" : "instagram", entry: [entry]};
  }
  const check = async (id, plan) => {
    const reply = sent.find(({recipient}) => (recipient.comment_id ||
      "dm-" + recipient.id) === id);
    assert.ok(reply, "Missing reply " + id);
    const button = reply.message.attachment?.payload;
    const message = (button ? button.text : reply.message.text);
    const url = button ? button.buttons[0].url : message.split("\n").at(-1);
    assert.equal(message, button ? plan.reply : plan.reply + "\n" + url);
    if (button) assert.equal(button.buttons[0].title, plan.button);
    assert.equal(await resolveSocialLink(db, url),
        "https://central.crosspointe.tv/bible?devotional=" + plan.id);
  };
  return {run, event, sent, env, check};
}

test("READ stays silent while plans are drafts and respects opt-in",
    async () => {
      const {db, save} = fixture();
      const {run, event, sent, env, check} = webhook(db);
      const draft = await save({...seedPlan, reply: "Unpublished"}, false);
      await save({...other, posts: [instagram]}, false);
      const dm = event(instagram, "private-id", true);
      env.SOCIAL_KEYWORD_REPLIES = "false";
      await run(dm);
      assert.equal(sent.length, 0);
      env.SOCIAL_KEYWORD_REPLIES = "true";
      await run([dm, event(instagram, "24"), event(facebook, "25")]);
      await run(dm);
      assert.equal(sent.length, 0);
      sent.length = 0;
      await save(draft.plan, true);
      await run(event(facebook, "another-id", true));
      assert.equal(sent.length, 1);
      await check("dm-9001", draft.plan);
    });

test("READ matches only published posts, while DMs use the latest plan",
    async () => {
      const {db, save} = fixture();
      const {run, event, sent, check} = webhook(db);
      const old = await save({...seedPlan, posts: [facebook, instagram]}, true);
      await save({...other, posts: [another]}, true);
      const draft = await save({...old.plan, reply: "Private", posts: []},
          false);
      const batch = [event(facebook, "23"), event(instagram, "24"),
        event(another, "25"), event({...instagram, mediaId: "999"}, "26"),
        event(facebook, "private-mid", true),
        event(facebook, "27", false, clock - 1000)];
      await run(batch);
      await run(batch);
      assert.equal(sent.length, 4);
      await check("23", seedPlan);
      await check("24", seedPlan);
      await check("25", other);
      await check("dm-9001", other);
      const rows = (await db.collection("centralKeywordActivity").get()).docs
          .map((item) => item.data());
      assert.equal(rows.length, 4);
      assert.equal(rows.filter((r) => r.source === "dm").length, 1);
      const fb = rows.filter((r) => r.mediaId === facebook.mediaId);
      assert.equal(fb.length, 1);
      assert.ok(rows.every((r) => r.keyword === "READ" && r.target &&
        r.status === "accepted" && !r.authorId && !r.commentId));
      assert.ok(combine({}, null, null, null, true).rows.some(
          (r) => r.keyword === "READ"));
      sent.length = 0;
      await save(draft.plan, true);
      await run([event(facebook, "28"), event(instagram, "29"),
        event(instagram, "next-mid", true)]);
      assert.equal(sent.length, 1);
      await check("dm-9001", draft.plan);
    });
