import assert from "node:assert/strict";
import test from "node:test";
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

function run({rowChange = {}, denyWebsite = false} = {}) {
  const row = Array(29).fill("");
  Object.assign(row, {0: "2026-11-01", 1: 0, 2: 2, 3: 3, 27: 4, 28: 5}, rowChange);
  return checkCreativeGoogle({month: "2026-11", now: new Date("2027-02-15"), env,
    getToken: () => "test-only",
    fetchImpl: async (url, init) => {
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
    }});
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
