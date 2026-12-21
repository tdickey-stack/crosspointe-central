import assert from "node:assert/strict";
import test from "node:test";
import {createSmsReader} from "./keyword-sms.js";

const range = {start: "2026-11-01", end: "2026-11-30"};
const config = {apiKey: () => "fixture", accountId: "42"};
const keywords = "/v1/keywords";
const totals = "/v1/stats/keywords";
const row = {id: 17, name: "next"};
const page = (data = [row], current = 1, pages = 1) =>
  Response.json({data, current_page: current, pages});

function stats(count, overrides) {
  return Response.json({totals: {uses: {count}}, meta: {
    timezone: "America/Chicago", start: "2026-11-01T05:00:00Z",
    end: "2026-11-30T23:59:59-06:00", ...overrides,
  }});
}

function harness(reply, options) {
  const requests = [];
  const read = createSmsReader({...config, ...options,
    fetchImpl: async (href, init) => {
      const url = new URL(href);
      const q = Object.fromEntries(url.searchParams);
      requests.push({url, init, q});
      return reply(url.pathname, q);
    }});
  return {requests, read};
}

test("catalog paginates and exposes only active names and known actions",
    async () => {
      const workflow = {steps: ["add_to_list", "autoresponse", "wait",
        "autoresponse", "private", "wait"].map((type) =>
        ({action: {type, id: 551, message: "private"}}))};
      const {read, requests} = harness((path, query) =>
        query.page === "1" ? page([{...row, workflow, shortcode: "55555"},
          {name: "old", archived_at: "2026-10-01"},
          {name: "Some Person"}, {name: "+15555555555"}], 1, 2) :
          page([{id: 18, name: " NEXT ", longcode: "+15555555555",
            workflow: {steps: [{action: {type: "send_email"}}]}},
          {id: 20, name: "go"}], 2, 2));
      const actual = await read();
      assert.deepEqual(actual, {rows: [
        {keyword: "GO", steps: [], uses: null, unique: null},
        {keyword: "NEXT", steps: ["add_to_list", "autoresponse", "wait",
          "send_email"], uses: null, unique: null},
      ], uses: null, unique: null, partial: false});
      assert.deepEqual(requests.map(({q}) => q.page), ["1", "2"]);
      for (const {init, url} of requests) {
        assert.equal(url.pathname, keywords);
        assert.equal(url.origin, "https://api.getclearstream.com");
        assert.equal(init.method, "GET");
        assert.equal(init.redirect, "error");
        assert.deepEqual(init.headers, {"X-Account-Id": "42",
          "X-Api-Key": "fixture"});
        assert.ok(init.signal instanceof AbortSignal);
      }
    });

test("range uses independent account and keyword counts across Chicago DST",
    async () => {
      const {read, requests} = harness((path, q) => {
        if (path === keywords) return page();
        const unique = q["filter[unique_numbers]"] === "1";
        if (path === totals) return stats(unique ? 12 : 25);
        return stats(unique ? 3 : 6);
      });
      assert.deepEqual(await read(range), {uses: 25, unique: 12,
        rows: [{keyword: "NEXT", steps: [], uses: 6, unique: 3}],
        partial: false});
      const metrics = requests.slice(1);
      assert.equal(metrics.length, 4);
      for (const {url, init, q} of metrics) {
        assert.ok([totals, totals + "/17"].includes(url.pathname));
        assert.equal(init.method, "GET");
        assert.equal(init.redirect, "error");
        assert.equal(url.origin, "https://api.getclearstream.com");
        assert.ok(["0", "1"].includes(q["filter[unique_numbers]"]));
        assert.deepEqual(q, {
          "timezone": "America/Chicago", "filter[start]": range.start,
          "filter[end]": range.end, "filter[include_charts]": "0",
          "filter[unique_numbers]": q["filter[unique_numbers]"],
        });
      }
    });

test("repeated IDs count once and overlapping sender counts stay unknown",
    async () => {
      const {read, requests} = harness((path) => {
        if (path === keywords) {
          return page([row, row, {name: "Next", id: 23}]);
        }
        if (path === totals) return stats(22);
        return stats(path === totals + "/17" ? 3 : 5);
      });
      assert.deepEqual(await read(range), {uses: 22, unique: 22,
        rows: [{keyword: "NEXT", steps: [], uses: 8, unique: null}],
        partial: true});
      assert.equal(requests.length, 5);
    });

