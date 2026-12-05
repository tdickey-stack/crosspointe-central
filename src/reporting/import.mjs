import {Inflate} from "fflate";
import {isCreativeMetricId} from "../../functions/reporting/creative-model.js";
import {
  BUILTIN_METRICS,
  isFinanceMetric,
  isMetricDate,
  isMetricValue,
  isReportingSunday,
  reportingMetricAliases,
} from "../../functions/reporting/model.js";

import {
  CREATIVE_SHEET_COLUMNS,
  CREATIVE_SHEET_NAME,
  currentReportingDate,
  readCreativeHistoryRows,
  workbookDate,
} from "../../functions/reporting/creative-sheet.js";

export {currentReportingDate, workbookDate};

export const MAX_WORKBOOK_BYTES = 20 * 1024 * 1024;
const MAX_XML_BYTES = 12 * 1024 * 1024;
const MAX_TOTAL_XML_BYTES = 24 * 1024 * 1024;
const MAX_ARCHIVE_FILES = 4096;
const MAX_WORKSHEET_ROWS = 20_000;
const INFLATE_CHUNK_BYTES = 4096;
const WORKBOOK_PATH = "xl/workbook.xml";
const RELATIONSHIPS_PATH = "xl/_rels/workbook.xml.rels";
const STRINGS_PATH = "xl/sharedStrings.xml";
const STYLES_PATH = "xl/styles.xml";
const WORKSHEETS_PATH = /^xl\/worksheets\/[a-z0-9_.-]+\.xml$/i;
const UTF8 = new TextDecoder("utf-8", {fatal: true});
const DAY_MS = 86_400_000;
const LEGACY_COLUMNS = CREATIVE_SHEET_COLUMNS.slice(0, 26);

const snapshotColumns = [
  ["C", "budget-ytd"],
  ["F", "offering-ytd"],
];

const normalText = (value) => typeof value === "string"
  ? value.trim().replace(/\s+/g, " ").toLowerCase()
  : "";
const financialMetricIdsByName = new Map(BUILTIN_METRICS.filter(isFinanceMetric)
  .flatMap((metric) => [metric.id, metric.name, ...reportingMetricAliases(metric)]
    .map((name) => [normalText(name), metric.id])));
const present = (value) => value !== undefined && value !== null && value !== "";
const observationKey = ({metricId, date}) => `${date}/${metricId}`;

function zipDirectory(view) {
  // Sheet XML can use ordinary ZIP records. ZIP64 and split archives are
  // unnecessary within the workbook size limit.
  for (let end = view.byteLength - 22; end >= Math.max(0, view.byteLength - 65_557); end -= 1) {
    if (view.getUint32(end, true) !== 0x06054b50 ||
        end + 22 + view.getUint16(end + 20, true) !== view.byteLength) continue;
    const count = view.getUint16(end + 10, true);
    const start = view.getUint32(end + 16, true);
    const length = view.getUint32(end + 12, true);
    if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) ||
        view.getUint16(end + 8, true) !== count || start + length !== end) break;
    if (count > MAX_ARCHIVE_FILES) throw new Error("This Excel workbook contains too many files.");
    return {count, start, end};
  }
  throw new Error("Choose a valid .xlsx or .xlsm Excel workbook.");
}

function inflateXml(raw, expectedSize) {
  const output = new Uint8Array(expectedSize);
  let written = 0;
  const inflate = new Inflate((chunk) => {
    if (written + chunk.length > expectedSize) throw new Error("The workbook’s worksheet data is damaged.");
    output.set(chunk, written);
    written += chunk.length;
  });
  for (let offset = 0; offset < raw.length; offset += INFLATE_CHUNK_BYTES) {
    const next = Math.min(raw.length, offset + INFLATE_CHUNK_BYTES);
    inflate.push(raw.subarray(offset, next), next === raw.length);
  }
  if (written !== expectedSize) throw new Error("The workbook’s worksheet data is damaged.");
  return output;
}

