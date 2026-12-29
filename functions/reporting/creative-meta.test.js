/* eslint-disable require-jsdoc */
import test from "node:test";
import assert from "node:assert/strict";
import {collectCreativeFacebook as facebook,
  collectCreativeInstagram as instagram} from "./creative-meta.js";

const date = "2026-11-30";
const now = new Date("2026-12-04T12:00:00Z");
const fb = {date, now, pageId: "123", accessToken: "page-token"};
const ig = {date, now, accountId: "456", accessToken: "ig-token",
  timeZone: "America/Los_Angeles"};

function report(name, fields) {
  const data = [{period: "day", name, ...fields}];
  return {ok: true, json: async () => ({data})};
}

function facebookDays() {
  // November 1 is a 25-hour day. Each end time falls at the next midnight.
  return Array.from({length: 30}, (_, index) => ({
    value: index,
    end_time: new Date(Date.UTC(2026, 10, index + 2, 8)).toISOString(),
  }));
}

test("Facebook sums complete daily views and follows", async () => {
  const rows = facebookDays();
  const result = await facebook({...fb, fetchImpl: async (url, init) => {
    assert.equal(url.origin + url.pathname, "https://graph.facebook.com/v27.0/123/insights");
    assert.equal(init.headers.Authorization, "Bearer page-token");
    assert.equal(init.redirect, "error");
    assert.equal(url.searchParams.has("access_token"), false);
    const metric = url.searchParams.get("metric");
    assert.ok(["page_media_view", "page_daily_follows"].includes(metric));
    assert.equal(url.searchParams.get("period"), "day");
    assert.equal(+url.searchParams.get("since"),
        Date.parse("2026-11-01T07:00:00Z") / 1000);
    assert.equal(+url.searchParams.get("until"),
        Date.parse("2026-12-02T08:00:00Z") / 1000);
    // Adjacent days may also be returned.
    return report(metric, {values: [
      {value: 1000, end_time: "2026-11-01T07:00:00+0000"},
      ...[...rows].reverse(),
      {value: 1000, end_time: "2026-12-02T08:00:00+0000"},
    ]});
  }});
  assert.deepEqual(result, {date, values: {"creative-fb-views": 435,
    "creative-fb-follows": 435}});
});

test("Facebook rejects incomplete or invalid daily data", async () => {
  async function from(rows) {
    return facebook({...fb,
      fetchImpl: async (url) =>
        report(url.searchParams.get("metric"), {values: rows})});
  }
  const rows = facebookDays();
  assert.deepEqual(await from(rows.slice(1)), {date, values: {}});
  assert.deepEqual(await from(rows.map((entry) => ({...entry, value: 0}))),
      {date, values: {"creative-fb-views": 0, "creative-fb-follows": 0}});
  await assert.rejects(from([...rows, rows[0]]), /invalid metric/);
  await assert.rejects(from([{...rows[0], value: null}]), /invalid metric/);
  const wrongTime = {...rows[0], end_time: "2026-11-02T07:00:00Z"};
  await assert.rejects(from([wrongTime]), /invalid metric/);
});

test("Facebook retains independently complete metrics", async () => {
  for (const incomplete of ["page_media_view", "page_daily_follows"]) {
    const result = await facebook({...fb, fetchImpl: async (url) => {
      const metric = url.searchParams.get("metric");
      const values = metric === incomplete ? facebookDays().slice(1) :
        facebookDays().map((row) => ({...row, value: 0}));
      return report(metric, {values});
    }});
    assert.deepEqual(result.values, incomplete === "page_media_view" ?
      {"creative-fb-follows": 0} : {"creative-fb-views": 0});
  }
});

test("Facebook errors omit provider response content", async () => {
  await assert.rejects(facebook({...fb, fetchImpl: async () => ({
    ok: false, status: 403, json: async () => ({error: {message: "sensitive"}}),
  })}), {message: "Meta Insights request failed (HTTP 403)."});
});

test("A denied Page follow metric preserves valid views", async () => {
  const result = await facebook({...fb, fetchImpl: async (url) =>
    url.searchParams.get("metric") === "page_media_view" ?
      report("page_media_view", {values: facebookDays()}) :
      {ok: false, status: 403, json: async () => ({error: {code: 10}})}});
  assert.deepEqual(result, {date, values: {"creative-fb-views": 435},
    failedMetrics: ["creative-fb-follows"]});
});

function followerReport(followed) {
  const results = [{dimension_values: ["NON_FOLLOWER"], value: 25}];
  if (followed !== undefined) {
    results.push({dimension_values: ["FOLLOWER"], value: followed});
  }
  return report("follows_and_unfollows", {total_value: {
    value: 999, breakdowns: [{dimension_keys: ["follow_type"], results}],
  }});
}

