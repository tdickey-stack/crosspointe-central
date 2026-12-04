import assert from "node:assert/strict";
import test from "node:test";
import {syncCreativeGa4Reporting} from "./creative-ga4.js";

const website = "527672086";
const central = "545111768";
const reportUrl = (id) =>
  `https://analyticsdata.googleapis.com/v1beta/properties/${id}:runReport`;

function fixture() {
  const requests = [];
  const writes = [];
  const reports = {};
  for (const [id, columns] of [
    [website, [
      ["screenPageViews", 320], ["sessions", 90], ["activeUsers", 48],
    ]],
    [central, [["activeUsers", 15], ["screenPageViews", 22]]],
  ]) {
    reports[id] = {
      rowCount: 1,
      metricHeaders: columns.map(([name]) => ({name, type: "TYPE_INTEGER"})),
      rows: [{metricValues: columns.map(([, n]) => ({value: String(n)}))}],
      metadata: {timeZone: "America/Chicago"},
    };
  }
  const options = {
    websitePropertyId: website, centralPropertyId: central,
    now: new Date("2024-03-04T12:00:00Z"),
    getAccessToken: async () => "fixture-token",
    fetchImpl: async (url, options) => {
      requests.push({url, ...options, body: JSON.parse(options.body)});
      assert.ok([reportUrl(website), reportUrl(central)].includes(url));
      return Response.json(reports[url === reportUrl(central) ?
        central : website]);
    },
    saveSnapshot: async (snapshot) => {
      writes.push(snapshot);
      return "stored";
    },
  };
  return {options, requests, reports, writes};
}

test("requests undimensioned property totals for the last closed month",
    async () => {
      const {options, requests, writes} = fixture();
      const result = await syncCreativeGa4Reporting(options);
      assert.deepEqual(result, {status: "synced", date: "2024-02-29",
        observations: "stored"});
      assert.deepEqual(writes, [{date: "2024-02-29", values: {
        "creative-web-views": 320,
        "creative-web-sessions": 90,
        "creative-web-users": 48,
        "creative-central-users": 15,
        "creative-central-views": 22,
      }, source: "Google Analytics 4"}]);
      assert.equal(requests.length, 2);
      for (const {url, method, headers, body} of requests) {
        assert.equal(method, "POST");
        assert.equal(headers.Authorization, "Bearer fixture-token");
        const names = url === reportUrl(website) ?
          ["activeUsers", "sessions", "screenPageViews"] :
          ["activeUsers", "screenPageViews"];
        assert.deepEqual(body, {
          metrics: names.map((name) => ({name})),
          dateRanges: [{startDate: "2024-02-01", endDate: "2024-02-29"}],
          keepEmptyRows: true,
        });
      }
    });

test("accepts an explicit closed month and source-reported zero counts",
    async () => {
      const {options, reports, requests, writes} = fixture();
      reports[central].rows[0].metricValues = [{value: "0"}, {value: "0"}];
      await syncCreativeGa4Reporting({...options, month: "2023-12"});
      assert.deepEqual(requests[0].body.dateRanges,
          [{startDate: "2023-12-01", endDate: "2023-12-31"}]);
      assert.equal(writes[0].values["creative-central-views"], 0);
      assert.equal(writes[0].values["creative-central-users"], 0);
    });

test("waits for the calendar month to close in both property time zones",
    async () => {
      const {options, reports, writes} = fixture();
      reports[central].metadata.timeZone = "America/Los_Angeles";
      const now = new Date("2025-01-01T07:00:00Z");
      await assert.rejects(syncCreativeGa4Reporting({
        ...options, month: "2024-12", now,
      }), /still open/);
      assert.equal(writes.length, 0);
      await syncCreativeGa4Reporting({...options, now});
      assert.equal(writes[0].date, "2024-11-30");
      await syncCreativeGa4Reporting({...options,
        now: new Date("2025-01-01T08:01:00Z")});
      assert.equal(writes[1].date, "2024-12-31");
    });

test("stays disabled without configuration and rejects changed property roles",
    async () => {
      const options = {getAccessToken: assert.fail};
      assert.deepEqual(await syncCreativeGa4Reporting(options),
          {status: "disabled"});
      for (const [websitePropertyId, centralPropertyId] of [
        [website, ""], [central, website], [website, website], ["123", central],
      ]) {
        await assert.rejects(syncCreativeGa4Reporting({
          ...options, websitePropertyId, centralPropertyId,
        }), /GA4 property IDs/);
      }
    });

test("rejects malformed, current and future month inputs before fetching",
    async () => {
      const {options, requests} = fixture();
      for (const month of ["", "2024-2", "2024-00", "2024-13", null]) {
        await assert.rejects(syncCreativeGa4Reporting({...options, month}),
            /YYYY-MM/);
      }
      for (const month of ["2024-03", "2024-04"]) {
        await assert.rejects(syncCreativeGa4Reporting({...options, month}),
            /still open/);
      }
      assert.equal(requests.length, 0);
    });

test("never writes incomplete, restricted or malformed source totals",
    async () => {
      const cases = [
        {rows: [], rowCount: 0},
        {rowCount: 2},
        {dimensionHeaders: [{name: "date"}]},
        {rows: [{dimensionValues: [{value: "20240201"}]}]},
        {metricHeaders: []},
        {metricHeaders: [{name: "activeUsers", type: "TYPE_INTEGER"},
          {name: "activeUsers", type: "TYPE_INTEGER"}]},
        {metricHeaders: [{name: "activeUsers", type: "TYPE_INTEGER"},
          {name: "extra", type: "TYPE_INTEGER"}]},
        ...["", " ", "1.2", "-4", "9007199254740992", null, 0].map((value) =>
          ({rows: [{metricValues: [{value: "2"}, {value}]}]})),
        {metadata: {}},
        ...[
          {emptyReason: "NO_DATA"},
          {subjectToThresholding: true},
          {samplingMetadatas: [
            {samplesReadCount: "5", samplingSpaceSize: "9"},
          ]},
          {dataTruncationReasons: [{}]},
          {dataLossFromOtherRow: true},
          {schemaRestrictionResponse: {activeMetricRestrictions: [{}]}},
        ].map((flags) => ({metadata: {timeZone: "America/Chicago", ...flags}})),
      ];
      for (const changes of cases) {
        const {options, reports, writes} = fixture();
        Object.assign(reports[central], changes);
        await assert.rejects(syncCreativeGa4Reporting(options),
            /complete total|reporting time zone/);
        assert.deepEqual(writes, []);
      }
    });

test("a rejected token or property request leaves the snapshot untouched",
    async () => {
      const {options, writes} = fixture();
      await assert.rejects(syncCreativeGa4Reporting({...options,
        getAccessToken: async () => null}), /OAuth access token/);
      await assert.rejects(syncCreativeGa4Reporting({...options,
        fetchImpl: (url, init) => url === reportUrl(central) ?
          new Response("private upstream details", {status: 403}) :
          options.fetchImpl(url, init)}),
      /^Error: GA4 property \d+ .*\(403\)\.$/);
      assert.deepEqual(writes, []);
    });
