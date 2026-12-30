import assert from "node:assert/strict";
import {createHmac, randomUUID} from "node:crypto";
import test from "node:test";
import {seedPlan} from "../devotional-seed.js";
import {
  devotionalWorkflow, getPublishedPlan, getStatsPlan, saveDevotional,
} from "./devotionals.js";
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
    // Apply both top-level and nested release-only projections.
    const select = (...fields) => ({get: async () => {
      const {docs} = await get();
      return {docs: docs.map((row) => ({...row, data() {
        const data = row.data();
        const view = {};
        for (const path of fields) {
          const [first, second] = path.split(".");
          if (!second) view[first] = data[first];
          else if (data[first]?.[second] !== undefined) {
            view[first] ||= {};
            view[first][second] = data[first][second];
          }
        }
        return view;
      }}))};
    }});
    return {doc, get, select};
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
  const state = {clips: [facebook, instagram, another], loads: 0, time: clock};
  const now = () => state.time;
  const handler = createSermonLinksApi({db, now,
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
    workflow: (match = {direct: true}) => db.runTransaction((tx) =>
      devotionalWorkflow(db, tx, match, now)),
    change: (plan, operation, scheduledAt, status = 200) =>
      request({action: "saveDevotional", plan, operation, scheduledAt}, status),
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
        item({refs: []}), item({refs: ["INVALID.3"]}), item({body: 42}),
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

function webhook(db, time = clock + 60000) {
  const sent = [];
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

const iso = (ms) => new Date(ms).toISOString();

test("days without thoughts can be scheduled and published with all three Rs",
    async () => {
      const {change, state, publicList} = fixture();
      const days = other.days.map((day, i) => ({
        ...day, body: ["", " \n ", undefined][i],
      }));
      const draft = await change({...other, days}, "draft");
      const due = clock + 1000;
      await change(draft.plan, "schedule", iso(due));
      assert.deepEqual((await publicList()).plans, []);
      state.time = due;
      const expected = days.map((day) => ({...day, body: ""}));
      assert.deepEqual((await publicList()).plans[0].days, expected);
      await change({...other, id: "immediate", days}, "publish");
      assert.deepEqual((await publicList()).plans[0].days, expected);
    });

test("Unashamed stays private even with stale routes", async () => {
  const {db, request, publicList, workflow, change} = fixture();
  const old = {...seedPlan, posts: [facebook], title: "Edited preview"};
  db.rows.set("centralDevotionals/" + old.id, {published: old});
  const pointer = {planId: old.id, publishedAt: old.publishedAt};
  db.rows.set("centralDevotionalRouting/current", pointer);
  db.rows.set("centralDevotionalRouting/facebook_" + facebook.mediaId, pointer);
  assert.deepEqual(await publicList(), {plans: [], currentId: ""});
  assert.equal(await getPublishedPlan(db, old.id, () => clock), null);
  assert.equal(await workflow(), undefined);
  assert.equal(await workflow(facebook), undefined);
  const {plans: [plan]} = await request(list);
  assert.equal(plan.title, old.title);
  assert.equal(plan.hasDraft, true);
  assert.equal(plan.publishedAt, "");
  assert.equal((await change(plan, "draft")).currentId, "");
});

test("schedule requires a complete plan, explicit action and future UTC time",
    async () => {
      const {request, change, state, publicList} = fixture();
      const future = iso(clock + 1000);
      for (const value of [undefined, null, true, clock + 1000, "", "soon",
        iso(clock - 1), iso(clock), "2027-01-05T08:00",
        "2027-02-30T12:00:00.000Z", "2027-01-05T08:00:00-06:00"]) {
        await change(other, "schedule", value, 400);
      }
      for (const item of [{title: ""}, {reply: ""}, {days: []},
        {days: [{...other.days[0], refs: []}]}]) {
        await change({...other, ...item}, "schedule", future, 400);
      }
      await change(other, "publish", future, 400);
      await change(other, "scheduled", future, 400);
      await request({action: "saveDevotional", plan: other,
        operation: "draft", publish: true}, 400);
      await change(other, "cancel", undefined, 409);
      await change(other, "unpublish", undefined, 409);
      state.revoke = true;
      await change({...other, posts: [facebook]}, "schedule", future, 403);
      assert.deepEqual(await publicList(), {plans: [], currentId: ""});
    });

test("the release boundary applies to GET, tracking, admin and signed READ",
    async () => {
      const {db, change, state, request, publicList} = fixture();
      const due = clock + 60000;
      const scheduled = await change({...other, posts: [facebook]},
          "schedule", iso(due));
      assert.equal(scheduled.currentId, "");
      assert.equal(scheduled.plan.scheduledAt, iso(due));
      assert.equal(scheduled.plan.publishedAt, "");
      assert.equal(scheduled.plan.hasDraft, false);
      assert.equal(scheduled.plan.updatedAt, iso(clock));
      assert.deepEqual(scheduled.plan.scheduledPosts, [facebook]);
      const {plan: draft} = await change({...scheduled.plan,
        title: "Confidential", reply: "Draft", days: [], posts: []}, "draft");
      assert.equal(draft.hasDraft, true);
      assert.equal(draft.scheduledTitle, other.title);
      const untouched = structuredClone(db.rows);
      state.time = due - 1;
      assert.deepEqual(await publicList(), {plans: [], currentId: ""});
      const lookup = () => getPublishedPlan(db, other.id, () => state.time);
      assert.equal(await lookup(), null);
      const early = webhook(db, state.time);
      await early.run([early.event(facebook, "100", false, due),
        early.event(facebook, "future-mid", true, due)]);
      assert.deepEqual(early.sent, []);

      state.time = due;
      const {plans: [live], currentId} = await publicList();
      assert.equal(currentId, other.id);
      assert.equal(live.title, other.title);
      assert.equal(live.publishedAt, iso(due));
      assert.doesNotMatch(JSON.stringify(live),
          /Confidential|sequence|posts|scheduled|revision|reply|button/i);
      const tracked = await db.runTransaction((tx) =>
        getPublishedPlan(db, other.id, () => state.time, tx));
      assert.deepEqual(tracked, live);
      const admin = await request(list);
      assert.equal(admin.currentId, other.id);
      const plan = admin.plans.find((item) => item.id === other.id);
      assert.equal(plan.title, draft.title);
      assert.equal(plan.publishedTitle, live.title);
      assert.equal(plan.hasDraft, true);
      assert.equal(plan.scheduledAt, "");
      assert.equal(plan.revision, draft.revision);
      assert.deepEqual(plan.publishedPosts, [facebook]);
      assert.deepEqual(plan.scheduledPosts, []);
      assert.deepEqual(db.rows, untouched);
      await change(draft, "cancel", undefined, 409);
      const onTime = webhook(db, state.time);
      await onTime.run([onTime.event(facebook, "101", false, due - 1000),
        onTime.event(facebook, "before-mid", true, due - 1),
        onTime.event(facebook, "102"), onTime.event(facebook, "now", true)]);
      assert.equal(onTime.sent.length, 2);
      await onTime.check("102", other);
      await onTime.check("dm-9001", other);
    });

test("bulk scheduling uses actual release order and preserves historical posts",
    async () => {
      const {change, state, publicList, request, workflow} = fixture();
      const first = await change({...seedPlan, posts: [instagram]}, "publish");
      const later = await change({...other, posts: [facebook]},
          "schedule", iso(clock + 2000));
      const sooner = await change({...other, id: "sooner", posts: [another]},
          "schedule", iso(clock + 1000));
      assert.equal(sooner.currentId, first.plan.id);
      for (const [offset, plans] of [
        [999, [first.plan]], [1000, [sooner.plan, first.plan]],
        [2000, [later.plan, sooner.plan, first.plan]],
      ]) {
        state.time = clock + offset;
        assert.deepEqual((await publicList()).plans.map((plan) => plan.id),
            plans.map((plan) => plan.id));
        assert.equal((await request(list)).currentId, plans[0].id);
        assert.equal((await workflow()).planId, plans[0].id);
        assert.equal((await workflow(instagram)).planId, first.plan.id);
        assert.equal((await workflow(facebook))?.planId,
            offset >= 2000 ? later.plan.id : undefined);
        assert.equal((await workflow(another))?.planId,
            offset >= 1000 ? sooner.plan.id : undefined);
      }
      const draft = await change({...first.plan, title: "Revised"}, "draft");
      assert.equal(draft.currentId, later.plan.id);
      assert.equal((await workflow()).planId, later.plan.id);
      const withdrawn = await change(later.plan, "unpublish");
      assert.equal(withdrawn.currentId, sooner.plan.id);
      assert.equal((await workflow()).planId, sooner.plan.id);
      assert.equal(await workflow(facebook), undefined);
      await change(sooner.plan, "unpublish");
      assert.equal((await workflow()).planId, first.plan.id);
      await change(draft.plan, "unpublish");
      assert.deepEqual(await publicList(), {plans: [], currentId: ""});
      assert.equal(await workflow(), undefined);
    });

test("reschedule and cancel preserve live content and the editable draft",
    async () => {
      const {change, state, publicList, workflow} = fixture();
      const first = await change({...other, posts: [facebook]}, "publish");
      const old = await change({...first.plan, title: "Old schedule",
        posts: [instagram]}, "schedule", iso(clock + 1000));
      const replacement = await change({...old.plan, title: "Replacement",
        reply: "Updated"}, "schedule", iso(clock + 2000));
      await change(old.plan, "cancel", undefined, 409);
      state.time = clock + 1500;
      assert.equal((await publicList()).plans[0].title, other.title);
      assert.equal((await workflow(facebook)).message, other.reply);
      assert.equal(await workflow(instagram), undefined);
      const {plan: draft} = await change({...replacement.plan, posts: [],
        title: "Latest edit"}, "draft");
      assert.deepEqual(draft.publishedPosts, [facebook]);
      assert.deepEqual(draft.scheduledPosts, [instagram]);
      const {plan: cancelled} = await change(draft, "cancel");
      assert.equal(cancelled.scheduledAt, "");
      assert.equal(cancelled.title, draft.title);
      assert.equal(cancelled.hasDraft, true);
      state.time += 1000;
      assert.equal((await workflow()).message, other.reply);
      assert.equal((await workflow(facebook)).message, other.reply);
      await change({...seedPlan, posts: [facebook]}, "draft", undefined, 409);
      const next = await change({...cancelled, posts: [instagram]},
          "schedule", iso(clock + 3000));
      const {plan} = await change(next.plan, "unpublish");
      assert.equal(plan.scheduledAt, "");
      assert.equal(plan.publishedAt, "");
      assert.equal(plan.hasDraft, true);
      assert.equal(plan.title, draft.title);
      state.time += 5000;
      assert.equal(await workflow(), undefined);
      assert.deepEqual(await publicList(), {plans: [], currentId: ""});
    });

test("live, scheduled and draft post assignments change at the cutoff",
    async () => {
      const {change, state, workflow, request} = fixture();
      const first = await change({...other, posts: [facebook]}, "publish");
      const edited = {...first.plan, reply: "Second copy",
        posts: [{...instagram, caption: "Forged"}]};
      const queued = await change(edited, "schedule", iso(clock + 1000));
      assert.deepEqual(queued.plan.posts, [instagram]);
      const {plan} = await change({...queued.plan, posts: [another]}, "draft");
      for (const post of [facebook, instagram, another]) {
        await change({...seedPlan, posts: [post]}, "draft", undefined, 409);
      }
      assert.equal(await workflow(instagram), undefined);
      assert.equal(await workflow(another), undefined);
      state.time += 1000;
      assert.equal(await workflow(facebook), undefined);
      assert.equal(await workflow(another), undefined);
      assert.equal((await workflow(instagram)).message, queued.plan.reply);
      assert.equal((await workflow(instagram)).since, state.time);
      const reassigned = await change({...seedPlan, posts: [facebook]},
          "publish");
      assert.equal(reassigned.currentId, seedPlan.id);
      assert.equal((await workflow()).planId, seedPlan.id);
      assert.equal((await request(list)).currentId, seedPlan.id);
      state.clips = [];
      await change({...plan, posts: [instagram]}, "draft");
      assert.equal((await workflow(facebook)).planId, seedPlan.id);
      assert.equal((await workflow(instagram)).planId, other.id);
    });

test("publish now supersedes a schedule without a second release", async () => {
  const {change, workflow, publicList, state} = fixture();
  const scheduled = await change(other, "schedule", iso(clock + 1000));
  const now = await change({...scheduled.plan, reply: "Ready"}, "publish");
  assert.equal(now.plan.scheduledAt, "");
  assert.equal(now.plan.publishedAt, iso(clock));
  await change(seedPlan, "schedule", iso(clock + 500));
  state.time += 2000;
  assert.equal((await workflow()).planId, seedPlan.id);
  const {plans} = await publicList();
  assert.deepEqual(plans.map((plan) => plan.id), [seedPlan.id, other.id]);
  assert.equal(plans[1].publishedAt, iso(clock));
});

test("withdrawal keeps only the last public day labels available for stats",
    async () => {
      const {db, state, change, request, publicList} = fixture();
      const now = () => state.time;
      const stats = () => getStatsPlan(db, other.id, now);
      const queued = await change(other, "schedule", iso(clock + 1));
      assert.equal(await stats(), null);
      const draft = await change({...queued.plan, days: [],
        title: "Unpublished edit", lastPublished: seedPlan}, "draft");
      state.time++;
      const expected = {id: other.id, title: other.title,
        publishedAt: iso(state.time),
        days: other.days.map(({id, title}) => ({id, title}))};
      assert.deepEqual(await stats(), expected);
      const off = await change(draft.plan, "unpublish");
      assert.equal(off.plan.lastPublishedAt, expected.publishedAt);
      assert.deepEqual(db.rows.get("centralDevotionals/" + other.id)
          .lastPublished, expected);
      assert.equal(await getPublishedPlan(db, other.id, now), null);
      const revised = await change({...off.plan, title: "New title",
        days: [{...other.days[0], title: "New first day"}]}, "draft");
      const plans = (await request(list)).plans;
      assert.equal(plans.find((plan) => plan.id === other.id).lastPublishedAt,
          expected.publishedAt);
      assert.deepEqual(await stats(), expected);
      await change(revised.plan, "schedule", iso(state.time + 1));
      assert.deepEqual(await stats(), expected);
      assert.deepEqual(await publicList(), {plans: [], currentId: ""});
      state.time++;
      const updated = await stats();
      assert.equal(updated.publishedAt, iso(state.time));
      assert.equal(updated.title, revised.plan.title);
      assert.equal(updated.days.length, 1);
      assert.equal(updated.days[0].title, "New first day");
    });

test("simultaneous releases use the last confirmed plan without clock skew",
    async () => {
      const {change, workflow, publicList, state} = fixture();
      const at = iso(clock + 1000);
      await change(other, "schedule", at);
      const second = await change(seedPlan, "schedule", at);
      state.time += 1000;
      assert.equal((await workflow()).planId, seedPlan.id);
      const result = await publicList();
      assert.equal(result.currentId, seedPlan.id);
      assert.deepEqual(result.plans.map((plan) => plan.publishedAt), [at, at]);
      const off = await change(second.plan, "unpublish");
      assert.equal(off.currentId, other.id);
      assert.equal((await workflow()).planId, other.id);
    });

test("a too-large third copy cannot displace a release or its live version",
    async () => {
      const {change, state, publicList} = fixture();
      const days = Array.from({length: 27}, (_, index) => ({
        ...other.days[0], id: String(index), body: "x".repeat(12000),
      }));
      const live = await change({...other, days}, "publish");
      const next = await change({...live.plan, title: "Scheduled"},
          "schedule", iso(clock + 1000));
      await change({...next.plan, title: "Rejected"}, "draft", undefined, 400);
      assert.equal((await publicList()).plans[0].title, other.title);
      state.time += 1000;
      assert.equal((await publicList()).plans[0].title, next.plan.title);
    });

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");
test("Firestore release projections restore the latest remaining READ plan",
    {skip: !local}, async (t) => {
      const {initializeApp, deleteApp} = await import("firebase-admin/app");
      const {getFirestore} = await import("firebase-admin/firestore");
      const projectId = "demo-releases-" + randomUUID().slice(0, 8);
      const app = initializeApp({projectId}, randomUUID());
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const userRef = db.collection("centralAdmin/root/users").doc("staff");
      await userRef.set(editor);
      let time = clock;
      const now = () => time;
      const save = (plan, operation, scheduledAt) => saveDevotional({
        db, body: {plan, operation, scheduledAt}, userRef, uid: "staff", now,
        permissions: (user) => user.active,
        loadPosts: async () => ({clips: [facebook, instagram]}),
      });
      const reply = (match = {direct: true}) => db.runTransaction((tx) =>
        devotionalWorkflow(db, tx, match, now));
      const first = await save({...other, posts: [facebook]},
          "schedule", iso(clock + 1000));
      const later = await save({...seedPlan, posts: [instagram]},
          "schedule", iso(clock + 2000));
      await save({...first.plan, days: [], posts: []}, "draft");
      assert.equal(await reply(), undefined);
      time += 1000;
      assert.equal((await reply()).planId, first.plan.id);
      time += 1000;
      assert.equal((await reply()).planId, later.plan.id);
      assert.equal((await reply(facebook)).planId, first.plan.id);
      const off = await save(later.plan, "unpublish");
      assert.equal(off.currentId, first.plan.id);
      assert.equal((await reply()).planId, first.plan.id);
      assert.equal(await reply(instagram), undefined);
    });

test("a stale editor cannot move or withdraw an already released schedule",
    async () => {
      const {change, state, request, publicList} = fixture();
      const live = await change(other, "publish");
      const {plan} = await change({...live.plan, title: "Just released"},
          "schedule", iso(clock + 1000));
      state.time += 1001;
      for (const operation of ["schedule", "unpublish", "publish", "cancel"]) {
        const result = await request({action: "saveDevotional", plan, operation,
          expectedSchedule: plan.scheduledAt,
          scheduledAt: operation === "schedule" ? iso(clock + 5000) : undefined,
        }, 409);
        assert.match(result.error, /went live/);
      }
      assert.equal((await publicList()).plans[0].title, "Just released");
    });

test("weekly series metadata follows each exact publication snapshot",
    async () => {
      const {change, state, publicList, workflow} = fixture();
      const plan = {...other, title: "Unashamed", subtitle: "Speak up",
        week: 1, part: 1, posts: [facebook]};
      const first = await change(plan, "publish");
      const cover = "https://firebasestorage.googleapis.com/v0/b/example/o/" +
        "central-artwork%2Fdevotionals%2Fexample.webp?alt=media&token=test";
      const second = await change({...plan, part: 2, id: "unashamed-week-1-2",
        artwork: cover, posts: [instagram]}, "schedule", iso(clock + 2000));
      const draft = await change({...second.plan, subtitle: "Private edit",
        week: 2, part: 1, artwork: ""}, "draft");
      assert.deepEqual(draft.plan.scheduledSeries,
          {week: 1, part: 2, subtitle: "Speak up"});
      assert.equal(draft.plan.week, 2);
      const before = await publicList();
      assert.equal(before.plans.length, 1);
      assert.equal(before.plans[0].subtitle, "Speak up");
      assert.equal(before.plans[0].week, 1);
      assert.equal(before.plans[0].part, 1);
      assert.equal((await workflow()).planId, first.plan.id);
      state.time += 2000;
      const after = await publicList();
      assert.deepEqual(after.plans.map((p) => p.part), [2, 1]);
      assert.equal(after.plans[0].artwork, cover);
      assert.doesNotMatch(JSON.stringify(after),
          /Private edit|scheduledSeries/);
      assert.equal((await workflow()).planId, second.plan.id);
      assert.equal((await workflow(facebook)).planId, first.plan.id);
      assert.equal((await workflow(instagram)).planId, second.plan.id);
    });

test("ordering is optional and rejects malformed numbers or subtitles",
    async () => {
      const {change, publicList} = fixture();
      for (const key of ["week", "part"]) {
        for (const value of [0, 1.2, 1000, -1, "1", true, {}]) {
          await change({...other, [key]: value}, "draft", undefined, 400);
        }
      }
      for (const subtitle of ["x".repeat(101), "a\nb", 4]) {
        await change({...other, subtitle}, "draft", undefined, 400);
      }
      const solo = await change({...other, part: 12, subtitle: "  Bold  "},
          "publish");
      assert.equal(solo.plan.subtitle, "Bold");
      assert.equal(solo.plan.part, 12);
      assert.equal("week" in solo.plan, false);
      await change({...solo.plan, subtitle: "", part: null}, "publish");
      const [published] = (await publicList()).plans;
      assert.equal("part" in published, false);
      assert.equal("subtitle" in published, false);
    });

test("writing preserves indentation, spacing and blank lines through release",
    async () => {
      const {change, publicList} = fixture();
      const prose = "  First  **line**\n\n\n\tSecond _line_\n";
      const day = {...other.days[0], body: prose, reflect: prose,
        respond: prose};
      const draft = await change({...other, description: prose, days: [day]},
          "draft");
      await change(draft.plan, "publish");
      const [live] = (await publicList()).plans;
      assert.equal(live.description, prose);
      assert.deepEqual(live.days, [day]);
    });
