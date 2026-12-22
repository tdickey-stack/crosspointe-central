import assert from "node:assert/strict";
import test, {mock} from "node:test";
import {applyThumbnail, createThumbnailAdmin} from "../functions/livestream-thumbnail/settings.js";
import {thumbnailToken} from "../functions/livestream-thumbnail/oauth.js";
import {CREATIVE_YOUTUBE_CHANNEL_ID as channelId} from "../functions/reporting/creative-youtube.js";

const base = {revision: "", enabled: false, titles: ["Morning"]};
function setup() {
  const records = new Map();
  const doc = (path) => ({
    path, get: async () => ({data: () => records.get(path)}),
    collection: (key) => ({doc: (id) => doc(path + "/" + key + "/" + id)}),
  });
  const db = {doc, runTransaction: mock.fn((run) => run({
    get: (ref) => ref.get(),
    set: (ref, data, opt) => records.set(ref.path,
        opt?.merge ? {...records.get(ref.path), ...data} : data),
    update: (ref, data) => records.set(ref.path, {...records.get(ref.path), ...data}),
  }))};
  const actor = {uid: "test", live: true, permission: "admin"};
  const channels = [];
  const authorize = async (channel) => {
    channels.push(channel);
    if (!actor.grant) throw new Error("private info");
    return "private token";
  };
  const api = createThumbnailAdmin({db, actorFor: async () => actor, authorize});
  async function request(body) {
    const res = {code: 200, set() {}, status(code) {this.code = code; return this;},
      json(data) {return {code: this.code, ...data};}};
    return api({method: body ? "POST" : "GET", body}, res);
  }
  return {db, actor, request, records, channels};
}

test("only a live Settings admin can write and read-only users can preview", async () => {
  const {actor, request} = setup();
  actor.permission = "none";
  assert.equal((await request()).code, 403);
  actor.permission = "view";
  assert.equal((await request()).enabled, false);
  assert.equal((await request(base)).code, 403);
  actor.permission = "edit";
  assert.equal((await request(base)).code, 403);
  actor.permission = "admin";
  actor.live = false;
  assert.equal((await request(base)).code, 403);
});

test("saves a validated replacement offline, protects revision, restores original", async () => {
  const {request} = setup();
  const original = await request();
  assert.match(original.preview, /^data:image\/jpeg;base64,/);
  for (const image of ["data:image/jpeg;base64,SGVsbG8=", "bad", "x".repeat(2800001)]) {
    assert.equal((await request({...base, image})).code, 400);
  }
  const saved = await request({...base, image: original.preview});
  assert.equal(saved.code, 200);
  assert.ok(saved.revision);
  assert.equal(saved.original === original.preview, true);
  assert.equal((await request(base)).code, 409);
  const restored = await request({...base, revision: saved.revision, image: null});
  assert.equal(restored.preview === original.preview, true);
  assert.equal(restored.original, null);
});

test("only live admins can check YouTube access, without saving or exposing tokens", async () => {
  const {request, actor, channels, db, records} = setup();
  const check = () => request({action: "check"});
  for (const permission of ["none", "view", "propose", "edit", "approve"]) {
    actor.permission = permission;
    assert.equal((await check()).code, 403);
  }
  actor.permission = "admin";
  actor.live = false;
  assert.equal((await check()).code, 403);
  assert.deepEqual(channels, []);

  actor.live = true;
  const failed = await check();
  assert.deepEqual(failed, {code: 409, error: failed.error});
  assert.match(failed.error, /\S/);
  assert.doesNotMatch(failed.error, /private/);
  actor.grant = true;
  assert.deepEqual(await check(), {code: 200, verified: true});
  assert.deepEqual(channels, [channelId, channelId]);
  assert.equal(db.runTransaction.mock.callCount(), 0);
  assert.equal(records.size, 0);
});

test("invalid input cannot trigger authorization or a fallback save", async () => {
  const {request, db, channels} = setup();
  assert.equal((await request({...base, enabled: true, titles: []})).code, 400);
  assert.equal((await request({...base, enabled: true, image: "bad"})).code, 400);
  assert.deepEqual(channels, []);
  assert.equal(db.runTransaction.mock.callCount(), 0);
});

test("failed activation saves the titles and image once with uploads off", async () => {
  const {request, db, channels, records} = setup();
  const image = (await request()).preview;
  const titles = ["Morning", "Second service"];
  const saved = await request({...base, enabled: true, titles, image});
  assert.equal(saved.code, 200);
  assert.equal(saved.enabled, false);
  assert.ok(saved.revision);
  assert.match(saved.warning, /\S/);
  assert.doesNotMatch(JSON.stringify(saved), /private info/);
  assert.deepEqual(channels, [channelId]);
  assert.equal(db.runTransaction.mock.callCount(), 1);
  assert.equal(records.size, 1);
  const [stored] = records.values();
  assert.equal(stored.enabled, false);
  assert.deepEqual(stored.titles, titles);
  assert.ok(stored.image?.length);
  assert.equal(Object.hasOwn(stored, "warning"), false);

  const stale = await request({...base, enabled: true, image: null});
  assert.equal(stale.code, 409);
  const current = await request();
  assert.equal(current.revision, saved.revision);
  assert.deepEqual(current.titles, titles);
  assert.equal(current.preview === saved.preview, true);
  assert.equal(current.original === image, true);
  assert.equal(current.warning, undefined);
  assert.equal(await applyThumbnail({db, now: new Date("2026-06-07T14:00Z")}), "disabled");
});

