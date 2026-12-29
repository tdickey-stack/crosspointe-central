import test from "node:test";
import assert from "node:assert/strict";
import {collectCreativeTikTok as collect} from "./creative-tiktok.js";

const date = "2026-11-30";
const settings = {date, now: new Date("2026-12-04T12:00:00Z"),
  accountId: "_account-3456789012345678", accessToken: "test-token"};

function days(end = date) {
  return Array.from({length: Number(end.slice(-2))}, (_, index) => ({
    date: end.slice(0, 8) + String(index + 1).padStart(2, "0"),
    video_views: index, likes: 4, comments: 0, shares: 2,
    daily_new_followers: 1, daily_total_followers: index % 2 ? -2 : 1,
  }));
}

function success(metrics) {
  return {ok: true, json: async () => ({code: 0, data: {metrics}})};
}

function read(rows, options = {}) {
  return collect({...settings, fetchImpl: async () => success(rows),
    ...options});
}

test("TikTok sums complete daily metrics and signed growth", async () => {
  const requests = [];
  const result = await collect({...settings, fetchImpl: async (url, init) => {
    requests.push({url, init});
    return success(days().reverse());
  }});
  assert.deepEqual(result, {date, values: {
    "creative-tiktok-views": 435, "creative-tiktok-likes": 120,
    "creative-tiktok-comments": 0, "creative-tiktok-shares": 60,
    "creative-tiktok-new": 30, "creative-tiktok-net": -15,
  }});
  const fields = [];
  for (const {url, init} of requests) {
    assert.equal(url.origin + url.pathname,
        "https://business-api.tiktok.com/open_api/v1.3/business/get/");
    assert.equal(init.method ?? "GET", "GET");
    assert.equal(init.headers["Access-Token"], settings.accessToken);
    assert.equal(init.redirect, "error");
    assert.ok(init.signal instanceof AbortSignal);
    const {fields: names, ...params} = Object.fromEntries(url.searchParams);
    assert.deepEqual(params, {business_id: settings.accountId,
      start_date: "2026-11-01", end_date: date});
    fields.push(...JSON.parse(names));
  }
  assert.deepEqual(fields.sort(), ["comments", "daily_new_followers",
    "daily_total_followers", "likes", "shares", "video_views"]);
});

test("TikTok omits only incomplete totals and never invents zero", async () => {
  const rows = days();
  delete rows[3].likes;
  rows[19].shares = null;
  for (const row of rows) delete row.daily_total_followers;
  assert.deepEqual(await read(rows), {date, values: {
    "creative-tiktok-views": 435, "creative-tiktok-comments": 0,
    "creative-tiktok-new": 30,
  }});
  assert.deepEqual(await read(rows.slice(1)), {date, values: {}});
  assert.deepEqual(await read([]), {date, values: {}});
});

test("TikTok rejects duplicate, malformed and out-of-month dates", async () => {
  for (const day of ["2026-11-02", "2026-11-1", "2026-11-00", "2026-11-31",
    "2026-12-01", "2026-10-31", null, 20261101]) {
    const rows = days();
    rows[0].date = day;
    await assert.rejects(read(rows), /invalid daily report/);
  }
});

test("TikTok waits 48 hours and requires 60-day UTC coverage", async () => {
  const fetchImpl = () => assert.fail("Unexpected request");
  for (const time of ["2026-11-30T18:00:00Z", "2026-12-02T23:59:59Z",
    "2027-01-01T00:00:00Z"]) {
    assert.deepEqual(await collect({...settings, now: new Date(time),
      fetchImpl}), {date, values: {}});
  }
  for (const time of ["2026-12-03T00:00:00Z", "2026-12-31T23:59:59Z"]) {
    const result = await read(days(), {now: new Date(time)});
    assert.equal(result.values["creative-tiktok-new"], 30);
  }
  for (const [end, next] of [["2028-02-29", "2028-03-03"],
    ["2026-12-31", "2027-01-03"]]) {
    const result = await read(days(end), {date: end, now: new Date(next)});
    assert.equal(result.values["creative-tiktok-new"], +end.slice(-2));
  }
});

test("TikTok supports basic access and denied follower fields", async () => {
  const expected = {date, values: {
    "creative-tiktok-views": 435, "creative-tiktok-likes": 120,
    "creative-tiktok-comments": 0, "creative-tiktok-shares": 60,
  }};
  const calls = [];
  const fetchImpl = async (url) => {
    const fields = JSON.parse(url.searchParams.get("fields"));
    calls.push(fields);
    if (fields.includes("daily_new_followers")) {
      return {ok: true, json: async () => ({code: 40001,
        message: "sensitive", data: {metrics: days()}})};
    }
    return success(days());
  };
  assert.deepEqual(await collect({...settings, includeFollowers: false,
    fetchImpl}), expected);
  assert.deepEqual(calls, [["video_views", "likes", "comments", "shares"]]);
  assert.deepEqual(await collect({...settings, fetchImpl}), {...expected,
    failedMetrics: ["creative-tiktok-new", "creative-tiktok-net"]});
  assert.equal(calls.length, 3);
});

test("TikTok rejects malformed reports and unsafe totals", async () => {
  for (const rows of [undefined, null, {}, [null]]) {
    await assert.rejects(read(rows), /invalid daily report/);
  }
  for (const [field, count] of [["likes", "1"], ["comments", false],
    ["shares", -1], ["daily_new_followers", -1], ["video_views", 1.1],
    ["daily_total_followers", Number.MIN_SAFE_INTEGER - 1],
    ["likes", Number.MAX_SAFE_INTEGER]]) {
    const rows = days();
    rows[0][field] = count;
    await assert.rejects(read(rows), /invalid daily report/);
  }
});

test("TikTok validates configuration before sending credentials", async () => {
  const fetchImpl = () => assert.fail("Unexpected request");
  for (const accountId of ["", 123, "../example", "abc def"]) {
    await assert.rejects(collect({...settings, accountId, fetchImpl}),
        /open ID/);
  }
  await assert.rejects(collect({...settings, accessToken: " ", fetchImpl}),
      /access token/);
  await assert.rejects(collect({...settings, now: new Date(NaN), fetchImpl}),
      /reporting time/);
  for (const date of ["2026-11", "2026-11-29", "2026-02-29", "2026-13-31"]) {
    await assert.rejects(collect({...settings, date, fetchImpl}),
        /month-end|last calendar day/);
  }
});

test("TikTok redacts transport and API error messages", async () => {
  const fail = async () => {
    throw new Error("sensitive");
  };
  for (const [fetchImpl, message] of [
    [fail, "request failed."],
    [async () => ({ok: false, status: 403, json: fail}),
      "request failed (HTTP 403)."],
    [async () => ({ok: true, json: fail}), "returned an unreadable response."],
    [async () => ({ok: true, json: async () => ({code: 40001,
      message: "sensitive", data: {metrics: days()}})}), "request failed."],
  ]) {
    await assert.rejects(collect({...settings, fetchImpl}),
        {message: "TikTok Insights " + message});
  }
});