function workbookXml(bytes) {
  if (bytes.byteLength > MAX_WORKBOOK_BYTES) throw new Error("Choose an Excel workbook under 20 MB.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const {count, start, end} = zipDirectory(view);
  const xml = new Map();
  let totalBytes = 0;
  let offset = start;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("The workbook’s file list is damaged.");
    }
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const next = offset + 46 + nameLength + extraLength + commentLength;
    if (next > end) throw new Error("The workbook’s file list is damaged.");
    const name = UTF8.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    if ([WORKBOOK_PATH, RELATIONSHIPS_PATH, STRINGS_PATH, STYLES_PATH].includes(name) || WORKSHEETS_PATH.test(name)) {
      const flags = view.getUint16(offset + 8, true);
      const compression = view.getUint16(offset + 10, true);
      const size = view.getUint32(offset + 20, true);
      const originalSize = view.getUint32(offset + 24, true);
      const localHeader = view.getUint32(offset + 42, true);
      if (xml.has(name) || flags & 1 || localHeader + 30 > start ||
          view.getUint32(localHeader, true) !== 0x04034b50) {
        throw new Error("The workbook’s worksheet files could not be opened.");
      }
      const compressedStart = localHeader + 30 + view.getUint16(localHeader + 26, true)
        + view.getUint16(localHeader + 28, true);
      if (compressedStart + size > start || ![0, 8].includes(compression)) {
        throw new Error("The workbook’s worksheet files could not be opened.");
      }
      totalBytes += Math.max(size, originalSize);
      if (originalSize > MAX_XML_BYTES || totalBytes > MAX_TOTAL_XML_BYTES) {
        throw new Error("This workbook contains too much worksheet data. Try a workbook with fewer sheets.");
      }
      const raw = bytes.subarray(compressedStart, compressedStart + size);
      const data = compression === 0 ? raw : inflateXml(raw, originalSize);
      if (data.byteLength !== originalSize) throw new Error("The workbook’s worksheet data is damaged.");
      xml.set(name, data);
    }
    offset = next;
  }
  if (offset !== end || !xml.has(WORKBOOK_PATH) || !xml.has(RELATIONSHIPS_PATH)) {
    throw new Error("Choose a valid .xlsx or .xlsm Excel workbook.");
  }
  return xml;
}

function xmlRoot(bytes, expectedTag) {
  let decoder = UTF8;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) decoder = new TextDecoder("utf-16le", {fatal: true});
  if (bytes[0] === 0xfe && bytes[1] === 0xff) decoder = new TextDecoder("utf-16be", {fatal: true});
  const xml = decoder.decode(bytes);
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml)) throw new Error("This workbook contains unsupported XML declarations.");
  const root = new DOMParser().parseFromString(xml, "application/xml").documentElement;
  if (root.localName !== expectedTag) throw new Error("One of the workbook’s worksheet files is damaged.");
  return root;
}

const childrenNamed = (node, name) => Array.from(node?.children ?? []).filter((child) => child.localName === name);
const childNamed = (node, name) => childrenNamed(node, name)[0];

function workbookString(node) {
  const direct = childNamed(node, "t");
  if (direct) return direct.textContent;
  return childrenNamed(node, "r").map((run) => childNamed(run, "t")?.textContent ?? "").join("");
}

function cellValue(cell, strings) {
  const type = cell.getAttribute("t");
  const raw = childNamed(cell, "v")?.textContent;
  if (type === "inlineStr") return workbookString(childNamed(cell, "is"));
  if (type === "s") return /^(0|[1-9]\d*)$/.test(raw ?? "") ? strings[Number(raw)] : undefined;
  if (type === "str" || type === "d") return raw?.trim() || undefined;
  if (type === "e" || type === "b" || !raw?.trim()) return undefined;
  const number = Number(raw);
  return Number.isFinite(number) ? number : undefined;
}

export function isPercentNumberFormat(id, code) {
  return id === 9 || id === 10 || !!code?.replace(/"[^"]*"|\\.|_.|\*.|\[[^\]]*\]/g, "").includes("%");
}

