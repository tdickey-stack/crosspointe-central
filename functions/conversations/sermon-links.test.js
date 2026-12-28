import {resolveSocialLink} from "./test-keyword-link.js";
import assert from "node:assert/strict";
import {createHmac, randomUUID} from "node:crypto";
import test from "node:test";
import {createSermonWebhook} from "./sermon-webhook.js";
import {createSermonLinksApi} from "./sermon-links.js";
import {effectiveVideoId, routeKey} from "./sermon-routes.js";

const editor = {active: true, pageAccess: {planner: "edit"}};
const pilot = {videoId: "pilot1234_-", title: "The old sermon"};
const sermon = {videoId: "first1234_-", title: "The full sermon"};
const fb = {
  platform: "facebook", mediaId: "62276858269_100",
  caption: "A Facebook Reel", url: "https://www.facebook.com/reel/123/",
  publishedAt: "2026-11-01T09:00:00.000Z", thumbnail: "preview",
};
const ig = {
  platform: "instagram", mediaId: "200",
  caption: "An Instagram Reel", url: "https://www.instagram.com/reel/ABC/",
  publishedAt: "2026-11-02T09:00:00.000Z", thumbnail: "preview",
};
const env = {
  SERMON_REPLY_MODE: "test",
  SERMON_FACEBOOK_POST_ID: fb.mediaId,
  SERMON_YOUTUBE_VIDEO_ID: pilot.videoId,
};

// Lightweight read-only fixture. Transaction tests use the loopback emulator.
function readOnly(user) {
  const history = {
    orderBy: () => history,
    limit: () => history,
    get: async () => ({docs: []}),
    doc: (id) => ({id, data: () => undefined}),
  };
  return {
    collection: (name) => name === "centralSermonLinks" ? history :
      {doc: () => ({get: async () => ({data: () => user})})},
    getAll: async (...refs) => refs,
  };
}

function api(options = {}) {
  const handler = createSermonLinksApi({
    db: readOnly(editor), env, pageToken: () => "private-page-token",
    async verifyToken(token) {
      if (token === "invalid") throw new Error("private-auth-error");
      return {uid: "editor", approvalsGuest: token === "guest"};
    },
    catalog: async () => ({clips: [fb, ig], unavailable: []}),
    videos: async () => [sermon, pilot],
    verify: async (id) => [sermon, pilot].find((v) => v.videoId === id),
    ...options,
  });
  return async (body, status = 200, authorization = "Bearer editor",
      method = "POST") => {
    const response = {
      code: 200,
      set(name, value) {
        this[name] = value;
      },
      status(code) {
        this.code = code;
        return this;
      },
      json(data) {
        this.body = data;
      },
    };
    await handler({method, headers: {authorization}, body}, response);
    assert.equal(response["Cache-Control"], "private, no-store");
    assert.equal(response.code, status, JSON.stringify(response.body));
    assert.doesNotMatch(JSON.stringify(response.body), /private-/);
    return response.body;
  };
}

const list = {action: "list"};
const verify = {action: "verify", videoId: sermon.videoId};
function save(items, videoId = sermon.videoId) {
  return {action: "save", items, videoId};
}

test("authenticates before loading any private catalog data", async () => {
  let calls = 0;
  const request = api({catalog: async () => calls++});
  await request(list, 405, "", "GET");
  for (const header of ["", "Basic editor", "Bearer invalid", "Bearer guest"]) {
    await request(list, 401, header);
  }
  for (const user of [undefined, {...editor, active: false}, {active: true},
    {active: true, pageAccess: {planner: "none", studio: "admin"}}]) {
    await api({db: readOnly(user), catalog: async () => calls++})(list, 403);
  }
  assert.equal(calls, 0);
});

test("Planner takes precedence over inherited Studio and Settings access",
    async () => {
      for (const pageAccess of [{planner: "view", studio: "edit"},
        {planner: "propose"}, {studio: "view", settings: "admin"}]) {
        const run = api({db: readOnly({active: true, pageAccess})});
        assert.equal((await run(list)).canEdit, false);
        await run(verify, 403);
        await run(save([]), 403);
      }
      for (const pageAccess of [{planner: "edit"}, {studio: "approve"},
        {settings: "admin"}]) {
        const run = api({db: readOnly({active: true, pageAccess})});
        assert.equal((await run(list)).canEdit, true);
        assert.deepEqual(await run(verify), sermon);
      }
    });

