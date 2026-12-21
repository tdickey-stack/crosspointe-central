import test from "node:test";
import assert from "node:assert/strict";
import {CREATIVE_YOUTUBE_CHANNEL_ID as channelId} from
  "../reporting/creative-youtube.js";
import {uploadFilter} from "./youtube-uploads.js";

const credentials = () => ({clientId: "client", clientSecret: "secret",
  refreshToken: "refresh"});
const videos = Array.from({length: 54}, (_, i) => ({
  videoId: String(i).padStart(11, "0"), title: "Sunday message",
}));

test("checks batches for live, planned, replay, private and foreign videos",
    async () => {
      let grants = 0;
      const batches = [];
      const filter = uploadFilter({credentials, fetchImpl: async (url, o) => {
        assert.equal(o.redirect, "error");
        if (o.method === "POST") {
          assert.equal(url, "https://oauth2.googleapis.com/token");
          grants++;
          return Response.json({access_token: "token", expires_in: 3600});
        }
        const params = new URL(url).searchParams;
        assert.ok(params.get("part").includes("liveStreamingDetails"));
        assert.equal(o.headers.Authorization, "Bearer token");
        const ids = params.get("id").split(",");
        batches.push(ids.length);
        const items = ids.map((id) => {
          const snippet = {channelId, liveBroadcastContent: "none"};
          const status = {privacyStatus: "public", uploadStatus: "processed"};
          const v = {id, snippet, status};
          if (+id === 0) v.liveStreamingDetails = {actualEndTime: "yesterday"};
          if (+id === 1) snippet.liveBroadcastContent = "upcoming";
          if (+id === 2) snippet.liveBroadcastContent = "live";
          if (+id === 3) snippet.channelId = "other";
          if (+id === 4) status.privacyStatus = "private";
          if (+id === 5) status.uploadStatus = "uploaded";
          if (+id === 6) v.liveStreamingDetails = {};
          return v;
        });
        return Response.json({items: items.reverse()});
      }});
      assert.deepEqual(await filter(videos), videos.slice(7));
      assert.deepEqual(batches, [50, 4]);
      assert.deepEqual(await filter([videos[0]]), []);
      assert.equal(grants, 1);
    });

test("provider failures never return unchecked choices", async () => {
  const filter = uploadFilter({credentials, fetchImpl: async () =>
    new Response("", {status: 503})});
  assert.deepEqual(await filter([]), []);
  await assert.rejects(filter(videos));
});
