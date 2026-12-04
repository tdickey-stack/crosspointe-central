import assert from "node:assert/strict";
import test from "node:test";

import {
  CREATIVE_BOARD, CREATIVE_COLUMN_METRICS, CREATIVE_METRICS,
  creativeMetricChannel, isCreativeMetricId,
} from "./creative-model.js";
import {
  BUILTIN_METRICS, deriveReportingObservations, isMetricDate, isMetricValue,
} from "./model.js";
import {createReportingStore} from "./store.js";
import {MemoryReportingFirestore} from "./testing/memory-firestore.js";

const byId = new Map(BUILTIN_METRICS.map((metric) => [metric.id, metric]));
const date = "2026-11-30";

function creativeRows(values, reportDate = date) {
  return Object.entries(values).map(([key, value]) => ({
    metricId: "creative-" + key, date: reportDate, value,
    source: "Monthly report", expectedRevision: 0,
  }));
}

test("Creative maps each monthly number and places four on Player", () => {
  assert.equal(CREATIVE_METRICS.length, 34);
  assert.equal(new Set(Object.values(CREATIVE_COLUMN_METRICS)).size, 34);
  assert.deepEqual(Object.keys(CREATIVE_COLUMN_METRICS),
      ("B C D E F G H I K L M N O P Q R S T U V W X Y Z " +
      "AA AB AC AD AE AF AG AH AI AJ").split(" "));
  assert.deepEqual(CREATIVE_METRICS.filter((m) => m.featured).map((m) => m.id),
      ["creative-web-users", "creative-newsletter-open-rate",
        "creative-yt-engagement", "creative-yt-net"]);
  for (const metric of CREATIVE_METRICS) {
    assert.equal(byId.get(metric.id), metric);
    assert.equal(isCreativeMetricId(metric.id), true);
    assert.deepEqual(metric.boards, [CREATIVE_BOARD]);
    assert.equal(metric.ministry, CREATIVE_BOARD);
    assert.equal(metric.cadence, "monthly");
    assert.ok(creativeMetricChannel(metric.id));
  }
  assert.equal(creativeMetricChannel("creative-yt-shares"), "YouTube");
  assert.equal(creativeMetricChannel("custom-creative-views"), null);
});

test("Creative validates month ends, leap days and signed net growth", () => {
  const metric = byId.get("creative-web-users");
  for (const valid of ["2024-02-29", "2025-02-28", "2026-04-30",
    "2026-05-31", "2026-12-31"]) {
    assert.equal(isMetricDate(metric, valid), true);
  }
  for (const invalid of ["2025-02-29", "2024-02-28", "2026-04-31",
    "2026-11-29", "November 30 2026", null]) {
    assert.equal(isMetricDate(metric, invalid), false);
  }
  assert.equal(isMetricDate(byId.get("group-members"), "2026-11-29"), true);
  const custom = {id: "custom-123", ministry: CREATIVE_BOARD,
    cadence: "monthly", unit: "count"};
  assert.equal(isMetricDate(custom, "2026-11-29"), true);
  assert.equal(isMetricValue(custom, -1), false);
  for (const id of ["creative-yt-net", "creative-tiktok-net"]) {
    for (const value of [-310, 0, 90]) {
      assert.equal(isMetricValue(byId.get(id), value), true);
    }
    assert.equal(isMetricValue(byId.get(id), -1.5), false);
  }
  for (const id of ["creative-web-users", "creative-tiktok-new",
    "creative-yt-lost", "creative-yt-gained"]) {
    assert.equal(isMetricValue(byId.get(id), -1), false);
  }
  assert.equal(isMetricValue(byId.get("creative-newsletter-open-rate"), 101),
      false);
  for (const channel of ["fb", "ig", "tiktok", "yt"]) {
    assert.equal(isMetricValue(byId.get("creative-" + channel + "-engagement"),
        125), true);
  }
});

test("Creative calculates a percentage from complete same-month inputs", () => {
  const complete = creativeRows({
    "newsletter-opens": 41, "newsletter-delivered": 200,
    "fb-interactions": 5, "fb-views": 4,
    "ig-interactions": 0, "ig-views": 30,
    "yt-likes": 9, "yt-shares": 0, "yt-comments": 1, "yt-views": 40,
    "tiktok-likes": 1, "tiktok-comments": 7, "tiktok-shares": 2,
    "tiktok-views": 5,
  });
  const incomplete = creativeRows({
    "yt-likes": 3, "yt-comments": 2, "yt-views": 0,
    "yt-interactions": 10, "newsletter-opens": 1,
    "fb-interactions": 0, "fb-views": 0, "ig-views": 100,
  }, "2026-10-31");
  const midMonth = creativeRows({"newsletter-delivered": 1,
    "newsletter-opens": 1}, "2026-10-15");
  const result = deriveReportingObservations(
      [...incomplete, ...complete, ...midMonth]);
  assert.deepEqual(result.map((r) => [r.metricId, r.date, r.value]), [
    ["creative-newsletter-open-rate", date, 20.5],
    ["creative-fb-engagement", date, 125],
    ["creative-ig-engagement", date, 0],
    ["creative-yt-interactions", date, 10],
    ["creative-yt-engagement", date, 25],
    ["creative-tiktok-engagement", date, 200],
  ]);
});

test("zero interactions remain reportable without a valid rate", () => {
  const result = deriveReportingObservations(creativeRows({
    "yt-likes": 0, "yt-shares": 0, "yt-comments": 0, "yt-views": 0,
    "newsletter-opens": 3, "newsletter-delivered": 2,
  }));
  assert.deepEqual(result.map((r) => [r.metricId, r.value]),
      [["creative-yt-interactions", 0]]);
});

test("monthly saves keep net-only reports and recalculate edited source counts",
    async () => {
      const store = createReportingStore(new MemoryReportingFirestore());
      const access = async () => ({financeEdit: false});
      const save = (entries) => store.save(entries, {uid: "staff"}, access);
      const entries = creativeRows({"yt-net": -12, "newsletter-delivered": 10,
        "newsletter-opens": 2});
      await save(entries);
      await assert.rejects(save(creativeRows({"yt-net": 1}, "2026-11-29")),
          {code: "reporting-invalid"});
      await assert.rejects(save(creativeRows({"newsletter-open-rate": 20})),
          {code: "reporting-invalid"});
      await save([{...entries[2], value: 3, expectedRevision: 1}]);
      const data = await store.list("2026", {finance: false});
      const values = Object.fromEntries(data.observations.map((r) =>
        [r.metricId, r.value]));
      assert.deepEqual(values, {"creative-yt-net": -12,
        "creative-newsletter-delivered": 10, "creative-newsletter-opens": 3,
        "creative-newsletter-open-rate": 30});
    });
