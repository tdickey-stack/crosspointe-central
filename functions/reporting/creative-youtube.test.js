/* eslint-disable require-jsdoc */

import assert from "node:assert/strict";
import test from "node:test";
import {
  CREATIVE_YOUTUBE_CHANNEL_ID,
  syncCreativeYouTubeReporting,
} from "./creative-youtube.js";

// Deliberately permute columns, including the dimension.
const columns = ["likes", "day", "comments", "shares", "views",
  "subscribersLost", "subscribersGained"];
const february = Array.from({length: 29}, (_, i) =>
  [1, "2024-02-" + String(i + 1).padStart(2, "0"), 0, 2, 4, 3, 1]);
const config = {
  channelId: CREATIVE_YOUTUBE_CHANNEL_ID, clientId: "test-client",
  clientSecret: "test-secret", refreshToken: "test-refresh",
  now: new Date("2024-03-01T08:00:00Z"),
};

function report(rows) {
  return {columnHeaders: columns.map((name) => ({name})), rows};
}

function harness(reportBody) {
  const requests = [];
  const writes = [];
  const options = {...config, fetchImpl: async (url, init) => {
    requests.push({url: new URL(url), init});
    return Response.json(init.method === "POST" ?
      {access_token: "test-access-token"} : reportBody);
  }, saveSnapshot: async (snapshot) => {
    writes.push(snapshot);
    return ["saved"];
  }};
  return {options, requests, writes};
}

test("opt-in and church-channel validation precede all external calls",
    async () => {
      const {options, requests} = harness({});
      assert.deepEqual(await syncCreativeYouTubeReporting({...options,
        channelId: " "}), {status: "disabled"});
      for (const override of [{channelId: "MINE"}, {refreshToken: " "},
        {clientId: null}, {clientSecret: ""}, {month: "2024-03"},
        {month: "2023-00"}, {month: "2024-2"}, {month: "2025-01"}]) {
        await assert.rejects(syncCreativeYouTubeReporting({...options,
          ...override}), /CrossPointe|OAuth credentials|closed YouTube/);
      }
      assert.equal(requests.length, 0);
    });

test("one owner-channel report yields six totals and signed net at month end",
    async () => {
      const {options, requests, writes} = harness(report(february));
      assert.deepEqual(await syncCreativeYouTubeReporting(options), {
        status: "synced", date: "2024-02-29", observations: ["saved"],
      });
      assert.equal(requests.length, 2);
      const [oauth, analytics] = requests;
      assert.equal(oauth.url.href, "https://oauth2.googleapis.com/token");
      assert.equal(oauth.init.method, "POST");
      assert.deepEqual(Object.fromEntries(oauth.init.body), {
        client_id: "test-client", client_secret: "test-secret",
        grant_type: "refresh_token", refresh_token: "test-refresh",
      });
      assert.ok(requests.every(({init}) => init.redirect === "error"));
      assert.equal(analytics.url.origin, "https://youtubeanalytics.googleapis.com");
      assert.equal(analytics.url.pathname, "/v2/reports");
      assert.equal(analytics.init.headers.Authorization,
          "Bearer test-access-token");
      assert.deepEqual(Object.fromEntries(analytics.url.searchParams), {
        ids: "channel==" + CREATIVE_YOUTUBE_CHANNEL_ID,
        dimensions: "day", sort: "day", startDate: "2024-02-01",
        endDate: "2024-02-29", maxResults: "29",
        metrics: ["views", "likes", "shares", "comments", "subscribersGained",
          "subscribersLost"].join(","),
      });
      assert.deepEqual(writes, [{channelId: CREATIVE_YOUTUBE_CHANNEL_ID,
        date: "2024-02-29", values: {
          "creative-yt-views": 116, "creative-yt-likes": 29,
          "creative-yt-comments": 0, "creative-yt-shares": 58,
          "creative-yt-gained": 29, "creative-yt-lost": 87,
          "creative-yt-net": -58,
        }}]);
    });