test("Instagram uses local dates and whole-month follows", async () => {
  const ranges = [];
  const result = await instagram({...ig, fetchImpl: async (url, init) => {
    assert.equal(url.origin + url.pathname, "https://graph.instagram.com/v27.0/456/insights");
    assert.equal(init.headers.Authorization, "Bearer ig-token");
    const {metric, period, since, until, metric_type: metricType, breakdown} =
      Object.fromEntries(url.searchParams);
    assert.equal(metricType, "total_value");
    assert.equal(period, "day");
    const range = [+since, +until].map((time) =>
      new Date(time * 1000).toISOString());
    if (metric === "follows_and_unfollows") {
      assert.equal(breakdown, "follow_type");
      assert.deepEqual(range, [
        "2026-11-01T07:00:00.000Z", "2026-12-01T07:59:59.000Z",
      ]);
      return followerReport(12);
    }
    assert.equal(metric, "total_interactions");
    assert.equal(breakdown, undefined);
    ranges.push(range);
    return report(metric, {total_value: {value: 30}});
  }});
  assert.deepEqual(ranges.sort(), [
    ["2026-11-01T07:00:00.000Z", "2026-11-16T07:59:59.000Z"],
    ["2026-11-16T08:00:00.000Z", "2026-12-01T07:59:59.000Z"],
  ]);
  assert.deepEqual(result, {date, values: {
    "creative-ig-interactions": 60, "creative-ig-follows": 12,
  }});
});

test("Instagram distinguishes zero from missing data", async () => {
  const empty = {ok: true, json: async () => ({data: []})};
  const result = await instagram({...ig, fetchImpl: async (url) => {
    if (url.searchParams.get("metric") === "follows_and_unfollows") {
      return followerReport();
    }
    const start = Date.parse("2026-11-01T07:00:00Z") / 1000;
    return +url.searchParams.get("since") === start ?
      report("total_interactions", {total_value: {value: 10}}) : empty;
  }});
  assert.deepEqual(result, {date, values: {}});
  const feb = await instagram({...ig, date: "2028-02-29",
    now: new Date("2028-03-04T10:00:00Z"), fetchImpl: async (url) => {
      assert.equal(+url.searchParams.get("until"),
          Date.parse("2028-03-01T07:59:59Z") / 1000);
      return url.searchParams.get("metric") === "follows_and_unfollows" ?
        followerReport(0) :
        report("total_interactions", {total_value: {value: 0}});
    }});
  assert.deepEqual(feb.values, {
    "creative-ig-interactions": 0, "creative-ig-follows": 0,
  });
});

test("Instagram retains interactions for an empty follower breakdown",
    async () => {
      const result = await instagram({...ig, fetchImpl: async (url) => {
        const metric = url.searchParams.get("metric");
        if (metric === "total_interactions") {
          return report(metric, {total_value: {value: 2}});
        }
        return report(metric, {total_value: {
          breakdowns: [{dimension_keys: ["follow_type"]}],
        }});
      }});
      assert.deepEqual(result.values, {"creative-ig-interactions": 4});
    });

test("Instagram can collect interactions alone", async () => {
  for (const error of [{code: 3006}, {
    code: 100,
    message: "There cannot be more than 30 days between since and until",
  }]) {
    const result = await instagram({...ig, fetchImpl: async (url) =>
      url.searchParams.get("metric") === "follows_and_unfollows" ?
        {ok: false, status: 400, json: async () => ({error})} :
        report("total_interactions", {total_value: {value: 7}})});
    assert.deepEqual(result, {date, values: {"creative-ig-interactions": 14}});
  }
});

test("Instagram keeps views on a 31-day follow error", async () => {
  const ranges = [];
  const result = await instagram({...ig, date: "2026-10-31", timeZone: "UTC",
    login: "facebook", includeInteractions: false, fetchImpl: async (url) => {
      const {metric, since, until} = Object.fromEntries(url.searchParams);
      if (metric === "follows_and_unfollows") {
        return {ok: false, status: 400, json: async () => ({error: {code: 100,
          message: "(#100) There cannot be more than 30 days (2592000 s) " +
            "between since and until."}})};
      }
      assert.equal(metric, "total_views");
      ranges.push([+since, +until]);
      return report(metric, {total_value: {value: ranges.length}});
    }});
  assert.equal(ranges.length, 2);
  assert.equal(ranges[0][1] + 1, ranges[1][0]);
  assert.equal(ranges[1][1] + 1 - ranges[0][0], 31 * 86400);
  assert.deepEqual(result.values, {"creative-ig-views": 3});
});

test("Incomplete and expired periods return no values", async () => {
  const fetchImpl = () => assert.fail("Unexpected request");
  for (const instant of ["2026-11-30T12:00:00Z", "2026-12-03T07:59:59Z",
    "2027-02-04T09:00:00Z"]) {
    const result = await instagram({...ig, now: new Date(instant), fetchImpl});
    assert.deepEqual(result, {date, values: {}});
  }
  assert.deepEqual(await facebook({...fb, fetchImpl,
    now: new Date("2026-12-02T07:59:59Z")}), {date, values: {}});
  assert.deepEqual(await facebook({...fb, fetchImpl,
    now: new Date("2028-11-02T12:00:00Z")}), {date, values: {}});
  await assert.rejects(instagram({...ig, timeZone: "", fetchImpl}),
      /time zone/);
  await assert.rejects(facebook({...fb, pageId: "../me", fetchImpl}),
      /numeric/);
  await assert.rejects(facebook({...fb, date: "2026-02-29", fetchImpl}),
      /last calendar day/);
});

test("Errors omit provider response content", async () => {
  await assert.rejects(instagram({...ig, fetchImpl: async () => ({
    ok: false, status: 403,
    json: async () => ({error: {code: 200, message: "sensitive"}}),
  })}), {message: "Meta Insights request failed (HTTP 403)."});
});

test("Invalid Instagram login settings prevent requests", async () => {
  let calls = 0;
  await assert.rejects(instagram({...ig, login: "https://example.com",
    fetchImpl: async () => {
      calls++;
    }}), /reporting login/);
  assert.equal(calls, 0);
});