test("lists newest first with pilot links, titles and safe mode", async () => {
  const result = await api()(list);
  assert.deepEqual(result.clips, [
    {...ig, videoId: "", title: "", revision: 0},
    {...fb, ...pilot, revision: 0},
  ]);
  assert.deepEqual(result.videos, [sermon, pilot]);
  assert.equal(result.mode, "test");
  const other = await api({env: {SERMON_REPLY_MODE: "enabled"}})(list);
  assert.equal(other.mode, "off");
  assert.ok(other.clips.every((clip) => !clip.videoId));
});

test("resolves the pilot title outside the YouTube feed", async () => {
  const result = await api({videos: async () => [sermon]})(list);
  assert.equal(result.clips[1].title, pilot.title);
});

test("partial outages retain usable clips without leaking provider errors",
    async () => {
      const offline = async () => {
        throw new Error("private-service-error");
      };
      const result = await api({
        catalog: async () => ({clips: [fb], unavailable: ["instagram"]}),
        videos: offline, verify: offline,
      })(list);
      assert.deepEqual(result.unavailable, ["instagram", "youtube"]);
      assert.deepEqual(result.videos, []);
      assert.equal(result.clips[0].videoId, pilot.videoId);
      await api({verify: offline})(verify, 503);
    });

test("rejects forged IDs, duplicates, invalid revisions and foreign videos",
    async () => {
      const run = api();
      const item = {...ig, revision: 0, videoId: ""};
      for (const items of [[], [null], [item, item], [{...item, revision: -1}],
        [{...item, revision: "0"}], [{...item, mediaId: "123/subcollection"}],
        [{...item, platform: "facebook", mediaId: "999_123"}],
        Array.from({length: 51}, (_, i) => ({...item, mediaId: String(i)}))]) {
        await run(save(items), 400);
      }
      for (const videoId of ["https://example.org/", 12345678901,
        "foreign1234"]) {
        await run({...verify, videoId}, 400);
        await run(save([item], videoId), 400);
      }
      await run({action: "delete"}, 400);
    });

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");
test("Firestore saves trusted metadata atomically and protects paused pilots",
    {skip: !local}, async (t) => {
      const {initializeApp, deleteApp} = await import("firebase-admin/app");
      const {getFirestore} = await import("firebase-admin/firestore");
      const app = initializeApp({projectId: "demo-sermon-links"}, randomUUID());
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const uid = randomUUID();
      const user = db.collection("centralAdmin/root/users").doc(uid);
      await user.set(editor);
      const id = String(Date.now());
      const page = {...fb, mediaId: "62276858269_" + id};
      const insta = {...ig, mediaId: id};
      const settings = {...env, SERMON_FACEBOOK_POST_ID: page.mediaId};
      const options = {db, env: settings, verifyToken: async () => ({uid}),
        catalog: async () => ({clips: [page, insta], unavailable: []})};
      const run = api(options);
      const links = db.collection("centralSermonLinks");
      const pageRef = links.doc(routeKey(page.platform, page.mediaId));
      const instaRef = links.doc(routeKey(insta.platform, insta.mediaId));
      const pageItem = {...page, revision: 0, videoId: pilot.videoId};
      const instaItem = {...insta, revision: 0, videoId: ""};
      await run(save([pageItem, {...instaItem, mediaId: id + "1"}]), 409);
      assert.equal((await pageRef.get()).exists, false);
      await run(save([{...pageItem, videoId: ""}]), 409);
      const result = await run(save([{...pageItem, caption: "forged",
        url: "https://example.org/", title: "forged"}, instaItem]));
      assert.equal(result.updates.length, 2);
      const stored = (await pageRef.get()).data();
      assert.equal(stored.updatedBy, uid);
      assert.equal(stored.revision, 1);
      assert.equal(stored.caption, fb.caption);
      assert.equal(stored.url, fb.url);
      assert.equal(stored.title, sermon.title);
      assert.equal(stored.videoId, sermon.videoId);
      assert.equal(stored.active, true);
      assert.equal(stored.thumbnail, undefined);
      const [savedPage, savedInsta] = result.updates;
      await run(save([savedPage, instaItem], ""), 409);
      assert.equal((await pageRef.get()).data().revision, 1);

      const offline = api({...options, catalog: async () =>
        ({clips: [], unavailable: ["facebook", "instagram"]})});
      const history = (await offline(list)).clips.find((clip) =>
        clip.mediaId === page.mediaId);
      assert.equal(history.title, sermon.title);
      assert.equal(history.updatedBy, undefined);
      await offline(save([savedPage], ""));
      const paused = (await pageRef.get()).data();
      assert.equal(paused.active, false);
      assert.equal(paused.revision, 2);
      assert.equal(effectiveVideoId(page.platform, page.mediaId, paused,
          settings), "");
      const refreshed = (await run(list)).clips.find((clip) =>
        clip.mediaId === page.mediaId);
      assert.equal(refreshed.videoId, "");
      assert.equal(refreshed.title, "");

      const downgrade = api({...options, verify: async () => {
        await user.update({"pageAccess.keywordManager": "view"});
        return pilot;
      }});
      await downgrade(save([savedInsta], pilot.videoId), 403);
      assert.equal((await instaRef.get()).data().revision, 1);
      await user.set(editor);
      const revoke = api({...options, verify: async () => {
        await user.update({active: false});
        return pilot;
      }});
      await revoke(save([savedInsta], pilot.videoId), 403);
      assert.equal((await instaRef.get()).data().revision, 1);
    });

