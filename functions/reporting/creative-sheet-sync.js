/* eslint-disable require-jsdoc */

import {CREATIVE_SHEET_COLUMNS, CREATIVE_SHEET_NAME, currentReportingDate,
  readCreativeHistoryRows} from "./creative-sheet.js";

const lastRow = 500;
const range = `'${CREATIVE_SHEET_NAME}'!A4:AJ${lastRow}`;

export async function syncCreativeSheet({spreadsheetId, getAccessToken,
  saveSnapshot, now = new Date(), fetchImpl = fetch} = {}) {
  const id = String(spreadsheetId ?? "").trim();
  if (!id) return {status: "disabled"};
  if (!/^[\w-]{1,256}$/.test(id)) {
    throw new Error("Configure the Creative tracker spreadsheet ID.");
  }
  const token = await getAccessToken();
  if (typeof token !== "string" || !token.trim()) {
    throw new Error("Google Sheets read access is unavailable.");
  }

  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${encodeURIComponent(range)}`);
  url.search = new URLSearchParams({valueRenderOption: "UNFORMATTED_VALUE",
    dateTimeRenderOption: "SERIAL_NUMBER", majorDimension: "ROWS"}).toString();
  const response = await fetchImpl(url, {method: "GET", redirect: "error",
    signal: AbortSignal.timeout(30_000),
    headers: {Authorization: `Bearer ${token}`}});
  if (!response.ok) {
    throw new Error(`Creative tracker read failed (HTTP ${response.status}).`);
  }
  const sheet = await response.json();
  // Sheets may shorten the requested range to fit the tab's row limit.
  const returned = /^(?:'Monthly history'|Monthly history)!A4:AJ(\d+)$/
      .exec(sheet?.range);
  const endRow = Number(returned?.[1]);
  if (!returned || endRow < 4 || endRow > lastRow ||
      sheet.majorDimension !== "ROWS" || !Array.isArray(sheet.values) ||
      sheet.values.length > endRow - 3) {
    throw new Error("Google Sheets returned an unexpected tracker range.");
  }

  const rows = sheet.values.map((values, index) => {
    if (!Array.isArray(values) ||
        values.length > CREATIVE_SHEET_COLUMNS.length) {
      throw new Error("Google Sheets returned an invalid tracker row.");
    }
    const cells = Object.fromEntries(values.map((value, i) =>
      [CREATIVE_SHEET_COLUMNS[i], value]));
    return {number: 4 + index, cells};
  });
  const today = currentReportingDate(now);
  const {dated, invalid} = readCreativeHistoryRows(rows, {today});

  // Revisit the two most recently closed months for late corrections.
  // Excel's explicit import preview can backfill the full history.
  const earliest = new Date(Date.UTC(Number(today.slice(0, 4)),
      Number(today.slice(5, 7)) - 3, 1)).toISOString().slice(0, 10);
  const snapshots = new Map();
  for (const {date, metricId, value} of dated) {
    if (date < earliest) continue;
    if (!snapshots.has(date)) snapshots.set(date, {});
    const values = snapshots.get(date);
    if (Object.hasOwn(values, metricId) && values[metricId] !== value) {
      throw new Error(
          `The tracker has conflicting values for ${metricId} on ${date}.`,
      );
    }
    values[metricId] = value;
  }

  let valueCount = 0;
  for (const date of [...snapshots.keys()].sort()) {
    const values = snapshots.get(date);
    await saveSnapshot({date, values});
    valueCount += Object.keys(values).length;
  }
  return {status: "synced", months: snapshots.size,
    values: valueCount, invalid};
}