function percentageStyles(root) {
  const formats = new Map(childrenNamed(childNamed(root, "numFmts"), "numFmt")
    .map((format) => [Number(format.getAttribute("numFmtId")), format.getAttribute("formatCode")]));
  const styles = new Set();
  childrenNamed(childNamed(root, "cellXfs"), "xf").forEach((format, index) => {
    const id = Number(format.getAttribute("numFmtId"));
    if (isPercentNumberFormat(id, formats.get(id))) styles.add(index);
  });
  return styles;
}

function worksheetRows(root, strings, percentStyles, columns) {
  const rows = [];
  let number = 0;
  const rowNodes = childNamed(root, "sheetData")?.children ?? [];
  if (rowNodes.length > MAX_WORKSHEET_ROWS) throw new Error("This workbook contains too many rows in one worksheet.");
  for (const row of rowNodes) {
    if (row.localName !== "row") continue;
    number = Number(row.getAttribute("r")) || number + 1;
    const cells = {};
    const percentColumns = [];
    let nextColumnIndex = 0;
    for (const cell of row.children) {
      if (cell.localName !== "c") continue;
      const reference = cell.getAttribute("r");
      const column = reference
        ? /^([A-Z]+)\d+$/.exec(reference)?.[1]
        : columns[nextColumnIndex];
      const index = columns.indexOf(column);
      nextColumnIndex = index < 0 ? columns.length : index + 1;
      if (index < 0) continue;
      const value = cellValue(cell, strings);
      if (!present(value)) continue;
      cells[column] = value;
      if (typeof value === "number" && percentStyles.has(Number(cell.getAttribute("s")))) percentColumns.push(column);
    }
    if (Object.keys(cells).length > 0) rows.push({number, cells, percentColumns});
  }
  return rows;
}

function relationshipTarget(value) {
  // Resolve workbook-relative package paths without loading external targets.
  const base = new URL("https://workbook.invalid/" + WORKBOOK_PATH);
  try {
    const url = new URL(value, base);
    const path = decodeURIComponent(url.pathname.slice(1));
    if (url.origin === base.origin && !url.search && !url.hash && WORKSHEETS_PATH.test(path)) return path;
  } catch {
    return undefined;
  }
}

export function readReportingWorkbook(input) {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input);
  const xml = workbookXml(data);
  const workbook = xmlRoot(xml.get(WORKBOOK_PATH), "workbook");
  const relationships = xmlRoot(xml.get(RELATIONSHIPS_PATH), "Relationships");
  const stringBytes = xml.get(STRINGS_PATH);
  const strings = stringBytes
    ? childrenNamed(xmlRoot(stringBytes, "sst"), "si").map(workbookString)
    : [];
  const styleBytes = xml.get(STYLES_PATH);
  const percentStyles = styleBytes ? percentageStyles(xmlRoot(styleBytes, "styleSheet")) : new Set();

  const paths = new Map(childrenNamed(relationships, "Relationship")
    .filter((rel) => rel.getAttribute("Type")?.endsWith("/worksheet") && rel.getAttribute("TargetMode") !== "External")
    .map((rel) => [rel.getAttribute("Id"), relationshipTarget(rel.getAttribute("Target"))]));
  const sheets = childrenNamed(childNamed(workbook, "sheets"), "sheet").flatMap((sheet) => {
    const relationshipId = Array.from(sheet.attributes).find((attribute) => attribute.localName === "id")?.value;
    const path = paths.get(relationshipId);
    if (!path) return [];
    const sheetData = xml.get(path);
    if (!sheetData) throw new Error("A worksheet is missing from this workbook.");
    const name = sheet.getAttribute("name") || "Worksheet";
    const columns = name === CREATIVE_SHEET_NAME ? CREATIVE_SHEET_COLUMNS : LEGACY_COLUMNS;
    return [{name, rows: worksheetRows(xmlRoot(sheetData, "worksheet"), strings, percentStyles, columns)}];
  });
  const epoch = childNamed(workbook, "workbookPr")?.getAttribute("date1904");
  return {sheets, date1904: epoch === "1" || epoch === "true"};
}

