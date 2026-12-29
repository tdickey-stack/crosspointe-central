import assert from "node:assert/strict";
import test from "node:test";
import {syncCreativeReporting} from "./creative-sync.js";

const now = new Date("2026-12-04T15:00:00Z");
const unexpected = () => {
  throw Error("Unexpected credential, source or storage access");
};

test("Page-linked Instagram saves only monthly inputs", async () => {
  const env = {REPORTING_INSTAGRAM_ACCOUNT_ID: "456",
    REPORTING_INSTAGRAM_LOGIN: "facebook",
    REPORTING_INSTAGRAM_TIME_ZONE: "America/Chicago"};
  const writes = [];
  const result = await syncCreativeReporting({env, now, getToken: unexpected,
    readSecret: async (name) => {
      assert.equal(name, "REPORTING_INSTAGRAM_ACCESS_TOKEN");
      return "test-user-token";
    },
    fetchImpl: async (url, init) => {
      assert.equal(url.origin + url.pathname, "https://graph.facebook.com/v27.0/456/insights");
      assert.equal(init.headers.Authorization, "Bearer test-user-token");
      assert.equal(init.redirect, "error");
      assert.equal(url.searchParams.has("access_token"), false);
      const name = url.searchParams.get("metric");
      assert.ok(["total_views", "follows_and_unfollows"].includes(name));
      const total = name === "total_views" ? {value: 20} :
        {breakdowns: [{dimension_keys: ["follow_type"],
          results: [{dimension_values: ["FOLLOWER"], value: 0}]}]};
      return {ok: true, json: async () => ({
        data: [{name, period: "day", total_value: total}],
      })};
    },
    store: {async saveCreativeSnapshot(...args) {
      writes.push(args);
      return {added: 2};
    }},
  });
  assert.equal(result.instagram.status, "synced");
  assert.deepEqual(writes, [["instagram", "456", {date: "2026-11-30",
    values: {"creative-ig-views": 40, "creative-ig-follows": 0}}]]);
});

test("Facebook saves views and reports a denied follow metric", async () => {
  const writes = [];
  const report = await syncCreativeReporting({
    now, env: {REPORTING_FACEBOOK_PAGE_ID: "123"},
    readSecret: async () => "sample-token",
    fetchImpl: async (url) => {
      const name = url.searchParams.get("metric");
      if (name === "page_daily_follows") {
        return Response.json({error: {code: 10}}, {status: 403});
      }
      const values = Array.from({length: 30}, (_, index) => ({value: 1,
        end_time: new Date(Date.UTC(2026, 10, index + 2, 8)).toISOString()}));
      return Response.json({data: [{name, period: "day", values}]});
    },
    store: {saveCreativeSnapshot(provider, id, snapshot) {
      writes.push(snapshot.values);
      return {added: 1};
    }},
  });
  assert.equal(report.facebook.status, "partial");
  assert.deepEqual(report.facebook.failedMetrics, ["creative-fb-follows"]);
  assert.deepEqual(writes, [{"creative-fb-views": 30}]);
});

test("an unconfigured scheduler never opens a source or requests credentials",
    async () => {
      const result = await syncCreativeReporting({env: {}, now,
        readSecret: unexpected, getToken: unexpected, fetchImpl: unexpected,
        store: {saveCreativeSnapshot: unexpected}});
      assert.deepEqual(result, {});
    });

test("one failed provider leaves the other source's save intact", async () => {
  const writes = [];
  const env = {REPORTING_YOUTUBE_CHANNEL_ID: "configured",
    REPORTING_CLEARSTREAM_ACCOUNT_ID: "43",
    REPORTING_CLEARSTREAM_TIME_ZONE: "America/Chicago"};
  let calls = 0;
  await assert.rejects(syncCreativeReporting({env, now, getToken: unexpected,
    readSecret: async (name) => {
      assert.equal(name, "REPORTING_CLEARSTREAM_API_KEY");
      return "test-key";
    },
    fetchImpl: async (url) => {
      calls++;
      assert.equal(url.hostname, "api.getclearstream.com");
      return {ok: true, json: async () => ({
        totals: {uses: {count: 0}},
        meta: {timezone: "America/Chicago",
          start: "2026-11-01T00:00:00-05:00",
          end: "2026-11-30T23:59:59-06:00"},
      })};
    },
    store: {
      async saveCreativeSnapshot(...args) {
        writes.push(args);
        return {added: 1};
      },
    },
  }), /failed for youtube\./);
  assert.equal(calls, 1);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], "clearstream");
  assert.equal(writes[0][2].date, "2026-11-30");
  assert.equal(writes[0][2].values["creative-sms-keyword-uses"], 0);
});
