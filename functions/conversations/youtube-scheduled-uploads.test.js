import test from "node:test";
import assert from "node:assert/strict";
import {CREATIVE_YOUTUBE_CHANNEL_ID as channelId} from
  "../reporting/creative-youtube.js";
import {uploadFilter} from "./youtube-uploads.js";

const credentials = () => ({clientId: "client", clientSecret: "secret",
  refreshToken: "refresh"});
const now = () => Date.parse("2026-12-27T00:00:00Z");
const publishAt = "2026-12-27T07:00:00-06:00";
const scheduledAt = "2026-12-27T13:00:00.000Z";
const publishedAt = "2026-12-26T19:00:00.000Z";
const playlistId = "ownedUploads";
const videoId = (n) => String(n).padStart(11, "0");

function video(n, title, status, snippet, extra) {
  return {id: videoId(n),
    snippet: {title, channelId, liveBroadcastContent: "none", publishedAt,
      ...snippet},
    status: {privacyStatus: "private", uploadStatus: "processed", publishAt,
      ...status}, ...extra};
}

function file(n, widthPixels, heightPixels, durationMs, rotation = "none") {
  return {id: videoId(n), fileDetails: {durationMs,
    videoStreams: [{widthPixels, heightPixels, rotation}]}};
}

function provider(get) {
  const requests = [];
  const filter = uploadFilter({credentials, now, fetchImpl: async (url, o) => {
    assert.equal(o.redirect, "error");
    requests.push(new URL(url));
    if (o.method === "POST") {
      assert.equal(url, "https://oauth2.googleapis.com/token");
      return Response.json({access_token: "token", expires_in: 3600});
    }
    assert.equal(o.headers.Authorization, "Bearer token");
    return get(requests.at(-1));
  }});
  return {filter, requests};
}

test("scheduled choices come from a bounded scan of uploads", async () => {
  const items = [
    video(1, "Sunday upload"),
    video(2, "Tagged #Shorts", {uploadStatus: "uploaded"}),
    video(3, "Vertical clip", {publishAt: "2026-12-27T12:00:00Z"}),
    video(4, "A draft", {publishAt: undefined}),
    video(5, "A past schedule", {publishAt: publishedAt}),
    video(6, "Malformed schedule", {publishAt: "tomorrow"}),
    video(7, "Service #CPOnline"),
    video(8, "Replay", {}, {}, {liveStreamingDetails: {}}),
    video(9, "Broadcast", {}, {liveBroadcastContent: "upcoming"}),
    video(10, "Foreign", {}, {channelId: "other"}),
    video(11, "Unlisted", {privacyStatus: "unlisted"}),
    video(12, "Rejected", {uploadStatus: "rejected"}),
    video(13, "Public", {privacyStatus: "public"}),
    video(14, "Square long upload"),
  ];
  const {filter, requests} = provider(({pathname, searchParams: params}) => {
    if (pathname.endsWith("/channels")) {
      assert.equal(params.get("mine"), "true");
      assert.equal(params.get("fields"),
          "items(id,contentDetails(relatedPlaylists(uploads)))");
      return Response.json({items: [{id: channelId,
        contentDetails: {relatedPlaylists: {uploads: playlistId}}}]});
    }
    if (pathname.endsWith("/playlistItems")) {
      assert.equal(params.get("playlistId"), playlistId);
      assert.equal(params.get("maxResults"), "50");
      const page = Number(params.get("pageToken") || "0");
      const uploads = items.slice(page * 5, (page + 1) * 5);
      return Response.json({nextPageToken: String(page + 1),
        items: uploads.map(({id}) => ({contentDetails: {videoId: id}}))});
    }
    const ids = params.get("id").split(",");
    if (params.get("part") === "fileDetails") {
      assert.deepEqual(ids, [videoId(1), videoId(3), videoId(14)]);
      return Response.json({items: [file(1, 1920, 1080, "1500"),
        file(3, 1920, 1080, "180000", "counterClockwise"),
        file(14, 1080, 1080, "180001")]});
    }
    assert.match(params.get("fields"), /status\([^)]*publishAt/);
    return Response.json({items: [...items.filter(({id}) => ids.includes(id)),
      video(90, "Not in the uploads playlist")]});
  });
  assert.deepEqual(await filter.scheduled(), [
    {videoId: videoId(3), title: "Vertical clip",
      scheduledAt: "2026-12-27T12:00:00.000Z", short: true},
    {videoId: videoId(1), title: "Sunday upload", scheduledAt, short: false},
    {videoId: videoId(2), title: "Tagged #Shorts", scheduledAt, short: true},
    {videoId: videoId(14), title: "Square long upload", scheduledAt,
      short: false},
  ]);
  const pages = requests.filter((request) =>
    request.pathname.endsWith("/playlistItems"));
  assert.deepEqual(pages.map((page) => page.searchParams.get("pageToken")),
      [null, "1", "2"]);
});