test("the original pilot stays visible when Meta ages it out", async () => {
  const run = api({catalog: async () => ({clips: [], unavailable: []})});
  const result = await run(list);
  assert.equal(result.clips.length, 1);
  assert.equal(result.clips[0].mediaId, fb.mediaId);
  assert.equal(result.clips[0].videoId, pilot.videoId);
  assert.equal(result.clips[0].url, "");
  await run({...list, after: "instagram_1/other"}, 400);
});

test("saved links page past 200 without reloading Meta or YouTube",
    async () => {
      const docs = Array.from({length: 201}, (_, i) => ({
        id: "instagram_" + (1000 + i),
        data: () => ({...ig, mediaId: String(1000 + i),
          active: true, revision: 1, ...sermon}),
      }));
      const db = readOnly(editor);
      const links = db.collection("centralSermonLinks");
      links.doc = (id) => ({get: async () => ({exists: true, id})});
      let cursor = 0;
      links.startAfter = ({id}) => {
        cursor = docs.findIndex((d) => d.id === id) + 1;
        return links;
      };
      links.get = async () => ({docs: docs.slice(cursor)});
      let calls = 0;
      const run = api({db, env: {}, catalog: async () => {
        calls++;
        return {clips: [], unavailable: []};
      }, videos: async () => {
        calls++;
        return [];
      }});
      const first = await run(list);
      assert.equal(first.clips.length, 200);
      const last = await run({...list, after: first.next});
      assert.equal(last.clips.length, 1);
      assert.equal(last.clips[0].mediaId, "1200");
      assert.equal(last.next, "");
      assert.equal(calls, 2);
    });

const workflows = {action: "listWorkflows"};
const guide = {keyword: "GUIDE", revision: 0, active: true, kind: "link",
  url: "https://crosspointe.tv/guide", message: "Here’s your guide!",
  items: [], channels: ["facebook", "instagram"]};

function workflowFixture(user = editor, options = {}) {
  const records = new Map();
  const settings = new Map();
  const state = {user, feeds: 0, records, settings};
  const db = {
    collection(name) {
      if (name === "centralAdmin/root/users") {
        return {doc: () => ({get: async () => ({data: () => state.user})})};
      }
      const store = name === "centralSermonSettings" ? settings : records;
      if (store === records) assert.equal(name, "centralSocialWorkflows");
      const doc = (id) => ({id, store, get: async () => ({
        id, data: () => store.get(id), exists: store.has(id),
      })});
      return {doc, get: async () => ({docs: await Promise.all(
          Array.from(store.keys(), (id) => doc(id).get()))})};
    },
    runTransaction(work) {
      if (state.revoke) state.user = {...user, active: false};
      return work({
        getAll: (...refs) => Promise.all(refs.map((ref) => ref.get())),
        set: (ref, data) => ref.store.set(ref.id, data),
      });
    },
  };
  const run = api({db, env: state, pageToken: () => {
    state.feeds++;
    throw Error("Keyword management must work without the Meta feed.");
  }, ...options});
  state.list = (...args) => run(workflows, ...args);
  state.remove = (changes, ...args) => run({action: "deleteWorkflow",
    keyword: "GUIDE", confirm: "GUIDE", revision: 1, ...changes}, ...args);
  state.reply = (updates, ...args) => run({
    action: "saveSermonReply", revision: 0, message: "Your sermon!", ...updates,
  }, ...args);
  state.save = (updates, ...args) => run({
    action: "saveWorkflow", workflow: {...guide, ...updates},
  }, ...args);
  return state;
}

