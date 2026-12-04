import assert from "node:assert/strict";
import {test} from "node:test";
import {strToU8, zipSync} from "fflate";
import {BUILTIN_METRICS} from "../functions/reporting/model.js";
import {
  MAX_WORKBOOK_BYTES,
  currentReportingDate,
  eligibleWorkbookObservations,
  extractWorkbookObservations,
  isPercentNumberFormat,
  readReportingWorkbook,
  workbookDate,
  workbookImportDiff,
} from "../src/reporting/import.mjs";

const sunday = "2026-11-29";
const today = "2026-12-04";
const dateSerial = (date, epoch = "1899-12-30") => (Date.parse(date) - Date.parse(epoch)) / 86_400_000;
const row = (number, cells) => ({number, cells});
const weeklySheet = (tail = {}) => ({name: "Attendance", rows: [
  row(1, {B: "Seats", C: "Lobby", D: "Techs", F: "Total"}),
  row(2, {A: 9 / 24, F: 192}),
  row(4, {A: "10:30 AM", F: 226}),
  row(6, {A: "Movie Night", F: 40}),
  row(7, {A: "Weekly Total", F: 458}),
  row(9, {B: "Nursery", C: "Preschool", D: "Elementary", E: "Adults"}),
  row(10, {A: "Children", B: 0, C: 19, D: 34, E: 11, ...tail}),
]});
const yearSheet = (year, entries) => ({name: String(year), rows: [
  row(1, {A: `BUDGET YEAR ${year}`, D: "Offering", G: "Other Designations", J: " 9:00", K: "10:30", L: "Children", M: "Total"}),
  row(2, {A: "DATE", B: "MTD", C: "YTD", D: "Week", E: "MTD", F: "YTD", J: "Seats", K: "Seats"}),
  ...entries,
]});
const asValues = ({entries}) => Object.fromEntries(entries.map(({metricId, values}) => [metricId, values[0]]));

test("workbook dates support both Excel epochs, typed ISO values, and US date text", () => {
  assert.equal(workbookDate(dateSerial(sunday)), sunday);
  assert.equal(workbookDate(dateSerial(sunday, "1904-01-01"), true), sunday);
  assert.equal(workbookDate("2026-11-29T00:00:00"), sunday);
  assert.equal(workbookDate("11/29/2026"), sunday);
  assert.equal(workbookDate(59), "1900-02-28");
  assert.equal(workbookDate(60), undefined);
  assert.equal(workbookDate(61), "1900-03-01");
  assert.equal(workbookDate("2/29/2026"), undefined);
  assert.equal(currentReportingDate(new Date("2026-12-04T01:00:00Z")), "2026-12-03");
});

test("weekly attendance needs its Sunday and uses service totals and complete children categories", () => {
  const imported = extractWorkbookObservations({sheets: [weeklySheet()]}, today);
  assert.equal(imported.recognized, 1);
  assert.equal(eligibleWorkbookObservations(imported, {metrics: BUILTIN_METRICS}).entries.length, 0);
  assert.equal(eligibleWorkbookObservations(imported, {metrics: BUILTIN_METRICS, weeklyDate: "2026-11-28"}).entries.length, 0);
  assert.deepEqual(asValues(eligibleWorkbookObservations(imported, {metrics: BUILTIN_METRICS, weeklyDate: sunday})), {
    "first-service": 192, "second-service": 226, children: 64,
  });

  const partial = extractWorkbookObservations({sheets: [weeklySheet({E: undefined})]}, today);
  assert.equal(partial.invalid, 1);
  assert.deepEqual(asValues(eligibleWorkbookObservations(partial, {metrics: BUILTIN_METRICS, weeklyDate: sunday})), {
    "first-service": 192, "second-service": 226,
  });
});

