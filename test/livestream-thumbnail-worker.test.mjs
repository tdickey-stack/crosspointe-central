import assert from "node:assert/strict";
import test from "node:test";
import {inSundayWindow, runThumbnailJob} from "../functions/livestream-thumbnail/worker.js";

const broadcast = {
  id: "id-_0123456",
  snippet: {
    channelId: "church",
    title: "  Sunday Service ",
    actualStartTime: "2026-06-07T13:45:00Z",
  },
  status: {privacyStatus: "public", lifeCycleStatus: "live"},
};

function fixture(items = [broadcast], extra = {}) {
  const calls = [];
  const leases = [];
  const options = {
    now: new Date("2026-06-07T14:00:00Z"),
    channelId: "church",
    titles: [" Sunday Service "],
    accessToken: "test-token",
    image: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    claim: async (id) => {
      leases.push([id]);
      return true;
    },
    finish: async (id, ok) => leases.push([id, ok]),
    fetchImpl: async (url, init) => {
      calls.push({url: new URL(url), ...init});
      return Response.json({items, ...extra});
    },
  };
  return {calls, leases, options};
}

test("Sunday window follows Chicago daylight and standard time", async () => {
  for (const [iso, expected] of [
    ["2026-06-07T13:44:59Z", false],
    ["2026-06-07T13:45:00Z", true],
    ["2026-06-07T16:00:59Z", true],
    ["2026-06-07T16:01:00Z", false],
    ["2026-01-04T14:44:59Z", false],
    ["2026-01-04T14:45:00Z", true],
    ["2026-01-04T17:00:00Z", true],
    ["2026-01-05T15:00:00Z", false],
  ]) {
    assert.equal(inSundayWindow(new Date(iso)), expected, iso);
  }
  const {options, calls} = fixture();
  options.now = new Date("2026-01-05T15:00:00Z");
  assert.equal(await runThumbnailJob(options), "outside-window");
  assert.equal(calls.length, 0);
});

test("claims the unique match and posts the supplied JPEG once at age 15 minutes", async () => {
  const {options, calls, leases} = fixture([{}, broadcast]);
  assert.equal(await runThumbnailJob(options), "uploaded");
  assert.deepEqual(leases, [[broadcast.id], [broadcast.id, true]]);
  assert.equal(calls.length, 2);
  const [lookup, upload] = calls;
  for (const call of calls) {
    assert.equal(call.url.origin, "https://youtube.googleapis.com");
    assert.equal(call.headers.Authorization, "Bearer test-token");
    assert.ok(call.signal instanceof AbortSignal);
    assert.equal(call.redirect, "error");
  }
  assert.equal(lookup.method, "GET");
  assert.equal(lookup.url.pathname, "/youtube/v3/liveBroadcasts");
  assert.equal(lookup.url.searchParams.get("broadcastStatus"), "active");
  assert.equal(lookup.url.searchParams.has("mine"), false);
  assert.equal(upload.method, "POST");
  assert.equal(upload.url.pathname, "/upload/youtube/v3/thumbnails/set");
  assert.equal(upload.url.searchParams.get("videoId"), broadcast.id);
  assert.equal(upload.url.searchParams.get("uploadType"), "media");
  assert.equal(upload.headers["Content-Type"], "image/jpeg");
  assert.equal(upload.body, options.image);
});

test("skips nonpublic, ended, unrelated, stale and invalid broadcasts", async () => {
  const items = [
    {channelId: "other"},
    {title: "sunday service"},
    {title: "Sunday Service rehearsal"},
    {actualEndTime: "2026-06-07T13:59:00Z"},
    {actualStartTime: null},
    {actualStartTime: "invalid"},
    {actualStartTime: "2026-06-07T14:00:01Z"},
    {actualStartTime: "2026-05-31T13:45:00Z"},
  ].map((fields) => ({...broadcast, snippet: {...broadcast.snippet, ...fields}}));
  for (const fields of [{privacyStatus: "private"}, {privacyStatus: "unlisted"}, {lifeCycleStatus: "testing"}]) {
    items.push({...broadcast, status: {...broadcast.status, ...fields}});
  }
  const {options, calls, leases} = fixture(items);
  assert.equal(await runThumbnailJob(options), "no-match");
  assert.deepEqual(leases, []);
  assert.equal(calls.length, 1);
});

test("checks the actual start window separately from broadcast age", async () => {
  const {options} = fixture();
  options.now = new Date("2026-06-07T14:00:01Z");
  assert.equal(await runThumbnailJob(options), "no-match");
  const early = fixture([{...broadcast, snippet: {...broadcast.snippet, actualStartTime: "2026-06-07T13:44:59Z"}}]);
  early.options.now = new Date("2026-06-07T13:45:01Z");
  assert.equal(await runThumbnailJob(early.options), "no-match");
});

test("refuses ambiguous and incomplete lists and respects an existing claim", async () => {
  for (const {options, calls, leases} of [
    fixture([broadcast, {...broadcast, id: "another"}]),
    fixture([broadcast], {nextPageToken: "more"}),
  ]) {
    assert.equal(await runThumbnailJob(options), "ambiguous");
    assert.deepEqual(leases, []);
    assert.equal(calls.length, 1);
  }
  const {options, calls, leases} = fixture();
  options.claim = async () => false;
  assert.equal(await runThumbnailJob(options), "already-claimed");
  assert.deepEqual(leases, []);
  assert.equal(calls.length, 1);
});

test("releases failed uploads without exposing response or transport details", async () => {
  for (const fail of [
    () => new Response("test-token", {status: 403}),
    () => { throw new Error("test-token"); },
  ]) {
    const {options, leases} = fixture();
    const get = options.fetchImpl;
    options.fetchImpl = (url, init) => init.method === "GET" ? get(url, init) : fail();
    await assert.rejects(runThumbnailJob(options), /^Error: YouTube thumbnail upload failed( \(HTTP 403\))?$/);
    assert.deepEqual(leases, [[broadcast.id], [broadcast.id, false]]);
  }
});

test("skips starts between and after services, accepts the second title", async () => {
  for (const [time, result] of [
    ["14:16", "no-match"], ["14:50", "outside-window"],
    ["15:15", "uploaded"], ["15:30", "uploaded"],
    ["15:46", "no-match"], ["16:20", "outside-window"],
  ]) {
    const actualStartTime = "2026-06-07T" + time + ":00Z";
    const snippet = {...broadcast.snippet, actualStartTime, title: "Second Service"};
    const {options} = fixture([{...broadcast, snippet}]);
    options.now = new Date(actualStartTime);
    options.titles.push(snippet.title);
    assert.equal(await runThumbnailJob(options), result);
  }
});