test("SERMON intro requires edit access through commit", async () => {
  const f = workflowFixture();
  await f.reply({}, 401, "Bearer guest");
  f.user = {active: true, pageAccess: {planner: "view", studio: "admin"}};
  assert.deepEqual((await f.list()).sermonReply, {revision: 0,
    message: "Here’s the full sermon you requested from CrossPointe Church:"});
  await f.reply({}, 403);
  f.user = editor;
  f.revoke = true;
  await f.reply({}, 403);
  assert.equal(f.settings.size, 0);
});

test("SERMON edits validate one line, isolate settings and reject stale saves",
    async () => {
      const f = workflowFixture();
      for (const message of [null, "", "x".repeat(241), "Two\nlines",
        "See example.org", "https://evil.test", "site。com", "<b>Hi</b>"]) {
        await f.reply({message}, 400);
      }
      for (const revision of ["0", -1, 0.5, null, Number.MAX_SAFE_INTEGER]) {
        await f.reply({revision}, 400);
      }
      await f.reply({revision: 1}, 409);
      assert.equal(f.settings.size, 0);
      const created = await f.reply({message: " Your sermon! ",
        url: "https://evil.test", updatedBy: "other", active: true});
      assert.deepEqual(created, {sermonReply: {
        revision: 1, message: "Your sermon!",
      }});
      const {updatedBy, updatedAt, ...stored} = f.settings.get("socialReply");
      assert.equal(updatedBy, "editor");
      assert.ok(updatedAt instanceof Date);
      assert.deepEqual(stored, created.sermonReply);
      await f.reply({}, 409);
      const message = "Thanks for watching!";
      const updated = await f.reply({revision: 1, message});
      assert.deepEqual(updated.sermonReply, {revision: 2, message});
      const result = await f.list();
      assert.deepEqual(result.sermonReply, updated.sermonReply);
      assert.deepEqual(result.workflows, []);
      assert.equal(f.feeds, 0);
    });

test("workflows require current Keyword Manager edit access on commit",
    async () => {
      const f = workflowFixture();
      await f.list(401, "Bearer guest");
      await f.save({}, 401, "Bearer invalid");
      f.user = {...editor, active: false};
      await f.list(403);
      await f.save({}, 403);
      assert.equal(f.feeds, 0);
      f.user = {active: true, pageAccess: {planner: "view", studio: "edit"}};
      assert.equal((await f.list()).canEdit, false);
      await f.save({}, 403);
      f.user = editor;
      f.revoke = true;
      await f.save({}, 403);
      assert.equal(f.records.size, 0);
    });

test("post labels require signed-in Keyword Manager access",
    async () => {
      let calls = 0;
      const db = readOnly({active: true, pageAccess: {keywordManager: "view"}});
      const run = api({db, postCatalog: async () => {
        calls++;
        return {clips: [fb, ig]};
      }});
      const request = {action: "postLabels"};
      await run(request, 401, "Bearer guest");
      assert.equal(calls, 0);
      const {clips} = await run(request);
      assert.equal(calls, 1);
      assert.equal(clips[0].caption, fb.caption);
      assert.equal(clips[1].url, ig.url);
      assert.equal(clips[0].thumbnail, undefined);
    });

test("workflow input rejects stale post selections and invalid channels",
    async () => {
      const f = workflowFixture();
      for (const keyword of ["SERMON", "Guide", "G", "22", "G!VE", null,
        "ÜBER", "GO HOME", "A".repeat(25)]) await f.save({keyword}, 400);
      for (const message of ["", " ", "x".repeat(241), "Visit example.org",
        "Two\nlines", "https://evil.net", "go //evil", "<b>Hi</b>"]) {
        await f.save({message}, 400);
      }
      for (const url of ["http://crosspointe.tv/", "https://crosspointe.tv:81",
        "https://evil.churchcenter.com", "https://crosspointe.tv.example",
        "https://evil@crosspointe.tv/", "https://crosspointe.tv/?access_token=x",
        "javascript:alert(1)", "https://central.crosspointe.tv/".padEnd(501)]) {
        await f.save({url}, 400);
      }
      for (const bad of [{revision: "1"}, {revision: -1}, {active: 1},
        {kind: "sms"}, {channels: []}, {channels: null}, {channels: "facebook"},
        {channels: ["instagram", "instagram"]}, {channels: ["facebook", "sms"]},
        {channels: ["Facebook"]}, {channels: [null]}, {items: [null]},
        {channels: undefined, items: [fb]}, {items: [fb, fb]},
        {items: [{...fb, mediaId: "999_01"}]},
        {items: Array.from({length: 51}, (_, i) => ({...ig,
          mediaId: String(i)}))}]) await f.save(bad, 400);
      assert.equal(f.feeds, 0);
      await f.save({items: [fb, {...ig, mediaId: "999"}]}, 400);
      assert.equal(f.records.size, 0);
    });

