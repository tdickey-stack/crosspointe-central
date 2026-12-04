/* eslint-disable require-jsdoc */

const keywordsUrl = "https://api.getclearstream.com/v1/stats/keywords";
const metricId = "creative-sms-keyword-uses";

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
    throw new Error("Choose a closed Clearstream reporting month (YYYY-MM).");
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
    throw new Error("Configure the church’s numeric Clearstream account ID.");
  }
  if (typeof apiKey !== "string" || !apiKey.trim() ||
      typeof timeZone !== "string" || !timeZone.trim()) {
    throw new Error("Configure a Clearstream API key and reporting timezone.");
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const {start, end} = closedMonth(month,
      localTimestamp(formatter, now).slice(0, 7));
  const url = new URL(keywordsUrl);
  url.search = new URLSearchParams({
    "filter[start]": start, "filter[end]": end, "timezone": timeZone,
    "filter[unique_numbers]": "0", "filter[include_charts]": "0",
  }).toString();
  const request = () => fetchImpl(url, {
    headers: {"X-Api-Key": apiKey.trim(), "X-Account-Id": account},
    redirect: "error", signal: AbortSignal.timeout(30000),
  });
  let response;
  try {
    response = await request();
    // The reference table nests filters. Its request example uses flat names.
    if (response.status === 422) {
      url.search = new URLSearchParams({start, end, timezone: timeZone,
        unique_numbers: "0", include_charts: "0"}).toString();
      response = await request();
    }
  } catch {
    throw new Error("Clearstream keyword statistics request failed.");
  }
  if (!response.ok) {
    throw new Error("Clearstream keyword statistics request failed (HTTP " +
      response.status + ").");
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Clearstream returned unreadable keyword statistics.");
  }
  const count = result?.totals?.uses?.count;
  const meta = result?.meta;
  if (meta?.timezone !== timeZone ||
      !boundaryMatches(formatter, meta.start, start + "T00:00:00") ||
      !boundaryMatches(formatter, meta.end, end + "T23:59:59") ||
      !Number.isSafeInteger(count) || count < 0) {
    throw new Error("Incomplete monthly keyword statistics from Clearstream.");
  }
  const observations = await saveSnapshot({
    accountId: account, timeZone, date: end, values: {[metricId]: count},
  });
  return {status: "synced", date: end, observations};
}
