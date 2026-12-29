import assert from "node:assert/strict";
import test from "node:test";
import {CREATIVE_YOUTUBE_CHANNEL_ID} from "../functions/reporting/creative-youtube.js";
import {syncCreativeReporting} from "../functions/reporting/creative-sync.js";
import {checkCreativeGoogle} from "../functions/scripts/check-creative-google.mjs";

const headings = [
  "Month", "Website users", "Web sessions", "Central users", "Delivered ƒ",
  "Unique opens ƒ", "Open rate ƒ", "SMS opt-ins", "Keyword uses", "Top keywords by uses",
  "FB follows", "FB interactions", "FB views", "FB engagement ƒ", "IG follows",
  "IG interactions", "IG views", "IG engagement ƒ", "YT views", "YT likes",
  "YT shares", "YT comments", "YT interactions ƒ", "YT engagement ƒ", "YT gained",
  "YT lost", "YT net", "Website views", "Central views", "TikTok views", "TikTok likes",
  "TikTok comments", "TikTok shares", "TikTok engagement ƒ", "TikTok new followers",
  "TikTok net followers",
];
const website = "527672086";
const central = "545111768";
const env = {REPORTING_CREATIVE_SHEET_ID: "test-sheet",
  REPORTING_GA4_WEBSITE_PROPERTY_ID: website, REPORTING_GA4_CENTRAL_PROPERTY_ID: central};