function minuteOfDay(value) {
  if (typeof value === "number" && value >= 0 && value < 1) return Math.round(value * 1440);
  const match = /^(\d{1,2}):(\d{2})(?::00)?\s*(am|pm)?$/.exec(normalText(value));
  if (!match) return undefined;
  const hour = Number(match[1]);
  const effectiveHour = match[3] ? hour % 12 + (match[3] === "pm" ? 12 : 0) : hour;
  return effectiveHour * 60 + Number(match[2]);
}

function historicalAttendanceColumns(heading, labels) {
  if (minuteOfDay(heading.J) !== 540 || normalText(labels.J) !== "seats") return undefined;
  if (minuteOfDay(heading.K) === 630 && normalText(labels.K) === "seats" && normalText(heading.L) === "children") {
    return [["J", "first-service"], ["K", "second-service"], ["L", "children"]];
  }
  if (minuteOfDay(heading.K) === 540 && minuteOfDay(heading.L) === 630 && minuteOfDay(heading.M) === 630 &&
      normalText(labels.K) === "views" && normalText(labels.L) === "seats" && normalText(labels.M) === "views" &&
      normalText(heading.N) === "children") {
    return [["J", "first-service"], ["L", "second-service"], ["N", "children"]];
  }
}

function historicalDateRows(rows, attendance, year, date1904, result) {
  const records = rows.filter(({number}) => number >= 3).map(({cells}) => ({
    cells,
    date: workbookDate(cells.A, date1904),
    hasInputs: present(cells.D) || attendance.some(([column]) => present(cells[column])),
  })).filter(({cells, hasInputs}) => present(cells.A) || hasInputs || snapshotColumns.some(([column]) => present(cells[column])));
  const last = records.at(-1);
  // Some new-year workbooks retain an unused copy of the prior closing row.
  if (last?.date === `${Number(year) - 1}-12-31` && !last.hasInputs &&
      normalText(last.cells.B) === "n/a" && normalText(last.cells.C) === "n/a") records.pop();

  if (!records.some(({date}) => date && date.slice(0, 4) !== year)) return records;
  const corrected = records.map(({date}) => date && year + date.slice(4));
  const verified = records.length >= 3 && records.every(({cells, date}, index) => {
    const sunday = corrected[index];
    const followsPrevious = index === 0 || (date > records[index - 1].date &&
      Date.parse(sunday) - Date.parse(corrected[index - 1]) === 7 * DAY_MS);
    return typeof cells.A === "number" && date && date.slice(0, 4) < year &&
      !isReportingSunday(date) && isReportingSunday(sunday) && followsPrevious;
  });
  if (!verified) {
    throw new Error(`The worksheet dates do not establish a weekly Sunday sequence for budget year ${year}. Check the dates in column A before importing.`);
  }
  if (!result.correctedYears.includes(year)) result.correctedYears.push(year);
  return records.map((record, index) => ({...record, date: corrected[index]}));
}

function addHistoryValues(result, date, cells, columns) {
  for (const [column, metricId] of columns) {
    if (present(cells[column])) result.dated.push({date, metricId, value: cells[column]});
  }
}

function unavailableAttendance(value) {
  return !present(value) || ["n/a", "#n/a"].includes(normalText(value));
}