test("legacy rules inherit only their original platforms and stay editable",
    async () => {
      const f = workflowFixture();
      const {channels, ...old} = guide;
      const row = {...old, revision: 2, items: [ig, {...ig, mediaId: "754"}]};
      f.records.set("GUIDE", row);
      f.records.set("BAD", {...row, keyword: "BAD",
        items: [{platform: "sms"}]});
      f.records.set("EMPTY", {...row, keyword: "EMPTY", items: []});
      f.records.set("BOTH", {...row, keyword: "BOTH", items: [fb, ig],
        active: false});
      const list = await f.list();
      assert.deepEqual(list.workflows, [
        {...guide, revision: 2, channels: ["instagram"]},
        {...guide, revision: 2, keyword: "BOTH", active: false, channels},
      ]);
      assert.equal(f.records.get("GUIDE"), row);
      await f.save({revision: 2, channels: ["facebook"]});
      assert.deepEqual(f.records.get("GUIDE").channels, ["facebook"]);
      assert.deepEqual(f.records.get("GUIDE").items, []);
      assert.equal(f.feeds, 0);
    });

test("saves channel workflows, checks revisions and avoids Meta feed reads",
    async () => {
      const f = workflowFixture();
      assert.equal((await f.list()).mode, "off");
      f.SERMON_REPLY_MODE = "test";
      f.SOCIAL_KEYWORD_REPLIES = "true";
      const created = await f.save({});
      assert.deepEqual(created.workflow, {...guide, revision: 1});
      const saved = f.records.get("GUIDE");
      assert.deepEqual(saved.channels, guide.channels);
      assert.deepEqual(saved.items, []);
      assert.equal(saved.updatedBy, "editor");
      const feeds = f.feeds;
      await f.save({}, 409);
      await f.save({keyword: "RENAMED", revision: 1}, 409);
      const paused = await f.save({active: false, revision: 1});
      assert.equal(paused.workflow.active, false);
      await f.save({revision: 1}, 409);
      const resumed = await f.save({revision: 2});
      assert.equal(resumed.workflow.revision, 3);
      assert.equal(resumed.workflow.active, true);
      const next = await f.save({keyword: "NEXT", kind: "next",
        url: "https://evil.test", message: "Here’s John 3:16."});
      assert.equal(next.workflow.url,
          "https://central.crosspointe.tv/next-step?source=NEXT");
      await f.save({keyword: "GROUP_2",
        url: "https://crosspointetv.churchcenter.com/groups"});
      assert.equal(f.feeds, feeds);
      const listed = await f.list();
      assert.equal(listed.mode, "test");
      assert.equal(listed.workflows.length, 3);
      assert.deepEqual(listed.clips, []);
      assert.deepEqual(listed.unavailable, []);
      assert.equal(f.feeds, 0);
      assert.doesNotMatch(JSON.stringify(listed), /updatedBy|forged|evil/);
    });