test("lookup rechecks publication and keeps the regular filter's exclusions",
    async () => {
      const item = video(1, "Clip #Shorts");
      const clip = {videoId: item.id, title: item.snippet.title, short: true};
      const {filter, requests} = provider(() => Response.json({items: [item]}));
      assert.equal(await filter.lookup("bad"), null);
      assert.equal(requests.length, 0);
      assert.deepEqual(await filter.lookup(item.id), {...clip, scheduledAt});
      item.status.publishAt = publishedAt;
      assert.equal(await filter.lookup(item.id), null);
      item.status.privacyStatus = "unlisted";
      assert.equal(await filter.lookup(item.id), null);
      item.status.privacyStatus = "public";
      item.status.uploadStatus = "uploaded";
      assert.equal(await filter.lookup(item.id), null);
      item.status.uploadStatus = "processed";
      assert.deepEqual(await filter.lookup(item.id), {...clip, publishedAt});
      assert.deepEqual(await filter([clip]), []);
      const service = {...clip, title: "Service #CPOnline"};
      assert.deepEqual(await filter([service]), []);
      assert.equal(requests.filter((request) =>
        request.hostname === "oauth2.googleapis.com").length, 1);
    });

test("published checks public processing in batches", async () => {
  const items = Array.from({length: 54}, (_, i) =>
    video(i, "Upload #short", {privacyStatus: "public"}));
  items[0].status.privacyStatus = "private";
  items[1].status.uploadStatus = "uploaded";
  items[2].snippet.title = "Service #cponline";
  items[3].liveStreamingDetails = {};
  items[4].snippet.channelId = "other";
  items[5].snippet.publishedAt = "";
  const batches = [];
  let unavailable = false;
  const {filter} = provider(({searchParams: params}) => {
    assert.equal(params.get("part"), "snippet,status,liveStreamingDetails");
    const ids = params.get("id").split(",");
    batches.push(ids.length);
    if (unavailable && ids.length < 50) return new Response("", {status: 503});
    return Response.json({items: items.filter(({id}) => ids.includes(id))});
  });
  const ids = items.map(({id}) => id);
  assert.deepEqual(await filter.published([...ids, ids[0], "invalid"]),
      items.slice(6).map(({id, snippet}) =>
        ({videoId: id, title: snippet.title, publishedAt, short: true})));
  assert.deepEqual(batches, [50, 4]);
  unavailable = true;
  await assert.rejects(filter.published(ids), /YouTube check unavailable/);
});

test("wrong channel fails discovery and file details are optional",
    async () => {
      const item = video(1, "Video");
      const {filter} = provider(({pathname, searchParams: params}) => {
        if (pathname.endsWith("/channels")) {
          return Response.json({items: [{id: "other",
            contentDetails: {relatedPlaylists: {uploads: "wrongUploads"}}}]});
        }
        assert.equal(pathname, "/youtube/v3/videos");
        if (params.get("part") === "fileDetails") {
          return new Response("", {status: 403});
        }
        return Response.json({items: [item]});
      });
      await assert.rejects(filter.scheduled(), /YouTube uploads unavailable/);
      assert.deepEqual(await filter.lookup(item.id),
          {videoId: item.id, title: "Video", scheduledAt, short: false});
    });
