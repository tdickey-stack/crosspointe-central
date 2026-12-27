import test from "node:test";
import assert from "node:assert/strict";
import {loadUpcomingReels} from "./sermon-catalog.js";
import {accounts} from "./sermon-reply.js";

const pageToken = "mock-page-token";
const endpoint = "https://graph.facebook.com/v27.0/" + accounts.facebook +
  "/videos";
const reel = {
  id: "987654321987654321",
  post_id: "1234567890123456789",
  description: "A long caption. ".repeat(50),
  published: false,
  permalink_url: "/reel/987654321987654321/?ref=feed",
  picture: "https://scontent.xx.fbcdn.net/cover.jpg?size=100",
  created_time: "2026-12-27T21:15:00+0000",
  scheduled_publish_time: Date.parse("2026-12-29T14:00:00Z") / 1000,
};

function graph(data, paging) {
  return {ok: true, json: async () => ({data, paging})};
}

test("loads Page videos with webhook IDs and captions", async () => {
  const draft = {...reel,
    id: "987654321000000000",
    post_id: accounts.facebook + "_9876",
    description: "",
    permalink_url: "https://m.facebook.com/reel/987654321000000000",
    picture: "https://scontent.xx.fbcdn.net/cover.jpg?access_token=private",
    created_time: "2026-12-28T10:00:00+0000",
    scheduled_publish_time: undefined,
  };
  const result = await loadUpcomingReels({pageToken,
    fetchImpl: async (url, init) => {
      const {origin, pathname, searchParams} = new URL(url);
      assert.equal(origin + pathname, endpoint);
      assert.equal(searchParams.get("limit"), "100");
      assert.deepEqual(searchParams.get("fields").split(",").sort(),
          Object.keys(reel).sort());
      assert.equal(url.includes(pageToken), false);
      assert.equal(init.method, "GET");
      assert.equal(init.redirect, "error");
      assert.ok(init.signal instanceof AbortSignal);
      assert.equal(init.headers.Authorization, "Bearer " + pageToken);
      return graph([reel, draft]);
    },
  });
  assert.deepEqual(result, {unavailable: [], clips: [{
    platform: "facebook",
    mediaId: draft.post_id,
    caption: "",
    url: "https://www.facebook.com/reel/987654321000000000/",
    thumbnail: "",
    publishedAt: "",
    scheduledAt: "",
    uploadedAt: "2026-12-28T10:00:00.000Z",
  }, {
    platform: "facebook",
    mediaId: accounts.facebook + "_" + reel.post_id,
    caption: reel.description,
    url: "https://www.facebook.com/reel/987654321987654321/",
    thumbnail: reel.picture,
    publishedAt: "",
    scheduledAt: "2026-12-29T14:00:00.000Z",
    uploadedAt: "2026-12-27T21:15:00.000Z",
  }]});
});

test("requires explicit unpublished status, a Page post ID and a Reel URL",
    async () => {
      const bad = [
        null,
        {...reel, published: true},
        {...reel, published: "false"},
        {...reel, published: undefined},
        {...reel, post_id: undefined},
        {...reel, post_id: 1234},
        {...reel, post_id: "1234_1234"},
        {...reel, post_id: "9".repeat(33)},
        {...reel, post_id: "p1"},
        {...reel, permalink_url: "/CrossPointe/videos/1234/"},
        {...reel, permalink_url: "https://evil.test/reel/1234/"},
        {...reel, permalink_url: "//evil.test/reel/1234/"},
        {...reel, permalink_url: "https://www.instagram.com/reel/abc/"},
        {...reel, created_time: "unavailable"},
      ];
      assert.deepEqual(await loadUpcomingReels({
        pageToken, fetchImpl: async () => graph(bad),
      }), {unavailable: [], clips: []});
    });

