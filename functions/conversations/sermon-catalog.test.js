import test from "node:test";
import assert from "node:assert/strict";
import {accounts} from "./sermon-reply.js";
import {loadPosts, loadReels} from "./sermon-catalog.js";

const pageToken = "test-page-token";
const fb = {
  id: accounts.facebook + "_1234567890123456789",
  from: {id: accounts.facebook},
  permalink_url: "https://www.facebook.com/reel/987654321/?mibextid=test",
  created_time: "2026-04-15T17:50:00+0000",
  message: "A Sunday message",
  full_picture: "https://scontent.xx.fbcdn.net/cover.jpg?size=100",
};
const ig = {
  id: "18123456789012345",
  owner: {id: accounts.instagram},
  permalink: "https://www.instagram.com/reel/Aa_B-cD1/",
  media_type: "VIDEO",
  media_product_type: "REELS",
  timestamp: "2026-04-15T18:00:00+0000",
  caption: "A second message",
  thumbnail_url: "https://scontent.cdninstagram.com/reel.jpg",
};

function graph(data, paging) {
  return {ok: true, json: async () => ({data, paging})};
}

test("uses only authenticated GETs and returns exact webhook IDs", async () => {
  const requests = [];
  const result = await loadReels({pageToken, fetchImpl: async (url, init) => {
    requests.push({url: new URL(url), init});
    return url.includes("/media?") ? graph([ig]) : graph([fb]);
  }});
  assert.equal(requests.length, 2);
  for (const {url, init} of requests) {
    assert.equal(url.origin, "https://graph.facebook.com");
    const item = url.pathname.endsWith("/media") ? ig : fb;
    const path = item === ig ?
      accounts.instagram + "/media" : accounts.facebook + "/published_posts";
    assert.equal(url.pathname, "/v27.0/" + path);
    assert.deepEqual(url.searchParams.get("fields").split(",").sort(),
        Object.keys(item).sort());
    assert.equal(url.searchParams.get("limit"), "50");
    assert.equal(url.href.includes(pageToken), false);
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers.Authorization, "Bearer " + pageToken);
  }
  assert.deepEqual(result, {unavailable: [], clips: [{
    platform: "instagram", mediaId: ig.id, url: ig.permalink,
    publishedAt: "2026-04-15T18:00:00.000Z",
    thumbnail: ig.thumbnail_url, caption: ig.caption,
  }, {
    platform: "facebook", mediaId: fb.id,
    url: "https://www.facebook.com/reel/987654321/",
    publishedAt: "2026-04-15T17:50:00.000Z",
    thumbnail: fb.full_picture, caption: fb.message,
  }]});
});

test("excludes foreign content, non-Reels and unsafe IDs", async () => {
  const facebook = [null, {...fb, from: {id: "789"}},
    {...fb, id: "789_888"}, {...fb, id: "1234"},
    {...fb, id: accounts.facebook + "_abc"},
    {...fb, permalink_url: "https://www.facebook.com/posts/1234/"},
    {...fb, permalink_url: ig.permalink}, {...fb, created_time: "unknown"}];
  const instagram = [{...ig, owner: {id: "789"}},
    {...ig, id: Number(ig.id)}, {...ig, id: "123_456"},
    {...ig, media_type: "IMAGE"}, {...ig, media_product_type: "STORY"},
    {...ig, permalink: "https://www.instagram.com.example/reel/abc/"}];
  const result = await loadReels({pageToken, fetchImpl: async (url) =>
    graph(url.includes("/media?") ? instagram : facebook)});
  assert.deepEqual(result, {clips: [], unavailable: []});
});

test("drops unsafe thumbnails, duplicates and extra fields", async () => {
  const item = {...ig, caption: null, thumbnail_url: "https://evil.test/",
    private: "not part of the clip"};
  const {clips} = await loadReels({pageToken, fetchImpl: async (url) =>
    url.includes("/media?") ? graph([item, item]) : graph([{...fb,
      full_picture: fb.full_picture + "&access_token=" + pageToken}])});
  assert.equal(clips.length, 2);
  assert.equal(clips[0].caption, "");
  assert.deepEqual(clips.map(({thumbnail}) => thumbnail), ["", ""]);
  assert.equal(Object.hasOwn(clips[0], "private"), false);
});