function run({rowChange = {}, denyWebsite = false, runtime, clearCount = 1,
  youtubeDays = 30, youtubeHttp = 200, cliEnv = {}, metaHttp = 200, igFollows = 0, fbDays = 30} = {}) {
  const row = Array(29).fill("");
  Object.assign(row, {0: "2026-11-01", 1: 0, 2: 2, 3: 3, 27: 4, 28: 5}, rowChange);
  const options = {now: new Date("2027-02-15"), env,
    fetchImpl: async (url, init) => {
      if (["graph.facebook.com", "graph.instagram.com"].includes(new URL(url).hostname)) {
        assert.equal(init.headers.Authorization, "Bearer test-meta-token");
        const metric = new URL(url).searchParams.get("metric");
        if (!metric.startsWith("page_") && runtime.env.REPORTING_INSTAGRAM_LOGIN === "facebook") {
          assert.equal(url.hostname, "graph.facebook.com");
          assert.equal(url.pathname, "/v27.0/456/insights");
        }
        if (metaHttp !== 200 && (metric === "page_media_view" ||
          (metric === "page_daily_follows" && metaHttp !== 401))) {
          return Response.json({error: {message: "private-meta-error"}}, {status: metaHttp});
        }
        if (metric === "page_media_view" || metric === "page_daily_follows") {
          return Response.json({data: [{name: metric, period: "day", values:
            Array.from({length: fbDays}, (_, i) => ({value: 0,
              end_time: new Date(Date.UTC(2026, 10, i + 2, 8)).toISOString()}))}]});
        }
        if (metric === "total_interactions" || metric === "total_views") {
          return Response.json({data: [{name: metric, period: "day", total_value: {value: 0}}]});
        }
        return Response.json({data: [{name: metric, period: "day", total_value: {breakdowns: [
          {dimension_keys: ["follow_type"], results: igFollows === null ? null :
            [{dimension_values: ["FOLLOWER"], value: igFollows}]},
        ]}}]});
      }
      if (new URL(url).hostname === "oauth2.googleapis.com") {
        assert.equal(init.body.get("grant_type"), "refresh_token");
        assert.equal(init.body.get("refresh_token"), "test-refresh");
        assert.equal(init.body.get("client_secret"), "test-client-secret");
        return Response.json({access_token: "test-youtube-access"});
      }
      if (new URL(url).hostname === "youtubeanalytics.googleapis.com") {
        assert.equal(url.searchParams.get("startDate"), "2026-11-01");
        assert.equal(url.searchParams.get("endDate"), "2026-11-30");
        assert.equal(url.searchParams.get("ids"), "channel==" + CREATIVE_YOUTUBE_CHANNEL_ID);
        assert.equal(url.searchParams.get("dimensions"), "day");
        assert.equal(init.headers.Authorization, "Bearer test-youtube-access");
        if (youtubeHttp !== 200) return new Response("private-response", {status: youtubeHttp});
        const columns = ["day", "views", "likes", "shares", "comments", "subscribersGained", "subscribersLost"];
        return Response.json({columnHeaders: columns.map((name) => ({name})),
          rows: Array.from({length: youtubeDays}, (_, i) =>
            ["2026-11-" + String(i + 1).padStart(2, "0"), 5, 4, 3, 0, 1, 2])});
      }
      if (new URL(url).hostname === "api.getclearstream.com") {
        assert.equal(url.searchParams.get("filter[start]"), "2026-11-01");
        assert.equal(url.searchParams.get("filter[end]"), "2026-11-30");
        assert.equal(init.headers["X-Api-Key"], "test-only-key");
        assert.equal(init.headers["X-Account-Id"], "43");
        return Response.json({totals: {uses: {count: clearCount}}, meta: {
          timezone: "America/Chicago", start: "2026-11-01T00:00:00-05:00",
          end: "2026-11-30T23:59:59-06:00"}});
      }
      assert.equal(init.headers.Authorization, "Bearer test-only");
      if (new URL(url).hostname === "sheets.googleapis.com") {
        assert.equal(init.method, "GET");
        return Response.json({range: "'Monthly history'!A4:AJ500", majorDimension: "ROWS",
          values: [headings, ["2026-10-01", 999], row, ["2026-12-01", 777]]});
      }
      assert.equal(new URL(url).hostname, "analyticsdata.googleapis.com");
      assert.equal(init.method, "POST");
      const {metrics, dateRanges} = JSON.parse(init.body);
      assert.deepEqual(dateRanges, [{startDate: "2026-11-01", endDate: "2026-11-30"}]);
      const isWebsite = url.endsWith(website + ":runReport");
      if (isWebsite && denyWebsite) return new Response("private response", {status: 403});
      const counts = isWebsite ? [0, 2, 4] : [3, 5];
      return Response.json({metadata: {timeZone: "America/Chicago"},
        rowCount: 1, metricHeaders: metrics.map(({name}) => ({name, type: "TYPE_INTEGER"})),
        rows: [{metricValues: counts.map((n) => ({value: String(n)}))}]});
    }};
  if (runtime) return syncCreativeReporting({...options, ...runtime,
    env: {...env, REPORTING_CREATIVE_VERIFY_MONTH: "2026-11", ...runtime.env}});
  return checkCreativeGoogle({...options, env: {...env, ...cliEnv}, month: "2026-11", getToken: () => "test-only"});
}

test("compares the five actual collector outputs for a completed month, including zero", async () => {
  const report = await run();
  assert.equal(report.status, "matched");
  assert.equal(report.sheet.observationsForMonth, 5);
  assert.equal(report.comparison.length, 5);
  assert.deepEqual(report.comparison[0], {metric: "creative-web-users",
    tracker: 0, ga4: 0, status: "match"});
});

test("flags missing and differing tracker values independently", async () => {
  const report = await run({rowChange: {1: "", 3: 4}});
  assert.equal(report.status, "needs review");
  assert.deepEqual(report.comparison.map(({status}) => status),
      ["missing tracker value", "match", "different", "match", "match"]);
});

test("reports both property responses and retains independent sheet results", async () => {
  const report = await run({denyWebsite: true});
  assert.equal(report.status, "needs review");
  assert.equal(report.sheet.observationsForMonth, 5);
  assert.deepEqual(report.ga4.properties, {[website]: 403, [central]: 200});
  assert.deepEqual(report.comparison[1], {metric: "creative-web-sessions",
    tracker: 2, ga4: null, status: "source unavailable"});
  assert.doesNotMatch(JSON.stringify(report), /private response|test-only/);
});

