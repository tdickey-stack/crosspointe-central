/* eslint-disable require-jsdoc */

const keywordsUrl = "https://api.getclearstream.com/v1/stats/keywords";
const metricId = "creative-sms-keyword-uses";

export class ClearstreamReadError extends Error {
  constructor(category, message, details = {}) {
    super(message);
    this.diagnostic = {category, ...details};
  }
}

function fieldType(value) {
  if (value === null) return "null";
  return Array.isArray(value) ? "array" : typeof value;
}

function safeTimestamp(value) {
  // Only short dates or date-times with numeric components may enter logs.
  if (typeof value !== "string" || value.length > 40) return null;
  const pattern = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:[T ](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;
  return pattern.test(value) ? value : null;
}

function safeZone(value) {
  if (typeof value !== "string" || value.length > 64 ||
      !/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/.test(value)) return null;
  try {
    new Intl.DateTimeFormat("en-US", {timeZone: value});
    return value;
  } catch {
    return null;
  }
}

function localTimestamp(formatter, date) {
  const p = Object.fromEntries(formatter.formatToParts(date)
      .map(({type, value}) => [type, value]));
  return p.year + "-" + p.month + "-" + p.day + "T" +
    p.hour + ":" + p.minute + ":" + p.second;
}

function boundaryMatches(formatter, stamp, expected) {
  if (typeof stamp !== "string" || !/(?:Z|[+-]\d\d:\d\d)$/.test(stamp)) {
    return false;
  }
  const date = new Date(stamp);
  return Number.isFinite(date.getTime()) &&
    localTimestamp(formatter, date) === expected;
}

function closedMonth(requestedMonth, currentMonth) {
  const [year, month] = currentMonth.split("-").map(Number);
  const previousEnd = new Date(Date.UTC(year, month - 1, 0));
  const target = requestedMonth ?? previousEnd.toISOString().slice(0, 7);
  if (typeof target !== "string" ||
      !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(target) ||
      target >= currentMonth) {
    throw new ClearstreamReadError("month", "Choose a closed Clearstream reporting month (YYYY-MM).");
  }
  const [targetYear, targetMonth] = target.split("-").map(Number);
  const last = new Date(Date.UTC(targetYear, targetMonth, 0));
  return {start: target + "-01", end: last.toISOString().slice(0, 10)};
}

// The Keyword Uses (All) endpoint returns an account aggregate without any
// message contents, mobile numbers or subscriber records.
// https://api-docs.clearstream.io/#keyword-uses-all
export async function syncCreativeClearstreamReporting({accountId, timeZone,
  apiKey, now = new Date(), month, fetchImpl = fetch, saveSnapshot} = {}) {
  const account = String(accountId ?? "").trim();
  if (!account) return {status: "disabled"};
  if (!/^[1-9]\d*$/.test(account)) {
    throw new ClearstreamReadError("account_config", "Configure the church’s numeric Clearstream account ID.");
  }
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new ClearstreamReadError("key_config", "Configure a Clearstream API key.");
  }
  if (!safeZone(timeZone)) {
    throw new ClearstreamReadError("timezone_config", "Configure a valid Clearstream reporting timezone.");
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const {start, end} = closedMonth(month, localTimestamp(formatter, now).slice(0, 7));
  const expectedStart = start + "T00:00:00";
  const expectedEnd = end + "T23:59:59";

  async function readCount(flat) {
    const url = new URL(keywordsUrl);
    const filters = {start, end, unique_numbers: "0", include_charts: "0"};
    url.searchParams.set("timezone", timeZone);
    for (const [name, value] of Object.entries(filters)) {
      url.searchParams.set(flat ? name : "filter[" + name + "]", value);
    }
    let response;
    try {
      response = await fetchImpl(url, {
        headers: {"X-Api-Key": apiKey.trim(), "X-Account-Id": account},
        redirect: "error", signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new ClearstreamReadError("transport", "Clearstream keyword statistics request failed.");
    }
    if (!response.ok) {
      const httpStatus = Number.isInteger(response.status) &&
        response.status >= 100 && response.status <= 599 ? response.status : null;
      throw new ClearstreamReadError("http", "Clearstream keyword statistics request failed (HTTP " +
        httpStatus + ").", {httpStatus});
    }
    let result;
    try {
      result = await response.json();
    } catch {
      throw new ClearstreamReadError("json", "Clearstream returned unreadable keyword statistics.");
    }
    const meta = result?.meta;
    const count = result?.totals?.uses?.count;
    const reportedStart = safeTimestamp(meta?.start);
    const reportedEnd = safeTimestamp(meta?.end);
    const startMatches = boundaryMatches(formatter, reportedStart, expectedStart);
    const endMatches = boundaryMatches(formatter, reportedEnd, expectedEnd);
    let category;
    if ((reportedStart && !startMatches) || (reportedEnd && !endMatches)) category = "date_bounds";
    else if (!startMatches || !endMatches) category = "date_shape";
    else if (meta.timezone !== timeZone) category = "timezone";
    else if (!Number.isSafeInteger(count) || count < 0) category = "total";
    if (category) {
      throw new ClearstreamReadError(category, "Incomplete monthly keyword statistics from Clearstream.", {
        expectedStart, expectedEnd, expectedTimezone: timeZone,
        reportedStart, reportedEnd, reportedTimezone: safeZone(meta?.timezone),
        startType: fieldType(meta?.start), endType: fieldType(meta?.end),
        timezoneType: fieldType(meta?.timezone), countType: fieldType(count),
        metaType: fieldType(meta), totalsType: fieldType(result?.totals),
        dataType: fieldType(result?.data), dataMetaType: fieldType(result?.data?.meta),
        dataTotalsType: fieldType(result?.data?.totals),
      });
    }
    return count;
  }

  let count;
  try {
    count = await readCount(false);
  } catch (error) {
    // The parameter table nests filters; the example uses flat names. Some
    // servers accept the first spelling but return a default date interval.
    const diagnostic = error.diagnostic;
    if (diagnostic?.httpStatus !== 422 && diagnostic?.category !== "date_bounds") throw error;
    try {
      count = await readCount(true);
    } catch (retryError) {
      if (retryError instanceof ClearstreamReadError) {
        retryError.diagnostic.firstAttempt = diagnostic;
      }
      throw retryError;
    }
  }
  const observations = await saveSnapshot({
    accountId: account, timeZone, date: end, values: {[metricId]: count},
  });
  return {status: "synced", date: end, observations};
}