test("isolates outages without exposing errors or credentials", async () => {
  for (const failure of [
    async () => ({ok: false}),
    async () => ({ok: true, json: async () => ({error: pageToken, data: []})}),
    async () => graph({}),
    async () => {
      throw new Error(pageToken);
    },
  ]) {
    const result = await loadReels({pageToken, fetchImpl: async (url) =>
      url.includes("/media?") ? graph([ig]) : failure()});
    assert.deepEqual(result.unavailable, ["facebook"]);
    assert.deepEqual(result.clips.map((clip) => clip.mediaId), [ig.id]);
    assert.equal(JSON.stringify(result).includes(pageToken), false);
  }
  let calls = 0;
  const result = await loadReels({pageToken: "", fetchImpl: async () => {
    calls++;
  }});
  assert.deepEqual(result, {clips: [], unavailable: ["facebook", "instagram"]});
  assert.equal(calls, 0);
});

test("looks up links by cursor without following arbitrary URLs", async () => {
  const requests = [];
  const after = "cursor&access_token=evil#fragment";
  const result = await loadReels({pageToken,
    url: "https://instagram.com/crosspointe.tv/p/Aa_B-cD1/?igsh=abc",
    fetchImpl: async (url, init) => {
      requests.push({url: new URL(url), signal: init.signal});
      return requests.length === 1 ?
        graph([{...ig, permalink: ig.permalink.toLowerCase()}], {
          next: "https://evil.test/other?token=" + pageToken, cursors: {after},
        }) : graph([ig]);
    }});
  assert.deepEqual(result.clips.map((clip) => clip.mediaId), [ig.id]);
  assert.equal(requests.length, 2);
  const [first, second] = requests;
  assert.equal(second.url.searchParams.get("after"), after);
  second.url.searchParams.delete("after");
  assert.equal(second.url.href, first.url.href);
  assert.equal(second.signal, first.signal);
});

test("Facebook video URL resolves to a Page post ID", async () => {
  const result = await loadReels({pageToken,
    url: "https://m.facebook.com/reel/987654321",
    fetchImpl: async () => graph([fb])});
  assert.deepEqual(result.clips.map((clip) => clip.mediaId), [fb.id]);
});

test("bounds catalog reads even for a missing clip", async () => {
  let calls = 0;
  const fetchImpl = async () => graph([], {next: "https://evil.test/",
    cursors: {after: String(++calls)}});
  await loadReels({pageToken, fetchImpl});
  assert.equal(calls, 2);
  calls = 0;
  assert.deepEqual(await loadReels({pageToken, fetchImpl, url: ig.permalink}),
      {clips: [], unavailable: []});
  assert.equal(calls, 4);
  for (const url of ["https://facebook.com@evil.test/reel/12345",
    "https://instagram.com.invalid/p/abcdef/", "http://localhost/", 123]) {
    assert.deepEqual(await loadReels({pageToken, fetchImpl, url}),
        {clips: [], unavailable: []});
  }
  assert.equal(calls, 4);
});

test("keyword catalog includes owned posts and strips tracking", async () => {
  const photo = {...ig, id: "101", media_type: "IMAGE",
    media_product_type: "FEED", thumbnail_url: null,
    media_url: ig.thumbnail_url, permalink: "https://instagram.com/p/Ab/?q=1"};
  const carousel = {...photo, id: "102", media_type: "CAROUSEL_ALBUM",
    permalink: "https://www.instagram.com/p/Cd/"};
  const page = {...fb, id: accounts.facebook + "_456",
    permalink_url: "https://facebook.com/CrossPointe/posts/pfbid123?ref=abc"};
  const stories = {...photo, id: "103", media_product_type: "STORY"};
  const fetchImpl = async (url) => url.includes("/media?") ?
    graph([ig, photo, carousel, stories,
      {...photo, id: "104", owner: {id: "other"}},
      {...photo, id: "105", permalink: "https://instagram.com.evil/p/Ab/"}]) :
    graph([fb, page, {...page, id: accounts.facebook + "_789",
      permalink_url: "https://www.facebook.com/l.php?u=evil"},
    {...page, id: accounts.facebook + "_888", from: {id: "other"}}]);
  const {clips} = await loadPosts({pageToken, fetchImpl});
  assert.deepEqual(clips.map((item) => item.url), [ig.permalink,
    "https://www.instagram.com/p/Ab/", carousel.permalink,
    "https://www.facebook.com/reel/987654321/",
    "https://www.facebook.com/CrossPointe/posts/pfbid123"]);
  assert.equal(clips[1].thumbnail, photo.media_url);
  const reels = await loadReels({pageToken, fetchImpl});
  assert.deepEqual(reels.clips.map((item) => item.mediaId), [ig.id, fb.id]);
});
