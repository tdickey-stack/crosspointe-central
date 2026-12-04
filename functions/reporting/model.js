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

const builtInWeeklyIds = new Set(BUILTIN_METRICS.filter((metric) =>
  metric.cadence === "weekly").map((metric) => metric.id));

export function isMetricDate(metric, date) {
  return builtInWeeklyIds.has(metric.id) ?
    isReportingSunday(date) : isReportingDate(date);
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

const worshipInputs = ["first-service", "second-service"];
const attendanceInputs = [...worshipInputs, "children"];
const attendanceCalculations = [
  {id: "combined-worship", inputs: worshipInputs},
  {id: "total-sunday", inputs: attendanceInputs},
];

export function deriveReportingObservations(observations) {
  const byDate = new Map();
  for (const row of observations) {
    if (!attendanceInputs.includes(row.metricId)) continue;
    if (!byDate.has(row.date)) byDate.set(row.date, new Map());
    byDate.get(row.date).set(row.metricId, row.value);
  }

  const derived = [];
  for (const [date, values] of byDate) {
    for (const {id, inputs} of attendanceCalculations) {
      if (!inputs.every((metricId) => values.has(metricId))) continue;
      const value = inputs.reduce((sum, id) => sum + values.get(id), 0);
      derived.push({metricId: id, date, value, source: "Calculated",
        revision: 0});
    }
  }
  return derived;
}
