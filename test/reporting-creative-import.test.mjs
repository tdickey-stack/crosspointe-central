import assert from "node:assert/strict";
import {test} from "node:test";
import {createRequire} from "node:module";
import {zipSync, strToU8} from "fflate";
import {syncCreativeSheet} from "../functions/reporting/creative-sheet-sync.js";
import {BUILTIN_METRICS} from "../functions/reporting/model.js";
import {eligibleWorkbookObservations, extractWorkbookObservations, readReportingWorkbook,
  workbookImportDiff} from "../src/reporting/import.mjs";

// This fixture describes the source workbook independently of the parser.
const headers = [
  "Month", "Website users", "Web sessions", "Central users", "Delivered ƒ",
  "Unique opens ƒ", "Open rate ƒ", "SMS opt-ins", "Keyword uses", "Top keywords by uses",
  "FB follows", "FB interactions", "FB views", "FB engagement ƒ", "IG follows",
  "IG interactions", "IG views", "IG engagement ƒ", "YT views", "YT likes",
  "YT shares", "YT comments", "YT interactions ƒ", "YT engagement ƒ", "YT gained",
  "YT lost", "YT net", "Website views", "Central views", "TikTok views", "TikTok likes",
  "TikTok comments", "TikTok shares", "TikTok engagement ƒ", "TikTok new followers",
  "TikTok net followers",
];
const columns = "A B C D E F G H I J K L M N O P Q R S T U V W X Y Z AA AB AC AD AE AF AG AH AI AJ".split(" ");
const heading = Object.fromEntries(headers.map((label, index) => [columns[index], label]));
const row = (number, cells) => ({number, cells});
const serial = (date, epoch = "1899-12-30") => (Date.parse(date) - Date.parse(epoch)) / 86_400_000;
const now = new Date("2026-12-04T14:00:00Z");
const asCells = (cells) => columns.map((column) => cells[column] ?? "");
const baseData = {A: serial("2026-11-01"), B: 102, C: "#REF!", D: -1, E: 0, F: "", G: 0.4,
  J: "Text keyword breakdown", N: 0.1, R: 0.2, W: 800, X: 0.3, AA: -2, AB: 499,
  AC: 235, AD: 78, AE: "", AF: null, AG: 0, AH: 0.8, AI: 2, AJ: -1};
const expected = {
  "creative-web-users": 102, "creative-newsletter-delivered": 0, "creative-yt-net": -2,
  "creative-web-views": 499, "creative-central-views": 235, "creative-tiktok-views": 78,
  "creative-tiktok-shares": 0, "creative-tiktok-new": 2, "creative-tiktok-net": -1,
};
function mockSheet(values, {range = "'Monthly history'!A4:AJ500", ...options} = {}) {
  return async (url, request) => {
    assert.equal(url.origin, "https://sheets.googleapis.com");
    assert.equal(decodeURIComponent(url.pathname),
        "/v4/spreadsheets/Creative123_/values/'Monthly history'!A4:AJ500");
    assert.deepEqual(Object.fromEntries(url.searchParams), {valueRenderOption: "UNFORMATTED_VALUE",
      dateTimeRenderOption: "SERIAL_NUMBER", majorDimension: "ROWS"});
    assert.equal(request.method, "GET");
    assert.equal(request.headers.Authorization, "Bearer sheets-read");
    return Response.json({range, majorDimension: "ROWS", values, ...options});
  };
}
function runSync(fetchImpl, saveSnapshot = assert.fail, options = {}) {
  return syncCreativeSheet({spreadsheetId: "Creative123_", getAccessToken: async () => "sheets-read",
    now, fetchImpl, saveSnapshot, ...options});
}
function workbook(rows, options = {}) {
  return {sheets: [{name: "Monthly history", rows: [row(4, heading), ...rows]}], ...options};
}

test("Creative Excel import maps closed months, honors signed net growth, and protects saved values in preview", () => {
  const source = workbook([
    row(5, baseData), row(6, {A: "2026-12-01", B: 42}), row(7, {A: "2027-02-01", E: 0}),
    row(8, {B: 30}), row(9, {A: "2026-10-01", W: 0}), row(10, {A: "2026-10-15", B: 27}),
  ]);
  const result = extractWorkbookObservations(source, "2026-12-04");
  assert.equal(result.recognized, 1);
  assert.equal(result.invalid, 4);
  const {entries} = eligibleWorkbookObservations(result, {metrics: BUILTIN_METRICS});
  assert.deepEqual(Object.fromEntries(entries.map(({metricId, values}) => [metricId, values[0]])), expected);
  assert.ok(entries.every(({date}) => date === "2026-11-30"));
  const saved = {metricId: "creative-web-users", date: "2026-11-30", value: 140, source: "manual", revision: 8};
  const conflict = workbookImportDiff(entries, [saved]).find(({entry}) => entry.metricId === saved.metricId);
  assert.equal(conflict.action, "replace");
  assert.equal(conflict.entry.expectedRevision, 8);
  assert.equal(conflict.entry.source, "excel");
  assert.equal(conflict.previous.value, 140);
});