test("successful video IDs are skipped, failed uploads stop after three tries", async () => {
  const {db, actor, request, channels} = setup();
  actor.grant = true;
  const saved = await request({...base, enabled: true});
  assert.equal(saved.enabled, true);
  assert.equal(saved.warning, undefined);
  assert.deepEqual(channels, [channelId]);
  let id = "success";
  let posts = 0;
  const job = () => applyThumbnail({db, now: new Date("2026-06-07T14:00Z"),
    authorize: async () => "test", fetchImpl: async (url, init) => {
      if (init.method === "GET") return Response.json({items: [{id,
        status: {lifeCycleStatus: "live", privacyStatus: "public"},
        snippet: {channelId, title: "Morning", actualStartTime: "2026-06-07T13:59Z"},
      }]});
      posts++;
      return new Response("", {status: id === "success" ? 200 : 500});
    }});
  assert.equal(await job(), "uploaded");
  assert.equal(await job(), "already-claimed");
  id = "failure";
  for (let i = 0; i < 3; i++) await assert.rejects(job(), /HTTP 500/);
  assert.equal(await job(), "already-claimed");
  assert.equal(posts, 4);
  actor.grant = false;
  assert.equal((await request({...base, revision: saved.revision})).enabled, false);
  assert.deepEqual(channels, [channelId]);
  assert.equal(await job(), "disabled");
});

const read = async () => ({
  client_id: "private-id", client_secret: "private-secret", refresh_token: "private-refresh",
});
const safeError = (pattern) => (error) => {
  assert.match(error.message, pattern);
  assert.doesNotMatch(error.message, /private-/);
  return true;
};

test("OAuth failures distinguish a rejected grant from an invalid client safely", async () => {
  const messages = new Set();
  for (const [error, status, pattern] of [
    ["invalid_grant", 400, /grant|refresh|expired|revoked|reconnect/i],
    ["invalid_client", 401, /client/i],
  ]) {
    const send = async () => Response.json({error, error_description: "private-detail"},
        {status});
    await assert.rejects(thumbnailToken(channelId, read, send), (failure) => {
      messages.add(failure.message);
      return safeError(pattern)(failure);
    });
  }
  assert.equal(messages.size, 2);
});

test("malformed credentials fail safely before contacting YouTube", async () => {
  const send = mock.fn();
  for (const malformed of [
    async () => ({client_id: "private-id", client_secret: "private-secret"}),
    async () => {throw new SyntaxError("private-json");},
  ]) {
    await assert.rejects(thumbnailToken(channelId, malformed, send),
        safeError(/credential|secret|configur|malformed|refresh.token|json/i));
  }
  assert.equal(send.mock.callCount(), 0);
});

test("YouTube authorization requires both scopes and the CrossPointe channel", async () => {
  const readonly = "https://www.googleapis.com/auth/youtube.readonly";
  const upload = "https://www.googleapis.com/auth/youtube.upload";
  let scope = readonly;
  let id = "private-other-channel";
  const send = async (url) => Response.json(url.includes("channels") ?
    {items: [{id}]} : {scope, access_token: "private-access"});
  await assert.rejects(thumbnailToken(channelId, read, send), safeError(/scopes/i));
  scope = upload;
  await assert.rejects(thumbnailToken(channelId, read, send), safeError(/scopes/i));
  scope = readonly + " " + upload;
  await assert.rejects(thumbnailToken(channelId, read, send), safeError(/channel/i));
  id = channelId;
  assert.equal(await thumbnailToken(channelId, read, send), "private-access");
});

test("refresh without scope still requires independent proof of both scopes", async () => {
  const send = async (url) => Response.json(url.includes("channels") ?
    {items: [{id: channelId}]} : {access_token: "test"});
  const scopes = ["https://www.googleapis.com/auth/youtube.readonly"];
  const lookup = async () => scopes;
  await assert.rejects(thumbnailToken(channelId, read, send, lookup), /youtube.upload/);
  scopes.push("https://www.googleapis.com/auth/youtube.upload");
  assert.equal(await thumbnailToken(channelId, read, send, lookup), "test");
  await assert.rejects(thumbnailToken(channelId, read, send, async () => {
    throw new Error("private-detail");
  }), safeError(/scopes/));
});

test("separates secret access denial from disabled API and transport errors", async () => {
  const deny = async () => {throw {response: {status: 403}, message: "private-secret"};};
  await assert.rejects(thumbnailToken(channelId, deny), safeError(/Secret Manager denied/));
  const send = async (url) => url.includes("channels") ?
    Response.json({error: {errors: [{reason: "accessNotConfigured"}]}}, {status: 403}) :
    Response.json({access_token: "private-access", scope:
      "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload"});
  await assert.rejects(thumbnailToken(channelId, read, send), safeError(/Enable YouTube Data API/));
  await assert.rejects(thumbnailToken(channelId, read, deny), safeError(/Google OAuth/));
});