test("scheduled verification uses each read scope and only the configured Clearstream secret", async () => {
  const calls = [];
  let writes = 0;
  const runtime = {
    store: {saveCreativeSnapshot() { writes++; }},
    env: {REPORTING_CLEARSTREAM_ACCOUNT_ID: "43",
      REPORTING_CLEARSTREAM_TIME_ZONE: "America/Chicago"},
    getToken: (scope) => () => { calls.push(scope); return "test-only"; },
    readSecret: (name) => { calls.push(name); return "test-only-key"; },
  };
  const matched = await run({runtime, rowChange: {8: 0}, clearCount: 0});
  assert.equal(matched.mode, "verification");
  assert.equal(matched.readStatus, "complete");
  assert.equal(matched.status, "matched");
  assert.deepEqual(matched.clearstream, {metric: "creative-sms-keyword-uses",
    tracker: 0, clearstream: 0, status: "match"});
  assert.deepEqual(calls.sort(), ["REPORTING_CLEARSTREAM_API_KEY", "analytics.readonly",
    "spreadsheets.readonly"]);
  const different = await run({runtime, rowChange: {8: 2}});
  assert.equal(different.readStatus, "complete");
  assert.equal(different.status, "needs review");
  assert.equal(different.clearstream.status, "different");
  assert.equal(writes, 0);
});

test("source and credential failures keep verification read-only and redact provider details", async () => {
  let writes = 0;
  const runtime = {
    store: {saveCreativeSnapshot() { writes++; }},
    env: {REPORTING_CLEARSTREAM_ACCOUNT_ID: "43", REPORTING_CLEARSTREAM_TIME_ZONE: "America/Chicago"},
    getToken: (scope) => () => {
      if (scope === "analytics.readonly") throw Error("private-oauth-message");
      return "test-only";
    },
    readSecret: () => { throw Error("private-secret-message"); },
  };
  const failed = await run({runtime, rowChange: {8: 2}});
  assert.equal(failed.readStatus, "failed");
  assert.equal(failed.clearstream.status, "source unavailable");
  assert.equal(failed.clearstream.tracker, 2);
  assert.equal(failed.clearstream.clearstream, null);
  assert.deepEqual(failed.clearstream.diagnostic, {category: "secret_read"});
  assert.equal(failed.comparison[0].tracker, 0);
  assert.equal(failed.ga4.error, "Could not read or validate GA4.");
  assert.doesNotMatch(JSON.stringify(failed), /private-|test-only/);

  const disabled = await run({runtime: {...runtime, env: {}}});
  assert.deepEqual(disabled.clearstream, {status: "disabled"});
  await assert.rejects(run({runtime: {...runtime, env: {REPORTING_CREATIVE_VERIFY_MONTH: " "}}}),
      /completed reporting month/);
  assert.equal(writes, 0);
});

