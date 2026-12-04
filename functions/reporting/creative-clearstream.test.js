/* eslint-disable require-jsdoc */

import assert from "node:assert/strict";
import test from "node:test";
import {syncCreativeClearstreamReporting} from "./creative-clearstream.js";

const config = {accountId: "421", timeZone: "America/Chicago",
  apiKey: "test-key", now: new Date("2026-12-01T06:00:00Z")};

function november(count) {
  return {meta: {
    start: "2026-11-01T00:00:00-05:00", end: "2026-11-30T23:59:59-06:00",
    timezone: config.timeZone,
  }, totals: {uses: {count}}};
}

function harness(body) {
  const requests = [];
  const writes = [];
  const options = {...config, fetchImpl: async (url, init) => {
    requests.push({url, init});
    return Response.json(body);
  }, saveSnapshot: async (snapshot) => {
    writes.push(snapshot);
    return ["added"];
  }};
  return {requests, writes, options};
}

test("opt-in validates credentials, timezone and a closed month", async () => {
  const {options, requests, writes} = harness(november(15));
  assert.deepEqual(await syncCreativeClearstreamReporting({...options,
    accountId: " "}), {status: "disabled"});
  for (const override of [{accountId: "4/5"}, {apiKey: ""}, {timeZone: ""},
    {timeZone: "invalid"}, {month: "2026-20"}, {month: "2026-12"},
    {month: "2026-11", now: new Date("2026-12-01T05:59:59Z")}]) {
    await assert.rejects(syncCreativeClearstreamReporting({...options,
      ...override}), /account ID|key|time ?zone|closed Clearstream/i);
  }
  assert.equal(requests.length, 0);
  assert.equal(writes.length, 0);
});

test("the only request counts all keyword uses for the church’s closed month",
    async () => {
      for (const count of [19, 0]) {
        const {options, requests, writes} = harness(november(count));
        assert.deepEqual(await syncCreativeClearstreamReporting(options), {
          status: "synced", date: "2026-11-30", observations: ["added"],
        });
        assert.equal(requests.length, 1);
        const [{url, init}] = requests;
        assert.equal(url.origin, "https://api.getclearstream.com");
        assert.equal(url.pathname, "/v1/stats/keywords");
        assert.deepEqual(Object.fromEntries(url.searchParams), {
          "filter[start]": "2026-11-01", "filter[end]": "2026-11-30",
          "timezone": config.timeZone, "filter[unique_numbers]": "0",
          "filter[include_charts]": "0",
        });
        assert.deepEqual(init.headers, {
          "X-Account-Id": "421", "X-Api-Key": "test-key",
        });
        assert.equal(init.redirect, "error");
        assert.deepEqual(writes, [{accountId: "421", timeZone: config.timeZone,
          date: "2026-11-30", values: {"creative-sms-keyword-uses": count}}]);
      }
    });

test("explicit past months and UTC boundary echoes retain their local dates",
    async () => {
      const body = november(8);
      body.meta.start = "2024-02-01T06:00:00Z";
      body.meta.end = "2024-03-01T05:59:59Z";
      const {options, requests} = harness(body);
      const result = await syncCreativeClearstreamReporting({...options,
        month: "2024-02"});
      assert.equal(result.date, "2024-02-29");
      assert.equal(requests[0].url.searchParams.get("filter[end]"),
          "2024-02-29");
    });

test("a validation rejection retries the reference example’s flat parameters",
    async () => {
      const {options, writes} = harness(november(12));
      const parameters = [];
      const fetchImpl = (url, init) => {
        parameters.push(Object.fromEntries(url.searchParams));
        return parameters.length === 1 ? new Response(null, {status: 422}) :
          options.fetchImpl(url, init);
      };
      await syncCreativeClearstreamReporting({...options, fetchImpl});
      assert.equal(parameters.length, 2);
      assert.deepEqual(parameters[1], {
        start: "2026-11-01", end: "2026-11-30", timezone: config.timeZone,
        unique_numbers: "0", include_charts: "0",
      });
      assert.equal(writes.length, 1);
    });

test("missing dates and counts cannot become a zero or partial month",
    async () => {
      for (const body of [
        {}, november(null), november("0"), november(-1), november(0.2),
        november(Number.MAX_SAFE_INTEGER + 1),
        ...[{start: "2026-11-01T00:00:00-06:00"},
          {end: "2026-11-29T23:59:59-06:00"}, {end: "2026-11-30"},
          {timezone: "UTC"}].map((overrides) => {
          const value = november(0);
          Object.assign(value.meta, overrides);
          return value;
        }),
      ]) {
        const {options, writes} = harness(body);
        await assert.rejects(syncCreativeClearstreamReporting(options),
            /incomplete monthly keyword/i);
        assert.equal(writes.length, 0);
      }
    });

test("provider failures stay retriable and private", async () => {
  const {options, writes} = harness(november(8));
  for (const [fetchImpl, message] of [
    [() => new Response("private", {status: 429}),
      "Clearstream keyword statistics request failed (HTTP 429)."],
    [() => new Response("private"),
      "Clearstream returned unreadable keyword statistics."],
    [() => {
      throw new Error("private");
    }, "Clearstream keyword statistics request failed."],
  ]) {
    await assert.rejects(syncCreativeClearstreamReporting({...options,
      fetchImpl}), {message});
    assert.equal(writes.length, 0);
  }
  await syncCreativeClearstreamReporting(options);
  assert.equal(writes.length, 1);
});
