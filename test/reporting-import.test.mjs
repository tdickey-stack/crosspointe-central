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
const yearSheetWithViews = (year, entries) => {
  const sheet = yearSheet(year, entries);
  Object.assign(sheet.rows[0].cells, {K: 9 / 24, L: 10.5 / 24, M: 10.5 / 24, N: "Children", O: "Total"});
  Object.assign(sheet.rows[1].cells, {K: "Views", L: "Seats", M: "Views"});
  return sheet;
};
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

test("older history uses seats and children and repairs earlier serial years only for the validated Sunday series", () => {
  const attendance = {J: 100, K: 750, L: 200, M: 950, N: 30, O: 2030};
  const workbook = {sheets: [
    yearSheetWithViews(2022, [
      row(3, {A: dateSerial("2020-02-20"), ...attendance}),
      row(4, {A: dateSerial("2020-02-27"), ...attendance}),
      row(5, {A: dateSerial("2021-03-06"), ...attendance}),
      row(6, {A: dateSerial("2021-03-13"), ...attendance}),
      row(7, {A: dateSerial("2021-03-20"), K: 110, M: 120, C: 200, F: 250, O: 0}),
    ]),
    yearSheet(2023, [
      row(3, {A: dateSerial("2022-01-01"), J: 50}),
      row(4, {A: dateSerial("2022-01-08"), J: 60}),
      row(5, {A: dateSerial("2022-01-15"), J: 64}),
    ]),
  ]};
  const imported = extractWorkbookObservations(workbook, today);
  const {entries, invalid} = eligibleWorkbookObservations(imported, {metrics: BUILTIN_METRICS});
  assert.deepEqual(imported.correctedYears, ["2022", "2023"]);
  assert.equal(invalid, 0);
  assert.deepEqual([...new Set(entries.map(({date}) => date))], [
    "2022-02-20", "2022-02-27", "2022-03-06", "2022-03-13", "2023-01-01", "2023-01-08", "2023-01-15",
  ]);
  assert.deepEqual(asValues({entries: entries.filter(({date}) => date === "2022-03-13")}), {
    "first-service": 100, "second-service": 200, children: 30,
  });
});

test("history rejects incomplete, out-of-order, conflicting, or ambiguous corrected date series", () => {
  const extract = (dates) => extractWorkbookObservations({sheets: [yearSheet(2023, dates.map((date, index) =>
    row(index + 3, {A: date && dateSerial(date), J: index < 3 ? 10 : undefined, C: 200}),
  ))]}, today);
  for (const dates of [
    ["2022-01-01", "2022-01-08"],
    ["2022-01-01", "2022-01-08", "2022-01-15", "2022-01-29"],
    ["2022-01-01", "2022-01-08", "2022-01-15", "2022-01-15"],
    ["2022-01-01", "2022-01-08", "2022-01-15", "2022-01-22", undefined],
    ["2022-01-01", "2022-01-08", "2023-01-15"],
    ["2022-01-01", "2022-01-08", "2022-01-14", "2022-01-22"],
    ["2017-01-01", "2017-01-08", "2017-01-15"],
  ]) {
    assert.throws(() => extract(dates), /weekly Sunday sequence for budget year 2023/);
  }
});

