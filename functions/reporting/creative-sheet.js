/* eslint-disable require-jsdoc */

import {CREATIVE_COLUMN_METRICS, CREATIVE_METRICS} from "./creative-model.js";
import {isMetricValue, isReportingDate} from "./model.js";

export const CREATIVE_SHEET_NAME = "Monthly history";
const dayMs = 86_400_000;
export {currentReportingDate} from "./calendar.js";

// Keep the sheet contract explicit. Inserting, moving, or relabeling a
// column must never silently attribute its observations to another metric.
const headers = [
  "Month", "Website users", "Web sessions", "Central users", "Delivered ƒ",
  "Unique opens ƒ", "Open rate ƒ", "SMS opt-ins", "Keyword uses",
  "Top keywords by uses", "FB follows", "FB interactions", "FB views",
  "FB engagement ƒ", "IG follows", "IG interactions", "IG views",
  "IG engagement ƒ", "YT views", "YT likes", "YT shares", "YT comments",
  "YT interactions ƒ", "YT engagement ƒ", "YT gained", "YT lost", "YT net",
  "Website views", "Central views", "TikTok views", "TikTok likes",
  "TikTok comments", "TikTok shares", "TikTok engagement ƒ",
  "TikTok new followers", "TikTok net followers",
];
export const CREATIVE_SHEET_COLUMNS = Array.from(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
).concat(Array.from("ABCDEFGHIJ", (letter) => "A" + letter));

const metricById = new Map(CREATIVE_METRICS.map((metric) =>
  [metric.id, metric]));
const rawColumns = Object.entries(CREATIVE_COLUMN_METRICS)
    .map(([column, id]) => [column, metricById.get(id)])
    .filter(([, metric]) => !metric.derived);

export function workbookDate(value, date1904 = false) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const days = Math.floor(value);
    if (days < (date1904 ? 0 : 1) || (!date1904 && days === 60) ||
        days > 2_958_465) return undefined;
    const epoch = date1904 ? Date.UTC(1904, 0, 1) :
      Date.UTC(1899, 11, days < 60 ? 31 : 30);
    const iso = new Date(epoch + days * dayMs).toISOString().slice(0, 10);
    return isReportingDate(iso) ? iso : undefined;
  }
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  const iso = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}.*)?$/.exec(text)?.[1];
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const date = iso ?? (us &&
    `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`);
  return isReportingDate(date) ? date : undefined;
}

function normalizeHeader(label) {
  return typeof label === "string" ?
    label.trim().replace(/\s+/g, " ").toLowerCase() : "";
}

export function readCreativeHistoryRows(rows, {today, date1904 = false}) {
  if (!isReportingDate(today)) {
    throw new Error("A valid reporting date is required.");
  }
  const header = rows.find(({number}) => number === 4)?.cells;
  for (const [index, column] of CREATIVE_SHEET_COLUMNS.entries()) {
    if (normalizeHeader(header?.[column]) !== normalizeHeader(headers[index])) {
      throw new Error(`Expected “${headers[index]}” in ` +
        `${CREATIVE_SHEET_NAME}!${column}4. Check the tracker headings.`);
    }
  }
  const dated = [];
  let invalid = 0;
  for (const {number, cells, percentColumns} of rows) {
    if (number <= 4) continue;
    const inputs = rawColumns.filter(([column]) => cells[column] != null &&
      cells[column] !== "");
    if (!inputs.length) continue;
    const date = workbookDate(cells.A, date1904);
    if (!date) {
      invalid++;
      continue;
    }
    if (date.slice(0, 7) >= today.slice(0, 7)) continue;
    const monthEnd = new Date(Date.UTC(Number(date.slice(0, 4)),
        Number(date.slice(5, 7)), 0)).toISOString().slice(0, 10);
    if (!date.endsWith("-01") && date !== monthEnd) {
      invalid++;
      continue;
    }
    for (const [column, metric] of inputs) {
      const value = cells[column];
      if (!isMetricValue(metric, value) || percentColumns?.includes(column)) {
        invalid++;
        continue;
      }
      dated.push({metricId: metric.id, date: monthEnd, value});
    }
  }
  return {dated, invalid};
}