test("Creative Excel import validates all row four headings and requires the named tab", () => {
  const changed = {...heading, C: "Sessions elsewhere"};
  assert.throws(() => extractWorkbookObservations({sheets: [
    {name: "Monthly history", rows: [row(4, changed), row(5, baseData)]},
  ]}, "2026-12-04"), /Web sessions.*C4/);
  assert.throws(() => extractWorkbookObservations({sheets: [
    {name: "Monthly history", rows: [row(3, heading)]},
  ]}, "2026-12-04"), /Month.*A4/);
  assert.equal(extractWorkbookObservations({sheets: [{name: "Dashboard",
    rows: [row(4, heading), row(5, baseData)]}]}, "2026-12-04").recognized, 0);
  const result = extractWorkbookObservations(workbook([
    row(5, {A: serial("2024-02-01", "1904-01-01"), AJ: -5}),
    row(6, {A: "2024-01-31", AJ: 0}),
  ], {date1904: true}), "2024-03-01");
  assert.deepEqual(result.dated.map(({date, value}) => [date, value]),
      [["2024-02-29", -5], ["2024-01-31", 0]]);
});

test("read-only sync emits only the two most recently closed months and skips empty or calculated inputs", async () => {
  const saves = [];
  const result = await runSync(mockSheet([headers, asCells(baseData), asCells({A: "2026-10-01", H: 0}),
    asCells({A: "2026-09-01", B: 1}), asCells({A: "2026-12-01", AB: 9}),
    asCells({A: "2027-02-01", AB: 4}), asCells({J: "notes"}), asCells({B: 0}),
    asCells({A: "2026-11-01", B: 102})]), (snapshot) => saves.push(snapshot));
  assert.deepEqual(saves, [
    {date: "2026-10-31", values: {"creative-sms-opt-ins": 0}},
    {date: "2026-11-30", values: expected},
  ]);
  assert.deepEqual(result, {status: "synced", months: 2, values: 10, invalid: 3});
  const boundary = [];
  await runSync(mockSheet([headers, asCells({A: "2026-10-01", H: 0}), asCells({A: "2026-11-01", H: 1})]),
      (snapshot) => boundary.push(snapshot), {now: new Date("2026-12-01T01:00:00Z")});
  assert.deepEqual(boundary.map(({date}) => date), ["2026-10-31"]);
});

test("sync makes no writes for mismatched columns, range, API failure, or conflicting observations", async () => {
  const changed = headers.slice();
  changed.splice(25, 1);
  await assert.rejects(runSync(mockSheet([changed, asCells(baseData)])), /YT lost.*Z4/);
  await assert.rejects(runSync(mockSheet([headers.slice(0, -1)])), /TikTok net followers.*AJ4/);
  await assert.rejects(runSync(mockSheet([headers], {range: "'Dashboard'!A4:AJ500"})), /unexpected.*range/);
  await assert.rejects(runSync(mockSheet([headers, asCells({A: "2026-10-01", H: 1}),
    asCells({A: "2026-11-01", H: 0}), asCells({A: "2026-11-01", H: 1})])), /conflicting values/);
  await assert.rejects(runSync(async () => new Response("private upstream text", {status: 403})), /read failed \(HTTP 403\)\./);
  assert.deepEqual(await syncCreativeSheet({fetchImpl: assert.fail, getAccessToken: assert.fail}), {status: "disabled"});
});

test("zipped Excel worksheet reads explicit and implicit AA:AJ cells and skips uncached or erroneous formulas", (t) => {
  // Node has no DOMParser. Adapt the XML DOM supplied by the Functions package.
  const require = createRequire(new URL("../functions/package.json", import.meta.url));
  const {parseDocument, DomUtils} = require("htmlparser2");
  function xmlElement(element) {
    return {localName: element.name, children: element.children.filter((child) => child.type === "tag").map(xmlElement),
      getAttribute: (key) => element.attribs[key] ?? null,
      attributes: element.attributes.map(({name, value}) => ({localName: name.split(":").at(-1), value})),
      get textContent() {return DomUtils.textContent(element);}};
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "DOMParser");
  Object.defineProperty(globalThis, "DOMParser", {configurable: true, value: class {
    parseFromString(xml) {
      return {documentElement: xmlElement(parseDocument(xml, {xmlMode: true}).children[0])};
    }
  }});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "DOMParser", original);
    else delete globalThis.DOMParser;
  });
  const headingXml = headers.map((label, i) =>
    `<c r="${columns[i]}4" t="inlineStr"><is><t>${label}</t></is></c>`).join("");
  const dataXml = [
    `<c r="A5"><v>${serial("2024-02-01", "1904-01-01")}</v></c>`,
    '<c r="B5"><v>0</v></c>', '<c r="C5"><f>1+1</f><v/></c>',
    '<c r="E5" t="e"><f>1/0</f><v>#DIV/0!</v></c>',
    '<c r="Z5"><v>4</v></c>', '<c><v>-2</v></c>', '<c r="AH5"><f>1/2</f><v>0.5</v></c>',
    '<c><v>9</v></c>', '<c><v>-1</v></c>', '<c><v>9999</v></c>',
  ].join("");
  const zip = zipSync({
    "xl/workbook.xml": strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="1"/><sheets><sheet name="Monthly history" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData><row r="4">${headingXml}</row><row r="5">${dataXml}</row></sheetData></worksheet>`),
  });
  const parsed = readReportingWorkbook(zip);
  const {dated, invalid} = extractWorkbookObservations(parsed, "2024-03-01");
  assert.equal(parsed.date1904, true);
  assert.equal(parsed.sheets[0].rows[1].cells.AK, undefined);
  assert.equal(invalid, 0);
  assert.ok(dated.every(({date}) => date === "2024-02-29"));
  assert.deepEqual(Object.fromEntries(dated.map(({metricId, value}) => [metricId, value])),
      {"creative-web-users": 0, "creative-yt-lost": 4, "creative-yt-net": -2,
        "creative-tiktok-new": 9, "creative-tiktok-net": -1});
});