test("closing adjustments contribute only available snapshots and service cancellations omit attendance", () => {
  const workbook = {sheets: [
    yearSheet(2025, [
      row(3, {A: dateSerial("2025-12-28"), C: 200, D: 5, F: 199, J: 0, K: 0, L: 0}),
      row(4, {A: dateSerial("2025-12-31"), C: "N/A", D: 7, F: 206, J: "N/A", K: "N/A", L: "N/A"}),
    ]),
    yearSheet(2026, [
      row(3, {A: dateSerial("2026-01-04"), C: 100, D: 3, F: 3, J: 0, K: 0, L: 0, N: "No Services"}),
      row(4, {A: dateSerial("2026-01-11"), C: 200, D: 0, F: 3, J: 0, K: 0, L: 0}),
      row(5, {A: dateSerial("2025-12-31"), B: "N/A", C: "N/A", F: 0, M: 0}),
    ]),
  ]};
  const imported = extractWorkbookObservations(workbook, today);
  const {entries, invalid} = eligibleWorkbookObservations(imported, {metrics: BUILTIN_METRICS, financeEdit: true});
  assert.equal(invalid, 0);
  assert.deepEqual(imported.correctedYears, []);
  const valuesOn = (date) => asValues({entries: entries.filter((entry) => entry.date === date)});
  assert.deepEqual(valuesOn("2025-12-31"), {"offering-ytd": 206});
  assert.deepEqual(valuesOn("2026-01-04"), {"budget-ytd": 100, "offering-ytd": 3, offering: 3});
  assert.deepEqual(valuesOn("2026-01-11"), {
    "budget-ytd": 200, "offering-ytd": 3, offering: 0, "first-service": 0, "second-service": 0, children: 0,
  });

  workbook.sheets[0].rows[3].cells.C = 210;
  const closure = extractWorkbookObservations(workbook, today).dated.filter(({date}) => date === "2025-12-31");
  assert.deepEqual(closure.map(({metricId, value}) => [metricId, value]), [["budget-ytd", 210], ["offering-ytd", 206]]);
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

test("historical and current weekly giving names import into the same permissioned series", () => {
  const imported = extractWorkbookObservations({sheets: [{name: "Gifts", rows: [
    row(1, {A: "Date", B: "Metric", C: "Value"}),
    row(2, {A: "2026-11-15", B: "Weekly Offering", C: 125.50}),
    row(3, {A: "2026-11-22", B: "Weekly Giving", C: 0}),
    row(4, {A: sunday, B: "offering", C: 290.75}),
  ]}]}, today);
  const {entries} = eligibleWorkbookObservations(imported, {metrics: BUILTIN_METRICS, financeEdit: true});
  assert.deepEqual(entries.map(({date, metricId, values}) => [date, metricId, values[0]]), [
    ["2026-11-15", "offering", 125.50], ["2026-11-22", "offering", 0], [sunday, "offering", 290.75],
  ]);
  assert.deepEqual(eligibleWorkbookObservations(imported, {metrics: BUILTIN_METRICS, financeEdit: false}).entries, []);
});

test("reserved financial names and IDs cannot fall through to custom measures", () => {
  const labels = ["Weekly Giving", "Weekly Offering", "Offering", "Offering YTD",
    "offering-ytd", "Budget YTD", "budget-ytd"];
  const metrics = labels.map((name, index) => ({
    id: `custom-count-${index}`, name, ministry: "Groups", unit: "count",
    boards: ["Groups"], cadence: "weekly",
  }));
  const imported = extractWorkbookObservations({sheets: [{name: "Measures", rows: [
    row(1, {A: "Date", B: "Metric", C: "Value"}),
    ...labels.map((name, index) => row(index + 2, {A: sunday, B: name, C: 12000})),
    row(labels.length + 2, {A: sunday, B: metrics[0].id, C: 21}),
  ]}]}, today);

  const restricted = eligibleWorkbookObservations(imported, {metrics});
  assert.deepEqual(asValues(restricted), {"custom-count-0": 21});
  assert.equal(restricted.unavailable, labels.length);
  const authorized = eligibleWorkbookObservations(imported, {
    metrics: [...BUILTIN_METRICS, ...metrics], financeEdit: true,
  });
  assert.deepEqual(asValues(authorized), {
    "custom-count-0": 21, offering: 12000, "offering-ytd": 12000, "budget-ytd": 12000,
  });
  assert.equal(authorized.unavailable, 0);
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

test("a Source column preserves staff import provenance and excludes unusable or conflicting labels", () => {
  const workbook = {sheets: [{name: "Measures", rows: [
    row(1, {A: "Date", B: "Metric", C: "Value", D: "Source"}),
    row(2, {A: sunday, B: "first-service", C: 190, D: " Usher  count "}),
    row(3, {A: sunday, B: "first-service", C: 190}),
    row(4, {A: sunday, B: "second-service", C: 200, D: "Usher count"}),
    row(5, {A: sunday, B: "second-service", C: 200, D: "Another report"}),
    row(6, {A: sunday, B: "children", C: 48, D: " "}),
    row(7, {A: sunday, B: "offering", C: 22, D: "x".repeat(234)}),
    row(8, {A: sunday, B: "baptisms", C: 22, D: "Control\u0000character"}),
  ]}]};
  const preview = eligibleWorkbookObservations(extractWorkbookObservations(workbook, today), {metrics: BUILTIN_METRICS, financeEdit: true});
  const existing = {metricId: "first-service", date: sunday, value: 140, revision: 3, source: "manual"};
  const rows = workbookImportDiff(preview.entries, [existing]);
  assert.equal(preview.invalid, 2);
  assert.deepEqual(rows.map(({entry, action}) => [entry.metricId, action]), [
    ["children", "add"], ["first-service", "replace"], ["second-service", "ambiguous"],
  ]);
  assert.equal(rows[0].entry.source, "excel");
  assert.deepEqual(rows[1].entry, {metricId: "first-service", date: sunday, value: 190,
    expectedRevision: 3, source: "Excel · Usher count"});
  assert.deepEqual(rows[2].sources, ["Excel · Usher count", "Excel · Another report"]);
});

test("a mixed metric worksheet keeps other values importable on the final day of an open Creative month", () => {
  const workbook = {sheets: [{name: "Measures", rows: [
    row(1, {A: "Date", B: "Metric", C: "Value"}),
    row(2, {A: "2026-11-30", B: "Website Active Users", C: 55}),
    row(3, {A: "2026-10-31", B: "creative-web-users", C: 42}),
    row(4, {A: "2026-11-30", B: "Baptisms YTD", C: 4}),
  ]}]};
  const preview = (cutoff) => eligibleWorkbookObservations(extractWorkbookObservations(workbook, cutoff),
    {metrics: BUILTIN_METRICS});
  const november = preview("2026-11-30");
  assert.equal(november.openMonth, 1);
  assert.deepEqual(november.entries.map(({metricId, date}) => [metricId, date]), [
    ["creative-web-users", "2026-10-31"], ["baptisms", "2026-11-30"],
  ]);
  assert.equal(preview("2026-12-01").entries.length, 3);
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

test("Groups imports keep meeting visits separate from dated roster snapshots and accept recorded zero", () => {
  const imported = extractWorkbookObservations({sheets: [{name: "Groups", rows: [
    row(1, {A: "Date", B: "Metric", C: "Value"}),
    row(2, {A: "2026-12-01", B: "Unique Group Members", C: 125}),
    row(3, {A: "2026-12-04", B: "group-attendance", C: 36}),
    row(4, {A: "2026-11-28", B: "Group Meeting Attendance", C: 0}),
  ]}]}, today);
  const {entries} = eligibleWorkbookObservations(imported, {metrics: BUILTIN_METRICS});
  assert.deepEqual(entries.map(({date, metricId, values}) => [date, metricId, values[0]]), [
    ["2026-11-28", "group-attendance", 0], ["2026-12-01", "group-members", 125], ["2026-12-04", "group-attendance", 36],
  ]);
});
