import assert from "node:assert/strict";
import test from "node:test";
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
  const db = {doc, runTransaction: (run) => run({
    get: (ref) => ref.get(),
    set: (ref, data, opt) => records.set(ref.path,
        opt?.merge ? {...records.get(ref.path), ...data} : data),
    update: (ref, data) => records.set(ref.path, {...records.get(ref.path), ...data}),
  })};
  const actor = {uid: "test", live: true, permission: "admin"};
  const api = createThumbnailAdmin({db, actorFor: async () => actor,
    authorize: async (channel) => {
      assert.equal(channel, channelId);
      if (!actor.grant) throw new Error("private info");
    }});
  async function request(body) {
    const res = {code: 200, set() {}, status(code) {this.code = code; return this;},
      json(data) {return {code: this.code, ...data};}};
    return api({method: body ? "POST" : "GET", body}, res);
  }
  return {db, actor, request};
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

test("missing grant, invalid titles and disabled state prevent YouTube writes", async () => {
  const {request, db} = setup();
  assert.equal((await request({...base, enabled: true, titles: []})).code, 400);
  const blocked = await request({...base, enabled: true});
  assert.equal(blocked.code, 409);
  assert.doesNotMatch(blocked.error, /private info/);
  assert.equal(await applyThumbnail({db, now: new Date("2026-06-07T14:00Z")}), "disabled");
});

test("successful video IDs are skipped, failed uploads stop after three tries", async () => {
  const {db, actor, request} = setup();
  actor.grant = true;
  const saved = await request({...base, enabled: true});
  assert.equal(saved.enabled, true);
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
  assert.equal(await job(), "disabled");
});

test("YouTube authorization requires both scopes and the CrossPointe channel", async () => {
  const read = async () => ({client_id: "mock", client_secret: "mock", refresh_token: "mock"});
  let scope = "https://www.googleapis.com/auth/youtube.readonly";
  let id = "other";
  const send = async (url) => Response.json(url.includes("channels") ?
    {items: [{id}]} : {scope, access_token: "granted"});
  await assert.rejects(thumbnailToken(channelId, read, send), /scopes/);
  scope += " https://www.googleapis.com/auth/youtube.upload";
  await assert.rejects(thumbnailToken(channelId, read, send), /channel/);
  id = channelId;
  assert.equal(await thumbnailToken(channelId, read, send), "granted");
});