function readHistoryRows(rows, attendance, year, date1904, today, result) {
  const records = historicalDateRows(rows, attendance, year, date1904, result);
  for (const record of records) {
    const {date, cells, hasInputs} = record;
    if (!hasInputs || date > today) continue;
    if (!isReportingSunday(date)) {
      const closingAdjustment = date === `${year}-12-31` && records.at(-1) === record &&
        typeof cells.D === "number" && attendance.every(([column]) => unavailableAttendance(cells[column]));
      if (closingAdjustment) {
        const availableSnapshots = snapshotColumns.filter(([column]) => typeof cells[column] === "number");
        addHistoryValues(result, date, cells, availableSnapshots);
      } else {
        result.invalid += 1;
      }
      continue;
    }
    addHistoryValues(result, date, cells, [["D", "offering"]]);
    if (typeof cells.D === "number") addHistoryValues(result, date, cells, snapshotColumns);
    if (Object.values(cells).some((value) => /^no services\b/.test(normalText(value)))) {
      if (attendance.some(([column]) => typeof cells[column] === "number" && cells[column] !== 0)) result.invalid += 1;
    } else {
      addHistoryValues(result, date, cells, attendance);
    }
  }
}

function readWeeklyRows(rows, result) {
  const childHeader = rows.find(({cells}) => ["nursery", "preschool", "elementary", "adults"]
    .every((label, index) => normalText(cells["BCDE"[index]]) === label));
  for (const {number, cells} of rows) {
    if (number <= 1) continue;
    if (childHeader && number >= childHeader.number) break;
    const minutes = minuteOfDay(cells.A);
    if (minutes === 540 && present(cells.F)) result.weekly.push({metricId: "first-service", value: cells.F});
    if (minutes === 630 && present(cells.F)) result.weekly.push({metricId: "second-service", value: cells.F});
  }
  if (childHeader) {
    const childRow = rows.find(({number, cells}) => number === childHeader.number + 1 && normalText(cells.A) === "children");
    const counts = ["B", "C", "D", "E"].map((column) => childRow?.cells[column]);
    if (counts.every((count) => Number.isSafeInteger(count) && count >= 0)) {
      result.weekly.push({metricId: "children", value: counts.reduce((sum, count) => sum + count, 0)});
    } else if (counts.some(present)) {
      result.invalid += 1;
    }
  }
}

function excelSource(value) {
  if (value == null || (typeof value === "string" && !value.trim())) return "excel";
  if (typeof value !== "string" || /\p{Cc}/u.test(value)) return undefined;
  const source = "Excel · " + value.normalize("NFKC").trim().replace(/\s+/g, " ");
  return source.length <= 240 ? source : undefined;
}

function readMetricRows(rows, columns, date1904, today, result) {
  for (const {number, cells, percentColumns} of rows) {
    if (number <= 1 || !present(cells[columns.value])) continue;
    const date = workbookDate(cells[columns.date], date1904);
    if (date > today) continue;
    const metricName = normalText(cells[columns.metric]);
    const source = excelSource(cells[columns.source]);
    if (!date || !metricName || !source) {
      result.invalid += 1;
      continue;
    }
    result.dated.push({date, metricName, source, value: cells[columns.value], percentFormatted: percentColumns?.includes(columns.value)});
  }
}

export function extractWorkbookObservations(workbook, today = currentReportingDate()) {
  const result = {dated: [], weekly: [], invalid: 0, recognized: 0, correctedYears: [], today};
  for (const {name, rows} of workbook.sheets) {
    const heading = rows.find(({number}) => number === 1)?.cells ?? {};
    const labels = rows.find(({number}) => number === 2)?.cells ?? {};
    const fields = Object.fromEntries(Object.entries(heading).map(([column, value]) => [normalText(value), column]));
    if (normalText(heading.A).startsWith("budget year") && normalText(heading.D) === "offering" &&
        normalText(labels.A) === "date" && normalText(labels.D) === "week" &&
        normalText(labels.C) === "ytd" && normalText(labels.F) === "ytd") {
      const year = /^budget year ([1-9]\d{3})$/.exec(normalText(heading.A))?.[1];
      if (!year) throw new Error("Enter the four-digit budget year in cell A1 before importing this worksheet.");
      const attendance = historicalAttendanceColumns(heading, labels);
      if (!attendance) throw new Error(`Check the service seat and children column headings on the budget year ${year} worksheet.`);
      readHistoryRows(rows, attendance, year, workbook.date1904, today, result);
    } else if (["seats", "lobby", "techs", "total"].every((label, index) => normalText(heading["BCDF"[index]]) === label)) {
      readWeeklyRows(rows, result);
    } else if (fields.date && fields.metric && fields.value) {
      readMetricRows(rows, fields, workbook.date1904, today, result);
    } else if (name === CREATIVE_SHEET_NAME) {
      const creative = readCreativeHistoryRows(rows, {date1904: workbook.date1904, today});
      for (const entry of creative.dated) result.dated.push(entry);
      result.invalid += creative.invalid;
    } else {
      continue;
    }
    result.recognized += 1;
  }
  return result;
}