test("Pacific month boundaries handle leap years, DST and year rollover",
    async () => {
      for (const [instant, expected] of [
        ["2024-03-01T07:59:59Z", "2024-01-31"],
        ["2024-08-01T06:59:59Z", "2024-06-30"],
        ["2024-08-01T07:00:00Z", "2024-07-31"],
        ["2025-01-01T08:00:00Z", "2024-12-31"],
      ]) {
        const {options, requests} = harness(report([]));
        const result = await syncCreativeYouTubeReporting({...options,
          now: new Date(instant)});
        assert.deepEqual(result, {status: "pending", date: expected});
        assert.equal(requests[1].url.searchParams.get("endDate"), expected);
      }
      const {options, requests} = harness(report([]));
      await syncCreativeYouTubeReporting({...options, month: "2023-02"});
      assert.equal(requests[1].url.searchParams.get("endDate"), "2023-02-28");
    });

test("processing lag, empty reports and missing days leave the month pending",
    async () => {
      for (const rows of [undefined, [], february.slice(0, 28),
        february.filter((row) => row[1] !== "2024-02-07")]) {
        const {options, writes} = harness(report(rows));
        assert.deepEqual(await syncCreativeYouTubeReporting(options), {
          status: "pending", date: "2024-02-29",
        });
        assert.equal(writes.length, 0);
      }
    });

test("retains daily like removals in the closed month's total", async () => {
  const rows = february.map((row) => [...row]);
  rows[0][0] = -2;
  const {options, writes} = harness(report(rows));
  await syncCreativeYouTubeReporting(options);
  assert.equal(writes[0].values["creative-yt-likes"], 26);

  rows[0][0] = -29;
  const negative = harness(report(rows));
  await assert.rejects(syncCreativeYouTubeReporting(negative.options),
      /invalid daily report/);
  assert.equal(negative.writes.length, 0);
});

test("a complete month of explicit zeroes is a valid measurement", async () => {
  const zeros = february.map((row) =>
    row.map((value) => typeof value === "string" ? value : 0));
  const {options, writes} = harness(report(zeros));
  await syncCreativeYouTubeReporting(options);
  assert.deepEqual(Object.values(writes[0].values), [0, 0, 0, 0, 0, 0, 0]);
});

test("invalid source data never reaches the snapshot writer", async () => {
  const withColumn = (index, value) => {
    const row = [...february[0]];
    row[index] = value;
    return report([row, ...february.slice(1)]);
  };
  for (const body of [
    {}, {columnHeaders: columns.map(() => ({name: "views"}))},
    report(null), report([february[0], ...february]), report([[]]),
    withColumn(1, "2024-03-01"), withColumn(1, "2024-02-1"),
    withColumn(2, null), withColumn(3, "5"), withColumn(4, -1),
    withColumn(0, Number.MAX_SAFE_INTEGER), withColumn(5, 1.5),
  ]) {
    const {options, writes} = harness(body);
    await assert.rejects(syncCreativeYouTubeReporting(options),
        /invalid daily report/);
    assert.equal(writes.length, 0);
  }
});

test("failed provider requests hide bodies and preserve retriable input",
    async () => {
      const {options, writes} = harness(report(february));
      for (const [step, respond, message] of [
        ["POST", () => new Response("private-body", {status: 403}),
          "YouTube OAuth request failed (HTTP 403)."],
        ["GET", () => new Response("private-body", {status: 503}),
          "YouTube Analytics request failed (HTTP 503)."],
        ["GET", () => new Response("private-body"),
          "YouTube Analytics returned invalid JSON."],
        ["POST", () => Response.json({error: "private-body"}),
          "YouTube OAuth returned no access token."],
        ["GET", () => {
          throw new Error("private-body");
        }, "YouTube Analytics request failed."],
      ]) {
        await assert.rejects(syncCreativeYouTubeReporting({...options,
          fetchImpl: (url, init) => (init.method || "GET") === step ?
            respond() : options.fetchImpl(url, init)}), {message});
        assert.equal(writes.length, 0);
      }
      await syncCreativeYouTubeReporting(options);
      assert.equal(writes.length, 1);
    });