test("history imports dated inputs and offering-backed snapshots, omits forecast rows and aggregates", () => {
  const historical = extractWorkbookObservations({sheets: [
    yearSheet(2025, [row(3, {A: "11/30/2025", D: 10, J: 10, K: 10, L: 10})]),
    yearSheet(2026, [
      row(3, {A: dateSerial("2026-11-22"), C: 120, D: 0, F: 99.95999999999, J: 0, L: 12, G: 50, M: 12}),
      row(4, {A: dateSerial(sunday), C: 140, F: 99.96, J: 21, K: 22, L: 0, M: 43}),
      row(5, {A: dateSerial("2026-12-06"), C: 160, D: 5, F: 99.96, M: 0}),
      row(6, {A: dateSerial("2026-01-11"), C: 180, F: 99.96, M: 0}),
    ]),
  ]}, today);
  assert.equal(historical.recognized, 2);
  assert.equal(historical.invalid, 0);
  const result = eligibleWorkbookObservations(historical, {metrics: BUILTIN_METRICS, financeEdit: true});
  assert.deepEqual([...new Set(result.entries.map(({date}) => date))], ["2025-11-30", "2026-11-22", sunday]);
  assert.deepEqual(asValues({entries: result.entries.filter(({date}) => date === "2026-11-22")}), {
    "budget-ytd": 120, children: 12, "first-service": 0, "offering-ytd": 99.96, offering: 0,
  });
  assert.deepEqual(asValues({entries: result.entries.filter(({date}) => date === sunday)}), {
    children: 0, "first-service": 21, "second-service": 22,
  });
  const attendanceOnly = eligibleWorkbookObservations(historical, {metrics: BUILTIN_METRICS, financeEdit: false});
  assert.equal(attendanceOnly.unavailable, 4);
  assert.ok(attendanceOnly.entries.every(({metric: {unit}}) => unit === "count"));
});

test("generic rows resolve names and IDs, preserve zeros, and block derived or inaccessible values", () => {
  const metrics = [...BUILTIN_METRICS, {
    id: "custom-classes", name: "Classes Completed", ministry: "Groups", unit: "count", boards: ["Groups"], cadence: "monthly",
  }, {
    id: "private-classes", name: "Private Classes", ministry: "Groups", unit: "count", boards: ["Finance"], cadence: "monthly",
  }];
  const workbook = {sheets: [{name: "Custom measures", rows: [
    row(1, {A: "Date", B: "Metric", C: "Value"}),
    row(2, {A: "2026-11-26", B: "  CLASSES  Completed ", C: 0}),
    row(3, {A: "2026-11-27", B: "custom-classes", C: 2}),
    row(4, {A: sunday, B: "total-sunday", C: 200}),
    row(5, {A: sunday, B: "Private Classes", C: 12}),
    row(6, {A: "2026-11-30", B: "first-service", C: 2}),
    row(7, {A: "2026-12-25", B: "custom-classes", C: 100}),
    row(8, {A: "2026-11-26", B: "unknown metric", C: 2}),
    row(9, {A: "2026-11-26", B: "custom-classes", C: -1}),
  ]}]};
  const result = eligibleWorkbookObservations(extractWorkbookObservations(workbook, today), {metrics});
  assert.deepEqual(result.entries.map(({date, values}) => [date, values[0]]), [["2026-11-26", 0], ["2026-11-27", 2]]);
  assert.equal(result.unavailable, 3);
  assert.equal(result.invalid, 2);
});

