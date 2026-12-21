import test from "node:test";
import assert from "node:assert/strict";
import {CREATIVE_YOUTUBE_CHANNEL_ID as channelId} from
  "../reporting/creative-youtube.js";
import {loadVideos, verifyVideo} from "./sermon-videos.js";

const videoId = "aBC_-456789";
const youtube = "https://www.youtube.com";
const author = youtube + "/@CrossPointeChurchOK";

function entry(id, title, day, link = "/watch?v=" + id, owner = channelId) {
  return `<entry><yt:videoId>${id}</yt:videoId>
    <yt:channelId>${owner}</yt:channelId>
    <title>${title}</title>
    <link rel="alternate" href="${youtube}${link}"/>
    <published>2026-06-${day}T14:00:00+00:00</published>
    <media:group><media:title>other title</media:title></media:group>
  </entry>`;
}

function feed(entries, owner = channelId) {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <yt:channelId>${owner}</yt:channelId>${entries}
    </feed>`);
}

function embed(changes = {}) {
  return Response.json({
    title: "Sunday message", author_url: author,
    html: `<iframe src="${youtube}/embed/${videoId}?feature=oembed"></iframe>`,
    ...changes,
  });
}

test("lists recent church videos, newest first and streams last", async () => {
  const videos = await loadVideos(async (url, init) => {
    assert.equal(url, youtube + "/feeds/videos.xml?channel_id=" + channelId);
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    assert.ok(init.signal instanceof AbortSignal);
    return feed([
      entry("11111111111", "#CPOnline Sunday", "28"),
      entry("22222222222", "First &amp; second", "14"),
      entry("33333333333", "Short", "23", "/shorts/33333333333"),
      entry(videoId, "<![CDATA[  Jesus & Peter  ]]>", "21"),
      entry("44444444444", "Guest channel", "20", "/watch", "UCother"),
      entry("55555555555", "Invalid date", "40"),
      entry("invalid", "Malformed ID", "21"),
      entry("22222222222", "First &amp; second", "14"),
    ].join(""), channelId.slice(2));
  });
  assert.deepEqual(videos, [
    {videoId, title: "Jesus & Peter", publishedAt: "2026-06-21T14:00:00.000Z"},
    {videoId: "22222222222", title: "First & second",
      publishedAt: "2026-06-14T14:00:00.000Z"},
    {videoId: "11111111111", title: "#CPOnline Sunday",
      publishedAt: "2026-06-28T14:00:00.000Z"},
  ]);
});

test("distinguishes an empty feed from upstream failures", async () => {
  assert.deepEqual(await loadVideos(async () => feed("")), []);
  for (const response of [new Response("", {status: 503}),
    new Response("<html>not a feed</html>"), feed("", "UCother")]) {
    await assert.rejects(loadVideos(async () => response));
  }
});

test("verifies the exact ID with oEmbed and both church author URLs",
    async () => {
      for (const owner of [author, youtube + "/channel/" + channelId]) {
        const result = await verifyVideo(videoId, async (url, init) => {
          const endpoint = new URL(url);
          assert.equal(endpoint.origin, youtube);
          assert.equal(endpoint.pathname, "/oembed");
          assert.equal(endpoint.searchParams.get("url"),
              youtube + "/watch?v=" + videoId);
          assert.equal(endpoint.searchParams.get("format"), "json");
          assert.equal(init.method, "GET");
          assert.equal(init.redirect, "error");
          assert.ok(init.signal instanceof AbortSignal);
          return embed({author_url: owner});
        });
        assert.deepEqual(result, {videoId, title: "Sunday message"});
      }
    });

test("rejects invalid IDs locally and unrelated videos remotely", async () => {
  for (const invalid of [null, 12345678901, "1234567890/", "bad", [videoId]]) {
    assert.equal(await verifyVideo(invalid, assert.fail), null);
  }
  for (const response of [
    embed({author_url: author + "Imposter"}),
    embed({author_url: "https://example.com/@CrossPointeChurchOK"}),
    embed({html: `<iframe src="${youtube}/embed/12345678901"></iframe>`}),
    new Response("", {status: 404}), new Response("", {status: 401}),
  ]) {
    assert.equal(await verifyVideo(videoId, async () => response), null);
  }
});

test("verification propagates upstream failures", async () => {
  for (const response of [new Response("", {status: 503}),
    new Response("", {status: 429}), new Response("invalid"),
    Response.json({})]) {
    await assert.rejects(verifyVideo(videoId, async () => response));
  }
});

test("latest sermon uses only published church playlist videos", async () => {
  const {latestVideo, playlist} = await import("./sermon-videos.js");
  const now = () => Date.parse("2026-06-25T16:00:00Z");
  const collection = (id = playlist) => feed(
      "<yt:playlistId>" + id + "</yt:playlistId>" +
      entry("55555555555", "Scheduled", "28") +
      entry("66666666666", "#cponline 9am", "24") +
      entry("44444444444", "Promo", "23", "/shorts/44444444444") +
      entry("33333333333", "Quick #Shorts", "23") +
      entry("22222222222", "Prior", "14") +
      entry("77777777777", "Other", "22", "/watch?v=77777777777", "other") +
      entry(videoId, "Current", "21"));
  const found = await latestVideo(async (url) => {
    if (url.startsWith(youtube + "/oembed")) {
      assert.equal(new URL(url).searchParams.get("url"),
          youtube + "/watch?v=" + videoId);
      return embed();
    }
    assert.equal(url, youtube + "/feeds/videos.xml?playlist_id=" + playlist);
    return collection();
  }, now);
  assert.deepEqual(found, {videoId, title: "Sunday message",
    publishedAt: "2026-06-21T14:00:00.000Z"});
  await assert.rejects(latestVideo(async () => collection("foreign"), now));
  await assert.rejects(latestVideo(async (url) => url.includes("oembed") ?
    embed({author_url: youtube + "/@elsewhere"}) : collection(), now));
});