test("Firestore workflow edits control deduplicated signed webhook replies",
    {skip: !local}, async (t) => {
      const {initializeApp, deleteApp} = await import("firebase-admin/app");
      const {getFirestore} = await import("firebase-admin/firestore");
      const app = initializeApp({projectId: "demo-social-replies"},
          randomUUID());
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const uid = randomUUID();
      await db.collection("centralAdmin/root/users").doc(uid).set(editor);
      const run = api({db, verifyToken: async () => ({uid})});
      const keyword = "K" + Date.now();
      const workflow = {...guide, keyword};
      const save = {action: "saveWorkflow", workflow};
      await run(save);
      await run(save, 409);
      const list = await run(workflows);
      assert.deepEqual(list.workflows.find((w) => w.keyword === keyword),
          {...workflow, revision: 1});
      const messages = [];
      const config = {...env, SERMON_REPLY_MODE: "live",
        SOCIAL_KEYWORD_REPLIES: "true",
        SERMON_REPLY_FROM: new Date(Date.now() - 60000).toISOString()};
      const handle = createSermonWebhook({preparationMs: 5000,
        db, useRoutes: true, pageToken: () => "mock", appSecret: () => "mock",
        env: config,
        fetchImpl: async (url, init) => {
          messages.push(JSON.parse(init.body).message.attachment.payload);
          return Response.json({message_id: "fake"});
        },
      });
      const send = (id, message = keyword) => {
        const value = {item: "comment", verb: "add", post_id: fb.mediaId,
          comment_id: id, from: {id: "111"}, message,
          created_time: Date.now()};
        const rawBody = Buffer.from(JSON.stringify({object: "page",
          entry: [{id: "62276858269", changes: [{field: "feed", value}]}]}));
        const mac = createHmac("sha256", "mock").update(rawBody).digest("hex");
        return handle({method: "POST", rawBody, get: () => "sha256=" + mac},
            {set() {}, status: (code) => ({end: () => code})});
      };
      const id = String(Date.now());
      assert.deepEqual(await Promise.all([send(id), send(id)]), [200, 200]);
      assert.equal(messages.length, 1);
      assert.deepEqual(messages[0], {
        template_type: "button", text: guide.message, buttons: [
          {type: "web_url", title: "Open resource", url: guide.url},
        ],
      });
      await run({...save, workflow: {...workflow, active: false, revision: 1}});
      assert.equal(await send(id + "0"), 200);
      assert.equal(messages.length, 1);

      const reply = {action: "saveSermonReply", message: "Enjoy the sermon!",
        revision: list.sermonReply.revision};
      await run(reply);
      await run(reply, 409);
      Object.assign(config, {KEYWORD_TRACK_LINKS: "true",
        KEYWORD_ANALYTICS_FROM: config.SERMON_REPLY_FROM});
      assert.equal(await send(id + "1", "SERMON"), 200);
      const {text, buttons} = messages[1];
      assert.equal(text, reply.message);
      const link = buttons[0].url;
      assert.deepEqual(buttons, [
        {type: "web_url", title: "Watch sermon", url: link},
      ]);
      const fullVideo = "https://www.youtube.com/watch?v=" + pilot.videoId;
      assert.equal(await resolveSocialLink(db, link), fullVideo);
      await run({...reply, revision: reply.revision + 1, shortenSocial: false});
      assert.equal(await send(id + "2", "SERMON"), 200);
      assert.equal(messages[2].buttons[0].url, fullVideo);

      const url = "https://crosspointetv.churchcenter.com/people/forms/123456";
      const form = {...workflow, kind: "form", url, revision: 2};
      await run({...save, workflow: form});
      assert.equal(await send(id + "3"), 200);
      const button = messages[3].buttons[0];
      assert.equal(button.title, "Open form");
      assert.ok(button.url.length < url.length);
      assert.equal(await resolveSocialLink(db, button.url), url);
      await run({...save, workflow: {...form, revision: 3,
        shortenSocial: false}});
      assert.equal(await send(id + "4"), 200);
      assert.equal(messages[4].buttons[0].url, url);
    });

test("custom words support plain messages, forms, newsletter and one guide",
    async () => {
      const f = workflowFixture();
      const guideUrl = "https://drive.google.com/file/d/" +
        "13FuUH4oLTGUPZSeJrNisjW65Tzz42198/view?usp=sharing";
      const base = "https://central.crosspointe.tv/next-step?";
      const form = "https://crosspointetv.churchcenter.com/people/forms/324465";
      for (const [keyword, kind, url, expected] of [
        ["PRAYER", "link", guideUrl, guideUrl],
        ["JOIN_US", "form", form, form],
        ["HELLO", "message", "https://evil.test/", ""],
        ["WEEKLY", "newsletter", "https://evil.test/",
          base + "topic=newsletter&source=WEEKLY"],
        ["START", "next", "https://evil.test/", base + "source=START"],
      ]) {
        const {workflow} = await f.save({keyword, kind, url});
        assert.equal(workflow.url, expected);
        assert.equal(f.records.get(keyword).url, expected);
        await f.save({kind, keyword: "SERMON", url}, 400);
      }
      for (const url of [guideUrl + "#extra", guideUrl + "&x=1",
        guideUrl.replace("13Fu", "14Fu"), guideUrl.split("?")[0],
        "https://drive.google.com/", "https://docs.google.com/document/d/1"]) {
        await f.save({url}, 400);
      }
      for (const url of [guideUrl, "https://evil.test", "http://crosspointe.tv",
        "https://another.churchcenter.com/people/forms/324465"]) {
        await f.save({kind: "form", url}, 400);
      }
      await f.save({kind: "message", message: "visit https://evil.test"}, 400);
      const result = await f.list();
      assert.equal(result.workflows.length, 5);
      assert.doesNotMatch(JSON.stringify(result), /evil/);
    });