test("Excel percentage-formatted cells convert fractions to percentage points", () => {
  assert.equal(isPercentNumberFormat(9), true);
  assert.equal(isPercentNumberFormat(10), true);
  assert.equal(isPercentNumberFormat(164, "0.000%;[Red](0.000%)"), true);
  assert.equal(isPercentNumberFormat(165, '0.00 "%"'), false);
  assert.equal(isPercentNumberFormat(166, "0.00\\%"), false);
  const metrics = [...BUILTIN_METRICS, {
    id: "response-rate", name: "Response Rate", ministry: "Groups", unit: "percent", boards: ["Groups"], cadence: "monthly",
  }];
  const workbook = {sheets: [{name: "Metrics", rows: [
    row(1, {A: "Date", B: "Metric", C: "Value"}),
    {...row(2, {A: "2026-11-24", B: "Response Rate", C: 0.45}), percentColumns: ["C"]},
    {...row(3, {A: "2026-11-25", B: "Response Rate", C: 0.29}), percentColumns: ["C"]},
    row(4, {A: "2026-11-26", B: "Response Rate", C: 45}),
    row(5, {A: "2026-11-27", B: "Response Rate", C: 0.45}),
    {...row(6, {A: sunday, B: "Weekly Offering", C: 0.45}), percentColumns: ["C"]},
  ]}]};
  const result = eligibleWorkbookObservations(extractWorkbookObservations(workbook, today), {metrics, financeEdit: true});
  assert.deepEqual(result.entries.map(({values}) => values[0]), [45, 29, 45, 0.45]);
  assert.equal(result.invalid, 1);
});

test("preview compares exact dates, deduplicates equivalent values, and protects conflicting values using revisions", () => {
  const imported = {
    dated: [
      {date: sunday, metricId: "children", value: 77},
      {date: sunday, metricId: "children", value: 80},
      {date: sunday, metricId: "first-service", value: 192},
      {date: sunday, metricId: "first-service", value: 192},
      {date: sunday, metricId: "second-service", value: 251},
      {date: "2026-11-22", metricId: "children", value: 75},
    ],
    weekly: [],
    invalid: 0,
  };
  const {entries} = eligibleWorkbookObservations(imported, {metrics: BUILTIN_METRICS});
  const diff = workbookImportDiff(entries.filter(({date}) => date === sunday), [
    {date: "2026-11-22", metricId: "first-service", value: 192, revision: 9},
    {date: sunday, metricId: "second-service", value: 216, revision: 3},
  ]);
  assert.deepEqual(diff.map(({entry, action, values}) => [entry.metricId, action, values]), [
    ["children", "ambiguous", [77, 80]],
    ["first-service", "add", [192]],
    ["second-service", "replace", [251]],
  ]);
  const added = diff.find(({action}) => action === "add");
  assert.deepEqual(added.entry, {date: sunday, metricId: "first-service", value: 192, source: "excel", expectedRevision: 0});
  const replacement = diff.find(({action}) => action === "replace");
  assert.equal(replacement.entry.expectedRevision, 3);
  for (const [value, revision] of [[227, 3], [216, 4], [227, 4]]) {
    const [refreshed] = workbookImportDiff(entries.filter(({metricId}) => metricId === "second-service"), [
      {date: sunday, metricId: "second-service", value, revision},
    ]);
    assert.notEqual(replacement.approvalKey, refreshed.approvalKey);
  }
  const [identical] = workbookImportDiff(entries.filter(({metricId}) => metricId === "second-service"), [
    {date: sunday, metricId: "second-service", value: 251, revision: 4},
  ]);
  assert.equal(identical.action, "same");
});

test("archive checks reject oversized, damaged, and document-type-bearing workbooks", () => {
  const files = {
    "xl/workbook.xml": strToU8("<!DOCTYPE workbook><workbook/>"),
    "xl/_rels/workbook.xml.rels": strToU8("<Relationships/>"),
    "xl/worksheets/sheet1.xml": strToU8("<worksheet/>"),
  };
  const zip = zipSync(files);
  assert.throws(() => readReportingWorkbook(new Uint8Array(MAX_WORKBOOK_BYTES + 1)), /under 20 MB/);
  assert.throws(() => readReportingWorkbook(zip.subarray(0, 10)), /valid .xlsx or .xlsm/);
  assert.throws(() => readReportingWorkbook(zip), /unsupported XML declarations/);

  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const firstDirectoryOffset = view.getUint32(zip.length - 22 + 16, true);
  view.setUint32(firstDirectoryOffset + 24, 1, true);
  assert.throws(() => readReportingWorkbook(zip), /worksheet data is damaged/);
});