test("follows escaped cursors and deduplicates by the canonical Page post ID",
    async () => {
      const after = "cursor&access_token=injected#fragment";
      const requests = [];
      const result = await loadUpcomingReels({pageToken,
        fetchImpl: async (url, init) => {
          requests.push({url: new URL(url), signal: init.signal});
          if (requests.length === 1) {
            return graph([reel], {cursors: {after},
              next: "https://evil.test/other?access_token=" + pageToken});
          }
          return graph([
            {...reel, post_id: accounts.facebook + "_" + reel.post_id},
            {...reel, post_id: "1234", picture: "https://evil.test/cover.jpg",
              scheduled_publish_time: "2026-12-30T08:00:00-06:00"},
          ], {cursors: {after}, next: "https://evil.test/loop"});
        },
      });
      assert.equal(requests.length, 2);
      const [first, second] = requests;
      assert.equal(second.url.searchParams.get("after"), after);
      second.url.searchParams.delete("after");
      assert.equal(second.url.href, first.url.href);
      assert.equal(second.signal, first.signal);
      assert.equal(result.clips.length, 2);
      assert.equal(result.clips[1].thumbnail, "");
      assert.equal(result.clips[1].scheduledAt, "2026-12-30T14:00:00.000Z");
    });

test("bounds an untargeted scan to two pages",
    async () => {
      const empty = {clips: [], unavailable: []};
      let calls = 0;
      const endless = async () =>
        graph([], {next: "opaque", cursors: {after: String(++calls)}});
      assert.deepEqual(await loadUpcomingReels({pageToken, fetchImpl: endless}),
          empty);
      assert.equal(calls, 2);
    });

test("stops once all requested Page post IDs have been verified", async () => {
  const reelId = accounts.facebook + "_" + reel.post_id;
  const extra = {...reel, post_id: "33"};
  const extraId = accounts.facebook + "_" + extra.post_id;
  const later = {...reel, post_id: "44"};
  const laterId = accounts.facebook + "_" + later.post_id;
  let calls = 0;
  const fetchImpl = async () => ++calls === 1 ?
    graph([reel, extra], {next: "opaque", cursors: {after: "next"}}) :
    graph([later]);

  const first = await loadUpcomingReels({
    pageToken, fetchImpl, requestedIds: [reelId],
  });
  assert.equal(calls, 1);
  assert.deepEqual(first.clips.map(({mediaId}) => mediaId), [reelId, extraId]);
  calls = 0;
  const second = await loadUpcomingReels({
    pageToken, fetchImpl, requestedIds: [reelId, laterId],
  });
  assert.equal(calls, 2);
  assert.deepEqual(second.clips.map(({mediaId}) => mediaId),
      [reelId, extraId, laterId]);
});

test("keeps verified clips if a later page times out or returns a Graph error",
    async () => {
      const cursor = {next: "opaque", cursors: {after: "next"}};
      const unverified = {...reel, post_id: "1234"};
      for (const failure of [
        async () => {
          throw new Error("Meta timed out");
        },
        async () => ({ok: true, json: async () =>
          ({error: pageToken, data: [unverified]})}),
      ]) {
        let calls = 0;
        const fetchImpl = () => ++calls === 1 ? graph([reel], cursor) :
          failure();
        const result = await loadUpcomingReels({pageToken, fetchImpl});
        assert.deepEqual(result.unavailable, ["facebook"]);
        assert.deepEqual(result.clips.map(({mediaId}) => mediaId),
            [accounts.facebook + "_" + reel.post_id]);
        assert.equal(calls, 2);
      }
    });

test("reports an empty result if no page is verified", async () => {
  const unavailable = {clips: [], unavailable: ["facebook"]};
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return {ok: false};
  };
  assert.deepEqual(await loadUpcomingReels({pageToken: " ", fetchImpl}),
      unavailable);
  assert.equal(calls, 0);
  assert.deepEqual(await loadUpcomingReels({pageToken, fetchImpl}),
      unavailable);
  assert.equal(calls, 1);
});