test("custom sermon workflows accept only canonical owned watch links",
    async () => {
      const verified = [];
      const f = workflowFixture(editor, {verify: async (id) => {
        verified.push(id);
        if (id === "offline1234") throw new Error("private-error");
        if (id === "changed1234") return pilot;
        return id === sermon.videoId ? sermon : null;
      }});
      const watch = "https://www.youtube.com/watch?v=";
      const save = (url, overrides = {}, status = 400) =>
        f.save({kind: "sermon", keyword: "WATCH", url, ...overrides}, status);
      for (const url of [null, sermon.videoId, watch + "short",
        "https://youtu.be/" + sermon.videoId, watch + sermon.videoId + "&t=1",
        "https://www.youtube.com/shorts/" + sermon.videoId,
        "https://www.youtube.com.evil/watch?v=" + sermon.videoId, guide.url]) {
        await save(url);
      }
      const url = watch + sermon.videoId;
      await save(url, {keyword: "SERMON"});
      f.user = {active: true, pageAccess: {planner: "view"}};
      await save(url, {}, 403);
      assert.deepEqual(verified, []);
      f.user = editor;
      await save(watch + "foreign1234");
      await save(watch + "changed1234");
      await save(watch + "offline1234", {}, 503);
      assert.equal(f.records.size, 0);
      const {workflow} = await save(url, {}, 200);
      assert.equal(workflow.url, url);
      assert.deepEqual((await f.list()).workflows, [workflow]);
      await save(watch + "foreign1234", {revision: 1});
      assert.equal(f.records.get("WATCH").url, url);
      assert.deepEqual(verified, ["foreign1234", "changed1234", "offline1234",
        sermon.videoId, "foreign1234"]);
    });

test("pausing an existing sermon keyword works during a YouTube outage",
    async () => {
      let online = true;
      const f = workflowFixture(editor, {
        verify: async (videoId) => online ? {videoId} : null,
      });
      const w = {kind: "sermon", url: "https://www.youtube.com/watch?v=EvSEiQsomSY"};
      await f.save(w);
      online = false;
      await f.save({...w, revision: 1, active: false});
      await f.save({...w, revision: 2, active: true}, 400);
    });

test("SMS-only drafts need admin rights and cannot clear social routes",
    async () => {
      const f = workflowFixture();
      const input = {smsOnly: true, items: [], channels: [], active: false};
      await f.save(input, 403);
      f.KEYWORD_SMS_CREATION = "true";
      await f.save(input, 403);
      f.user = {...editor,
        pageAccess: {planner: "edit", integrations: "admin"}};
      await f.save({...input, active: true}, 400);
      await f.save({...input, channels: ["facebook"]}, 400);
      await f.save({...input, items: [fb]}, 400);
      await f.save({...input, keyword: "ABC"}, 400);
      const {workflow} = await f.save(input);
      assert.equal(workflow.smsOnly, true);
      assert.equal(workflow.active, false);
      assert.equal(f.feeds, 0);
      assert.deepEqual((await f.list()).workflows, [workflow]);
      await f.save({revision: 1});
      await f.save({...input, revision: 2}, 409);
      assert.deepEqual(f.records.get("GUIDE").channels, guide.channels);
    });

test("broadcasts cannot reappear via latest, history or a pasted watch URL",
    async () => {
      const uploads = async (videos) =>
        videos.filter((v) => v.videoId !== pilot.videoId);
      const run = api({uploads, latest: async () => pilot});
      const result = await run(list);
      assert.equal(result.latest, null);
      assert.deepEqual(result.videos, [sermon]);
      assert.equal(result.clips[1].videoId, pilot.videoId);
      await run({...verify, videoId: pilot.videoId}, 400);
      await run(save([{...ig, revision: 0, videoId: ""}], pilot.videoId), 400);
      const fail = await api({uploads: async () => {
        throw Error("Service offline");
      }})(list);
      assert.deepEqual(fail.videos, []);
      assert.ok(fail.unavailable.includes("youtube"));
    });