test("invalid config, dates, catalog or IDs fail privately", async () => {
  const {read, requests} = harness(() => page());
  for (const invalid of [{start: range.start}, {end: range.end},
    {...range, start: "2026-02-29"}, {...range, start: "2026-12-01"},
    {...range, end: "2026-11-31"}, {start: null, end: null}]) {
    await assert.rejects(read(invalid), /date range/);
  }
  assert.equal(requests.length, 0);
  for (const options of [{apiKey: () => ""}, {accountId: ""},
    {accountId: "../private"}]) {
    const fixture = harness(() => page(), options);
    await assert.rejects(fixture.read(), /catalog unavailable/);
    assert.equal(fixture.requests.length, 0);
  }
  for (const bad of [() => page([], 1, 2), () => page([row], 2, 2),
    () => page([{name: "go", id: "../private"}]),
    () => page([row, {...row, name: "go"}]),
    () => new Response("private", {status: 500}),
    () => {
      throw new Error("private");
    }]) {
    let failed = false;
    const fixture = harness(() => {
      if (failed) return page([], 1, 0);
      failed = true;
      return bad();
    });
    await assert.rejects(fixture.read(),
        {message: "Clearstream keyword catalog unavailable."});
    assert.deepEqual((await fixture.read()).rows, []);
  }
});

test("422 or ignored dates retry once with equivalent flat filters",
    async () => {
      const {read, requests} = harness((path, q) => {
        if (path === keywords) return page([], 1, 0);
        if (q.start) return stats(q.unique_numbers === "1" ? 2 : 4);
        return q["filter[unique_numbers]"] === "1" ?
          new Response(null, {status: 422}) :
          stats(300, {start: "2026-11-01T00:00:00-06:00"});
      });
      assert.deepEqual(await read(range), {rows: [], uses: 4, unique: 2,
        partial: false});
      assert.equal(requests.length, 5);
      const flat = requests.filter(({q}) => q.start);
      assert.deepEqual(flat.map(({q}) => q.unique_numbers).sort(), ["0", "1"]);
      for (const {q} of flat) {
        assert.deepEqual(q, {...range, timezone: "America/Chicago",
          include_charts: "0", unique_numbers: q.unique_numbers});
      }
    });

test("partial failures preserve real zeroes and never invent missing values",
    async () => {
      for (const failure of [() => stats("0"), () => stats(-1),
        () => stats(1.2), () => stats(9, {timezone: "UTC"}),
        () => stats(9, {end: "2026-11-30T23:59:59"}),
        () => stats(9, {end: "2026-11-30T23:59:59-05:00"}),
        () => new Response("private", {status: 500}),
        () => new Response("private"),
        () => {
          throw new Error("private");
        }]) {
        const {read} = harness((path, q) => {
          if (path === keywords) return page();
          if (path === totals) return stats(5);
          if ((q["filter[unique_numbers]"] || q.unique_numbers) === "1") {
            return failure();
          }
          return stats(0);
        });
        assert.deepEqual(await read(range), {uses: 5, unique: 5, partial: true,
          rows: [{keyword: "NEXT", uses: 0, unique: null, steps: []}]});
      }
    });

test("concurrent ranges share the catalog, cache and three stats slots",
    async () => {
      let current = 0;
      let active = 0;
      let peak = 0;
      const {read, requests} = harness(async (path, q) => {
        if (path === keywords) return page();
        peak = Math.max(peak, ++active);
        await new Promise((resolve) => setImmediate(resolve));
        active--;
        const start = q["filter[start]"];
        return start === range.start ? stats(1) :
          stats(4, {start: start + "T00:00:00-06:00"});
      }, {now: () => current});
      const day = {start: range.end, end: range.end};
      const [one, two, three] = await Promise.all([
        read(range), read(range), read(day), read(),
      ]);
      assert.deepEqual(one, two);
      assert.equal(one.uses, 1);
      assert.equal(three.uses, 4);
      assert.equal(peak, 3);
      one.rows[0].uses = 20;
      assert.equal((await read(range)).rows[0].uses, 1);
      assert.equal(requests.length, 9);
      current += 120001;
      await read(day);
      assert.equal(requests.length, 14);
    });

test("429 stops queued requests until cooldown and partial cache expire",
    async () => {
      let current = 0;
      const data = [row, {name: "go", id: 18}, {name: "give", id: 19}];
      const {read, requests} = harness((path) => {
        if (path === keywords) return page(data);
        if (!current) return new Response(null, {status: 429});
        return stats(0);
      }, {now: () => current});
      const first = await read(range);
      assert.equal(first.partial, true);
      assert.equal(first.uses, null);
      assert.equal(first.rows.length, 3);
      assert.equal(requests.length, 4);
      current += 10000;
      assert.deepEqual(await read(range), first);
      assert.equal(requests.length, 4);
      current += 50001;
      assert.equal((await read(range)).partial, false);
      assert.equal(requests.length, 12);
    });

test("a slow provider cannot extend the budget for queued reads", async () => {
  let now = 0;
  const {read, requests} = harness((path) => {
    if (path === keywords) return page();
    now += 15001;
    return stats(2);
  }, {now: () => now});
  const result = await read(range);
  assert.equal(requests.length, 2);
  assert.equal(result.uses, 2);
  assert.equal(result.unique, null);
  assert.equal(result.partial, true);
  assert.equal(result.rows[0].uses, null);
});
