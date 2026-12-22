import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test, {mock} from "node:test";
import {createThumbnailAdmin} from "../functions/livestream-thumbnail/settings.js";
import {CREATIVE_YOUTUBE_CHANNEL_ID as channelId} from "../functions/reporting/creative-youtube.js";

const jpeg = await readFile(new URL("../functions/livestream-thumbnail/default.jpg", import.meta.url));
// Insert a JPEG comment to distinguish the saved image from the bundled fallback.
const image = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([255, 254, 0, 4, 65, 66]), jpeg.subarray(2)]);
const revision = "current";
const videoId = "A_bC-dE1234";
const title = "Tuesday private rehearsal";
const find = {action: "findPrivate", revision};
const upload = {action: "testThumbnail", revision, videoId, title};
const live = {id: videoId, snippet: {channelId, title, actualStartTime: "2026-06-09T15:10:00Z"},
  status: {lifeCycleStatus: "live", privacyStatus: "private"}};
const other = {...live, id: "FghIJklM567"};
const privacy = (privacyStatus) => ({...live, status: {...live.status, privacyStatus}});
const details = (changes) => ({...live, snippet: {...live.snippet, ...changes}});

function setup(t) {
  const actor = {live: true, permission: "admin"};
  const settings = {image, revision, enabled: false, titles: []};
  const write = mock.fn();
  const db = {runTransaction: write, doc: () => ({
    get: async () => ({data: () => settings}), set: write, update: write, collection: write,
  })};
  t.after(() => assert.equal(write.mock.callCount(), 0));
  const state = {actor, list: {items: [live]}, requests: [], channels: []};
  const api = createThumbnailAdmin({db, actorFor: async () => actor,
    authorize: async (id) => {
      state.channels.push(id);
      if (state.revoked) throw new Error("sensitive-grant");
      return "sensitive-access";
    },
    fetchImpl: async (url, init) => {
      state.requests.push({url: new URL(url), ...init});
      if (state.fail === init.method) throw new Error("sensitive-transport");
      return init.method === "GET" ? Response.json(state.list) : new Response("");
    }});
  state.post = async (body) => {
    const res = {code: 200, set() {}, status(code) {this.code = code; return this;},
      json(data) {return {code: this.code, ...data};}};
    const result = await api({method: "POST", body}, res);
    assert.doesNotMatch(JSON.stringify(result), /sensitive-/);
    return result;
  };
  return state;
}

test("find previews one private stream, then confirmation rechecks and uploads the saved JPEG", async (t) => {
  const s = setup(t);
  s.list.items.push({...privacy("public"), id: other.id});
  assert.deepEqual(await s.post(find), {code: 200, videoId, title});
  assert.deepEqual(s.requests.map((r) => r.method), ["GET"]);
  assert.deepEqual(await s.post(upload), {code: 200, uploaded: true, videoId});
  assert.deepEqual(s.channels, [channelId, channelId]);
  assert.deepEqual(s.requests.map((r) => r.method), ["GET", "GET", "POST"]);
  for (const {url, headers} of s.requests.slice(0, 2)) {
    assert.equal(url.pathname, "/youtube/v3/liveBroadcasts");
    assert.equal(url.searchParams.get("broadcastStatus"), "active");
    assert.equal(headers.Authorization, "Bearer sensitive-access");
  }
  const {url, headers, body} = s.requests[2];
  assert.equal(url.pathname, "/upload/youtube/v3/thumbnails/set");
  assert.equal(url.searchParams.get("videoId"), videoId);
  assert.equal(url.searchParams.get("uploadType"), "media");
  assert.equal(headers["Content-Type"], "image/jpeg");
  assert.equal(headers.Authorization, "Bearer sensitive-access");
  assert.ok(image.equals(body));
});

test("both actions reject absent, ambiguous, or incomplete private broadcast lists", async (t) => {
  const s = setup(t);
  for (const list of [{items: []}, {items: [live, other]}, {items: [live], nextPageToken: "next"}]) {
    s.list = list;
    assert.equal((await s.post(find)).code, 409);
    assert.ok((await s.post(upload)).code >= 400);
  }
  assert.ok(s.requests.every((r) => r.method === "GET"));
});

test("confirmation refuses changed or ineligible streams", async (t) => {
  const s = setup(t);
  assert.equal((await s.post(find)).code, 200);
  for (const item of [other, details({title: "Renamed"})]) {
    s.list = {items: [item]};
    assert.ok((await s.post(upload)).code >= 400);
  }
  for (const item of [privacy("public"), privacy("unlisted"),
    details({actualEndTime: "2026-06-09T15:20:00Z"}), details({actualStartTime: null}),
    details({channelId: "UC_wrong_channel"}), details({title: ""}),
    {...live, status: {...live.status, lifeCycleStatus: "complete"}}]) {
    s.list = {items: [item]};
    assert.equal((await s.post(find)).code, 409);
    assert.ok((await s.post(upload)).code >= 400);
  }
  assert.ok(s.requests.every((r) => r.method === "GET"));
});

test("only live admins with the current revision can find or test", async (t) => {
  const s = setup(t);
  for (const action of [find, upload]) {
    s.actor.permission = "edit";
    assert.ok((await s.post(action)).code >= 400);
    s.actor.permission = "admin";
    s.actor.live = false;
    assert.ok((await s.post(action)).code >= 400);
    s.actor.live = true;
    assert.ok((await s.post({...action, revision: "stale"})).code >= 400);
  }
  assert.equal(s.requests.length, 0);
  const override = "data:image/jpeg;base64," + jpeg.toString("base64");
  assert.ok((await s.post({...upload, image: override})).code >= 400);
  assert.ok(s.requests.every((r) => r.method === "GET"));
});

test("grant, lookup and upload failures are sanitized and never reported as success", async (t) => {
  const s = setup(t);
  s.revoked = true;
  for (const action of [find, upload]) assert.ok((await s.post(action)).code >= 400);
  assert.equal(s.requests.length, 0);
  s.revoked = false;
  s.fail = "GET";
  for (const action of [find, upload]) assert.ok((await s.post(action)).code >= 400);
  assert.ok(s.requests.every((r) => r.method === "GET"));
  s.fail = "POST";
  assert.ok((await s.post(upload)).code >= 400);
  assert.equal(s.requests.filter((r) => r.method === "POST").length, 1);
});