test("YouTube verification compares all seven same-month daily totals and keeps missing cells distinct", async () => {
  const runtime = {
    env: {REPORTING_YOUTUBE_CHANNEL_ID: CREATIVE_YOUTUBE_CHANNEL_ID, REPORTING_YOUTUBE_CLIENT_ID: "test-client"},
    getToken: () => () => "test-only",
    readSecret: (name) => ({
      REPORTING_YOUTUBE_CLIENT_SECRET: "test-client-secret", REPORTING_YOUTUBE_REFRESH_TOKEN: "test-refresh",
    })[name],
  };
  const rowChange = {18: 150, 19: 120, 20: 90, 21: 0, 24: 30, 25: 60, 26: -30};
  const matched = await run({runtime, rowChange});
  assert.equal(matched.status, "matched");
  assert.equal(matched.youtube.status, "matched");
  assert.deepEqual(matched.youtube.comparison.map(({metric, youtube}) => [metric, youtube]), [
    ["creative-yt-views", 150], ["creative-yt-likes", 120], ["creative-yt-shares", 90],
    ["creative-yt-comments", 0], ["creative-yt-gained", 30], ["creative-yt-lost", 60], ["creative-yt-net", -30],
  ]);
  const changed = await run({runtime, rowChange: {...rowChange, 18: "", 21: 4}});
  assert.equal(changed.status, "needs review");
  assert.equal(changed.readStatus, "complete");
  assert.deepEqual(changed.youtube.comparison.map(({status}) => status),
      ["missing tracker value", "match", "match", "different", "match", "match", "match"]);

  const partial = await run({runtime, rowChange, youtubeDays: 29});
  assert.equal(partial.readStatus, "pending");
  assert.equal(partial.youtube.status, "pending");
  assert.ok(partial.youtube.comparison.every((row) => row.youtube === null && row.status === "provider pending"));
  const denied = await run({runtime, rowChange, youtubeHttp: 403});
  assert.equal(denied.readStatus, "failed");
  assert.equal(denied.youtube.error, "YouTube returned HTTP 403.");
  assert.ok(denied.youtube.comparison.every((row) => row.youtube === null && row.status === "source unavailable"));
  assert.ok(denied.comparison.every((row) => row.status === "match"));
  assert.doesNotMatch(JSON.stringify(denied), /private-response|test-client|test-refresh|test-youtube/);
  const standalone = await run({cliEnv: runtime.env});
  assert.equal(standalone.status, "matched");
  assert.equal(standalone.youtube, undefined);
});

test("Meta verification compares independently, keeps zero and pending distinct, and never writes", async () => {
  let writes = 0;
  const runtime = {now: new Date("2026-12-15T12:00:00Z"),
    env: {REPORTING_FACEBOOK_PAGE_ID: "123", REPORTING_INSTAGRAM_ACCOUNT_ID: "456",
      REPORTING_INSTAGRAM_TIME_ZONE: "America/Los_Angeles", REPORTING_INSTAGRAM_LOGIN: "facebook"},
    store: {saveCreativeSnapshot() { writes++; }},
    getToken: () => () => "test-only", readSecret: () => "test-meta-token"};
  const rowChange = {10: 0, 12: 0, 14: 0, 15: 0, 16: 0};
  const matched = await run({runtime, rowChange});
  assert.equal(matched.status, "matched");
  assert.deepEqual(matched.facebook.comparison[0], {metric: "creative-fb-views",
    tracker: 0, facebook: 0, status: "match"});
  assert.deepEqual(matched.facebook.comparison[1], {metric: "creative-fb-follows",
    tracker: 0, facebook: 0, status: "match"});
  assert.deepEqual(matched.instagram.comparison.map((row) => row.status), ["match", "match", "match"]);
  const pending = await run({runtime, rowChange, igFollows: null, fbDays: 29});
  assert.equal(pending.readStatus, "pending");
  assert.equal(pending.facebook.comparison[0].status, "provider pending");
  assert.deepEqual(pending.instagram.comparison.map((row) => row.status), ["match", "provider pending", "match"]);
  const failed = await run({runtime, rowChange, metaHttp: 403});
  assert.equal(failed.readStatus, "failed");
  assert.equal(failed.facebook.error, "Facebook returned HTTP 403.");
  assert.equal(failed.instagram.status, "matched");
  assert.doesNotMatch(JSON.stringify(failed), /private-meta-error|test-meta-token/);
  const partial = await run({runtime, rowChange, metaHttp: 401});
  assert.equal(partial.readStatus, "failed");
  assert.deepEqual(partial.facebook.comparison.map(row => row.status), ["source unavailable", "match"]);
  assert.equal(partial.instagram.status, "matched");
  const missing = await run({runtime, rowChange: {...rowChange, 14: "", 15: 1}});
  assert.deepEqual(missing.instagram.comparison.map((row) => row.status), ["different", "missing tracker value", "match"]);
  assert.equal(writes, 0);
});
