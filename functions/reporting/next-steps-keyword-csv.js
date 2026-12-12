// Read Clearstream's Keyword Uses CSV. Keep source values out of diagnostics.
function* csvRows(input) {
  const csv = input.replace(/^\uFEFF/, "");
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\n|\r|$)/y;
  let row = [];
  let index = 0;
  let record = 1;
  while (index < csv.length) {
    field.lastIndex = index;
    const match = field.exec(csv);
    if (!match) throw new Error(`Malformed CSV in record ${record}.`);
    row.push(match[1] === undefined ? match[2] : match[1].replace(/""/g, "\""));
    index = field.lastIndex;
    if (match[3] === ",") {
      if (index === csv.length) row.push("");
    } else {
      if (row.some((cell) => cell.trim())) yield {row, record};
      row = [];
      record++;
    }
  }
  if (row.length) yield {row, record};
}

function column(headers, names) {
  const indices = headers.flatMap((value, i) => names.includes(value) ? i : []);
  if (indices.length > 1) throw new Error("Ambiguous CSV headers.");
  return indices[0];
}

const isoDate = /^(\d{4})-(\d{2})-(\d{2})(?:T|,?\s+)/i;
const usDate = /^(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s+/;
const clockPart = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?/;
const suffix = /(?:\s*(AM|PM))?(?:\s*(Z|[+-]\d{2}:?\d{2}))?$/i;
const clock = new RegExp(clockPart.source + suffix.source, "i");

function offsetAt(formatter, instant) {
  const parts = formatter.formatToParts(instant);
  const zone = parts.find(({type}) => type === "timeZoneName").value;
  if (zone === "GMT") return 0;
  const [, sign, hours, minutes, seconds] =
    /^GMT([+-])(\d\d):(\d\d)(?::(\d\d))?$/.exec(zone);
  const offset = Number(hours) * 3600 + Number(minutes) * 60 +
    Number(seconds || 0);
  return (sign === "+" ? 1 : -1) * offset * 1000;
}

function instantForLocal(wallClock, formatter, record) {
  // Sample both sides of a possible transition, then round-trip each offset.
  // A local time in a spring gap has no candidate. A fall fold has two.
  const day = 86400000;
  const offsets = new Set([-day, 0, day].map((delta) =>
    offsetAt(formatter, wallClock + delta)));
  const candidates = [...offsets].map((offset) => wallClock - offset)
      .filter((at) => at + offsetAt(formatter, at) === wallClock);
  if (candidates.length !== 1) {
    throw new Error(`Ambiguous or nonexistent local time, record ${record}. ` +
      "Supply an explicit UTC offset.");
  }
  return candidates[0];
}

function timestamp(text, formatter, record) {
  const invalid = () =>
    new Error(`Invalid keyword timestamp, record ${record}.`);
  const date = isoDate.exec(text) || usDate.exec(text);
  if (!date) throw invalid();
  const time = clock.exec(text.slice(date[0].length));
  if (!time) throw invalid();
  const [year, month, day] = (date[1].length === 4 ?
    date.slice(1) : [date[3], date[1], date[2]]).map(Number);
  let hour = Number(time[1]);
  const minute = Number(time[2]);
  const second = Number(time[3] || 0);
  const millis = Number((time[4] || "").padEnd(3, "0"));
  if (time[5]) {
    if (hour < 1 || hour > 12) throw invalid();
    hour = hour % 12 + (time[5].toUpperCase() === "PM" ? 12 : 0);
  }
  const wallClock = Date.UTC(year, month - 1, day, hour, minute,
      second, millis);
  const wall = new Date(wallClock);
  if (wall.getUTCFullYear() !== year || wall.getUTCMonth() !== month - 1 ||
      wall.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) {
    throw invalid();
  }
  const offset = time[6];
  let instant = wallClock;
  if (!offset) {
    instant = instantForLocal(wallClock, formatter, record);
  } else if (offset.toUpperCase() !== "Z") {
    const h = Number(offset.slice(1, 3));
    const m = Number(offset.slice(-2));
    if (h > 23 || m > 59) throw invalid();
    instant -= (offset[0] === "+" ? 1 : -1) * (h * 60 + m) * 60000;
  }
  const occurredAt = new Date(instant).toISOString();
  // A minute-only export cannot establish ordering within that minute.
  if (time[3] === undefined) return {occurredAt, precisionMs: 60000};
  return {occurredAt};
}

export function parseKeywordUsesCsv(csv,
    {keyword, timeZone = "America/Chicago"} = {}) {
  if (typeof csv !== "string" ||
      typeof keyword !== "string" || !keyword.trim()) {
    throw new TypeError("Provide CSV text and a keyword.");
  }
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone, timeZoneName: "longOffset",
    });
  } catch {
    throw new Error("Invalid Clearstream account time zone.");
  }
  const records = csvRows(csv);
  const first = records.next().value;
  if (!first) throw new Error("Keyword Uses CSV is empty.");
  const headers = first.row.map((cell) =>
    cell.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const keywordIndex = column(headers, [
    "keyword", "keywordused", "keywordname",
  ]);
  const mobile = column(headers, ["mobilenumber", "mobile", "phone",
    "phonenumber", "subscriberphone", "subscribermobile",
    "subscribermobilenumber", "subscriberphonenumber", "fromnumber"]);
  const combined = column(headers, ["timestamp", "datetime", "dateandtime",
    "usedat",
    "sentat", "receivedat", "occurredat", "createdat",
    "datetimesent", "datetimeused", "datetimereceived"]);
  const date = column(headers, ["date", "datesent", "dateused",
    "datereceived"]);
  const time = column(headers, ["time", "timesent", "timeused",
    "timereceived"]);
  const stamp = combined ?? date ?? time;
  if ([keywordIndex, mobile, stamp].includes(undefined)) {
    throw new Error("CSV requires keyword, mobile number and timestamp.");
  }
  const selected = keyword.trim().toLowerCase();
  const results = [];
  for (const {row, record} of records) {
    if (row.length !== headers.length) {
      throw new Error(`Incorrect column count in record ${record}.`);
    }
    if (row[keywordIndex].trim().toLowerCase() !== selected) continue;
    const split = combined === undefined &&
      date !== undefined && time !== undefined;
    const raw = split ? row[date].trim() + " " + row[time].trim() :
      row[stamp].trim();
    results.push({mobileNumber: row[mobile].trim(),
      ...timestamp(raw, formatter, record)});
  }
  return results;
}