function numericValue(value, unit, percentFormatted) {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (percentFormatted) return unit === "percent" ? Number((value * 100).toPrecision(15)) : undefined;
  // Excel can cache values a fraction of a cent away from the displayed amount.
  if (unit === "currency") return Number(value.toFixed(2));
  return value === 0 ? 0 : value;
}

export function eligibleWorkbookObservations(imported, {metrics, financeEdit, weeklyDate}) {
  const byId = new Map(metrics.map((metric) => [metric.id, metric]));
  const byName = new Map();
  for (const metric of metrics) {
    for (const key of new Set([metric.name, ...reportingMetricAliases(metric)].map(normalText))) {
      byName.set(key, byName.has(key) ? undefined : metric);
    }
  }
  const candidates = [...imported.dated];
  if (isReportingSunday(weeklyDate)) {
    candidates.push(...imported.weekly.map((row) => ({...row, date: weeklyDate})));
  }
  const entries = new Map();
  let invalid = imported.invalid;
  let unavailable = 0;
  let openMonth = 0;
  for (const candidate of candidates) {
    // The staff catalog can omit financial metrics. Their names must still
    // resolve only to the built-in metric, even when a custom name matches.
    const {metricName} = candidate;
    const metricId = candidate.metricId ?? financialMetricIdsByName.get(normalText(metricName));
    const metric = metricId ? byId.get(metricId) :
      byId.get(metricName) ?? byName.get(metricName);
    if (!metric || metric.derived || (!financeEdit && isFinanceMetric(metric))) {
      unavailable += 1;
      continue;
    }
    if (isCreativeMetricId(metric.id) && imported.today && candidate.date.slice(0, 7) >= imported.today.slice(0, 7)) {
      openMonth += 1;
      continue;
    }
    const value = numericValue(candidate.value, metric.unit, candidate.percentFormatted);
    if (!isMetricDate(metric, candidate.date) || !isMetricValue(metric, value)) {
      invalid += 1;
      continue;
    }
    const entry = {metricId: metric.id, date: candidate.date, metric, values: [value], sources: []};
    const key = observationKey(entry);
    const previous = entries.get(key);
    if (!previous) entries.set(key, entry);
    else if (!previous.values.includes(value)) previous.values.push(value);
    const sources = (previous ?? entry).sources;
    if (candidate.source && candidate.source !== "excel" && !sources.includes(candidate.source)) sources.push(candidate.source);
  }
  return {
    entries: Array.from(entries.values()).sort((a, b) => a.date.localeCompare(b.date) || a.metric.name.localeCompare(b.metric.name)),
    invalid,
    unavailable,
    openMonth,
  };
}

export function workbookImportDiff(entries, observations) {
  const saved = new Map(observations.map((row) => [observationKey(row), row]));
  return entries.map(({metric, values, sources = [], ...entry}) => {
    const key = observationKey(entry);
    const previous = saved.get(key);
    const value = values[0];
    const expectedRevision = previous?.revision ?? 0;
    const action = values.length > 1 || sources.length > 1 ? "ambiguous" : !previous ? "add" : previous.value === value ? "same" : "replace";
    return {
      key,
      metric,
      values,
      sources,
      previous,
      action,
      approvalKey: JSON.stringify([key, expectedRevision, previous?.value, value]),
      entry: {...entry, value, source: sources[0] ?? "excel", expectedRevision},
    };
  });
}
