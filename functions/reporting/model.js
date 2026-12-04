/* eslint-disable require-jsdoc */

export const WHOLE_CHURCH_BOARD = "Whole Church";
export const FINANCE_BOARD = "Finance";
export const MAX_SAVE_ENTRIES = 200;

const worship = "Worship";
const children = "Children’s Ministry";
const baptisms = "Baptisms";

export const BUILTIN_METRICS = [
  {id: "first-service", name: "First Service Attendance", ministry: worship,
    cadence: "weekly", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, worship]},
  {id: "second-service", name: "Second Service Attendance", ministry: worship,
    cadence: "weekly", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, worship]},
  {id: "children", name: "Children’s Ministry Attendance", ministry: children,
    cadence: "weekly", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, children]},
  {id: "combined-worship", name: "Combined Worship Attendance",
    ministry: worship, cadence: "weekly", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, worship], derived: true},
  {id: "total-sunday", name: "Total Sunday Attendance", ministry: worship,
    cadence: "weekly", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, worship], derived: true},
  // Historical single-service reports can supply an aggregate without assigning
  // a made-up zero to the service that did not meet.
  {id: "archived-worship", name: "Reported worship total (historical)",
    ministry: "Historical attendance", cadence: "weekly", unit: "count",
    featured: false, boards: []},
  {id: "archived-sunday", name: "Reported Sunday total (historical)",
    ministry: "Historical attendance", cadence: "weekly", unit: "count",
    featured: false, boards: []},
  {id: "offering", name: "Weekly Offering", ministry: FINANCE_BOARD,
    cadence: "weekly", unit: "currency", featured: false,
    boards: [FINANCE_BOARD]},
  {id: "offering-ytd", name: "Offering YTD", ministry: FINANCE_BOARD,
    cadence: "weekly", unit: "currency", featured: true,
    boards: [WHOLE_CHURCH_BOARD, FINANCE_BOARD]},
  {id: "budget-ytd", name: "Budget YTD", ministry: FINANCE_BOARD,
    cadence: "weekly", unit: "currency", featured: true,
    boards: [WHOLE_CHURCH_BOARD, FINANCE_BOARD]},
  {id: "baptisms", name: "Baptisms YTD", ministry: baptisms,
    cadence: "annual", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, baptisms]},
];

export function isReportingDate(value) {
  if (typeof value !== "string" ||
      !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

export function isReportingSunday(date) {
  return isReportingDate(date) &&
    new Date(date + "T00:00:00.000Z").getUTCDay() === 0;
}

const builtInWeeklyIds = new Set(BUILTIN_METRICS
    .filter((metric) => metric.cadence === "weekly")
    .map((metric) => metric.id));

export function isMetricDate(metric, date) {
  if (!isReportingDate(date)) return false;
  if (!builtInWeeklyIds.has(metric.id) || isReportingSunday(date)) return true;
  // Don's closing report can record a final adjustment after the last Sunday.
  return date.endsWith("-12-31") &&
    ["offering-ytd", "budget-ytd"].includes(metric.id);
}

export function isMetricValue(metric, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (metric.unit === "count") return Number.isSafeInteger(value) && value >= 0;
  if (metric.unit === "percent") return value >= 0 && value <= 100;
  return metric.unit === "currency" &&
    Math.abs(value) <= Number.MAX_SAFE_INTEGER / 100 &&
    Number(value.toFixed(2)) === value;
}

export function isFinanceMetric(metric) {
  return metric.finance === true || metric.unit === "currency" ||
    [metric.ministry, ...metric.boards].some((tag) =>
      tag.toLowerCase() === FINANCE_BOARD.toLowerCase());
}

const attendanceInputs = new Set([
  "first-service", "second-service", "children", "archived-worship",
  "archived-sunday",
]);

export function deriveReportingObservations(observations) {
  const byDate = new Map();
  for (const row of observations) {
    if (!attendanceInputs.has(row.metricId)) continue;
    if (!byDate.has(row.date)) byDate.set(row.date, new Map());
    byDate.get(row.date).set(row.metricId, row);
  }

  const derived = [];
  for (const [date, rows] of byDate) {
    const first = rows.get("first-service");
    const second = rows.get("second-service");
    const children = rows.get("children");
    const worship = first && second ?
      {value: first.value + second.value, source: "Calculated"} :
      rows.get("archived-worship");
    const published = rows.get("archived-sunday");
    let total = published;
    if (worship && children && ((first && second) || !published)) {
      total = {value: worship.value + children.value, source: "Calculated"};
    }
    for (const [metricId, row] of [
      ["combined-worship", worship], ["total-sunday", total],
    ]) {
      if (row) {
        derived.push({metricId, date, value: row.value, source: row.source,
          revision: 0});
      }
    }
  }
  return derived;
}