test("Central deletion requires edit rights and the exact saved revision",
    async () => {
      const f = workflowFixture();
      await f.save({});
      await f.remove({}, 401, "Bearer guest");
      f.user = {active: true, pageAccess: {planner: "view"}};
      await f.remove({}, 403);
      f.user = editor;
      for (const changes of [{keyword: "SERMON", confirm: "SERMON"},
        {keyword: "A/B", confirm: "A/B"}, {confirm: "guide"}, {revision: 0},
        {revision: "1"}, {deleteSms: true}]) await f.remove(changes, 400);
      await f.remove({revision: 2}, 409);
      f.revoke = true;
      await f.remove({}, 403);
      assert.equal(f.records.get("GUIDE").active, true);
    });

test("deletion removes the reply and keeps reused names safe from stale edits",
    async () => {
      const f = workflowFixture();
      await f.save({});
      const result = await f.remove({});
      assert.deepEqual(result, {deleted: true, keyword: "GUIDE", revision: 2});
      const marker = f.records.get("GUIDE");
      assert.equal(marker.deletedBy, "editor");
      for (const field of ["url", "message", "channels", "active"]) {
        assert.equal(marker[field], undefined);
      }
      assert.deepEqual((await f.list()).workflows, []);
      assert.deepEqual((await f.list()).removedRevisions, {GUIDE: 2});
      await f.remove({}, 409);
      await f.save({revision: 1}, 409);
      await f.save({}, 409);
      assert.equal((await f.save({revision: 2})).workflow.revision, 3);
      await f.remove({}, 409);
      assert.equal((await f.list()).workflows.length, 1);
      assert.equal(f.feeds, 0);
    });

test("only SMS admins may discard a Central SMS-only draft", async () => {
  const f = workflowFixture();
  f.KEYWORD_SMS_CREATION = "true";
  const admin = {...editor, pageAccess: {planner: "edit",
    integrations: "admin"}};
  f.user = admin;
  await f.save({smsOnly: true, active: false, channels: []});
  f.user = {...editor, pageAccess: {keywordManager: "edit",
    integrations: "none"}};
  await f.remove({}, 403);
  await f.save({revision: 1}, 403);
  assert.equal(f.records.get("GUIDE").smsOnly, true);
  f.user = admin;
  await f.remove({});
  assert.deepEqual((await f.list()).workflows, []);
});

test("social link opt-out persists for saved keywords and SERMON", async () => {
  const f = workflowFixture();
  await f.save({shortenSocial: "false"}, 400);
  await f.reply({shortenSocial: 0}, 400);
  await f.save({shortenSocial: false});
  await f.reply({shortenSocial: false});
  const result = await f.list();
  assert.equal(result.workflows[0].shortenSocial, false);
  assert.equal(result.sermonReply.shortenSocial, false);
  await f.save({revision: 1});
  await f.reply({revision: 1});
  const legacyEdit = await f.list();
  assert.equal(legacyEdit.workflows[0].shortenSocial, false);
  assert.equal(legacyEdit.sermonReply.shortenSocial, false);
  await f.save({revision: 2, shortenSocial: true});
  await f.reply({revision: 2, shortenSocial: true});
  const updated = await f.list();
  assert.notEqual(updated.workflows[0].shortenSocial, false);
  assert.notEqual(updated.sermonReply.shortenSocial, false);
});

test("Keyword Manager grants work without Planner and take precedence",
    async () => {
      const role = (keywordManager, planner = "admin") =>
        ({active: true, pageAccess: {keywordManager, planner}});
      const f = workflowFixture(role("edit", "none"));
      assert.equal((await f.list()).canEdit, true);
      await f.save({});
      await f.reply({});
      assert.equal(f.records.has("GUIDE"), true);
      for (const permission of ["view", "propose"]) {
        f.user = role(permission);
        assert.equal((await f.list()).canEdit, false);
        await f.save({}, 403);
        await f.reply({}, 403);
        await api({db: readOnly(f.user)})(verify, 403);
      }
      for (const permission of ["none", "bogus", "", null, true]) {
        f.user = role(permission);
        await f.list(403);
        await f.reply({}, 403);
        await f.save({}, 403);
        const run = api({db: readOnly(f.user)});
        for (const action of ["list", "postLabels", "verify", "save", "plan",
          "saveUpcoming", "cancelPlan"]) await run({action}, 403);
      }
      for (const permission of ["edit", "approve", "admin"]) {
        const run = api({db: readOnly(role(permission, "none"))});
        assert.equal((await run(list)).canEdit, true);
        assert.deepEqual(await run(verify), sermon);
      }
    });
