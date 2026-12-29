/* eslint-disable require-jsdoc */

const version = "v27.0";
const secondsPerDay = 86400;
const facebookTimeZone = "America/Los_Angeles";
const invalid = "Meta Insights returned an invalid metric report.";

function monthWindow(date, timeZone) {
  if (typeof date !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Choose a Meta reporting month-end date (YYYY-MM-DD).");
  }
  const [year, month, days] = date.split("-").map(Number);
  if (new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) !== date) {
    throw new Error("Choose the last calendar day of the reporting month.");
  }
  if (typeof timeZone !== "string" || !timeZone.trim()) {
    throw new Error("Configure the reporting time zone shown by Meta.");
  }
  const calendar = new Intl.DateTimeFormat("sv-SE", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  });
  // Locate the first real instant of a local date, including DST changes.
  function boundary(day) {
    const midnightUtc = Date.UTC(year, month - 1, day);
    const target = new Date(midnightUtc).toISOString().slice(0, 10);
    let low = midnightUtc / 1000 - secondsPerDay;
    let high = midnightUtc / 1000 + secondsPerDay;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (calendar.format(middle * 1000) < target) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  return {days, start: boundary(1), end: boundary(days + 1), boundary};
}

function accountCredentials(id, token) {
  if (typeof id !== "string" || !/^[1-9]\d*$/.test(id)) {
    throw new Error("Configure the numeric Meta reporting account ID.");
  }
  if (typeof token !== "string" || !token.trim()) {
    throw new Error("Configure the Meta reporting access token.");
  }
}

function readyAt(window, now, delayDays) {
  const current = now.getTime() / 1000;
  if (!Number.isFinite(current)) throw new Error("Invalid reporting time.");
  return current >= window.end + delayDays * secondsPerDay;
}

async function getMetric({host, id, token, metric, params, fetchImpl,
  allowLongRangeError = false}) {
  const url = new URL(`https://${host}/${version}/${id}/insights`);
  url.search = new URLSearchParams({metric, period: "day", ...params});
  let response;
  try {
    response = await fetchImpl(url, {
      headers: {Authorization: "Bearer " + token.trim()},
      redirect: "error", signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new Error("Meta Insights request failed.");
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("Meta Insights returned an unreadable response.");
  }
  if (!response.ok || body?.error) {
    // A suppressed follower metric must not suppress an available interaction
    // total. Some accounts also reject a whole-month range over 30 days.
    if (metric === "follows_and_unfollows" && (body?.error?.code === 3006 ||
        (allowLongRangeError && body?.error?.code === 100 &&
        /30 days(?: \(2592000 s\))? between since and until/i
            .test(body.error.message)))) {
      return null;
    }
    throw new Error(`Meta Insights request failed (HTTP ${response.status}).`);
  }
  if (!Array.isArray(body?.data)) throw new Error(invalid);
  if (!body.data.length) return null;
  const [row] = body.data;
  if (body.data.length !== 1 || row?.name !== metric || row.period !== "day") {
    throw new Error(invalid);
  }
  return row;
}

function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(invalid);
  return value;
}

function facebookDailyTotal(metric, window) {
  if (!metric) return null;
  if (!Array.isArray(metric.values)) throw new Error(invalid);
  const expected = new Set();
  for (let day = 1; day <= window.days; day++) {
    expected.add(window.boundary(day + 1));
  }
  const reported = new Set();
  let total = 0;
  for (const entry of metric.values) {
    if (typeof entry?.end_time !== "string" ||
        !/(?:Z|[+-]\d{2}:?\d{2})$/.test(entry.end_time)) {
      throw new Error(invalid);
    }
    const end = Date.parse(entry.end_time) / 1000;
    if (!Number.isFinite(end)) throw new Error(invalid);
    if (end <= window.start || end > window.end) continue;
    if (!expected.has(end) || reported.has(end)) throw new Error(invalid);
    reported.add(end);
    total = count(total + count(entry.value));
  }
  return reported.size === expected.size ? total : null;
}

// https://developers.facebook.com/docs/graph-api/reference/insights/
// https://developers.facebook.com/docs/insights/overview/
export async function collectCreativeFacebook({date, pageId, accessToken,
  now = new Date(), fetchImpl = fetch}) {
  accountCredentials(pageId, accessToken);
  const window = monthWindow(date, facebookTimeZone);
  const values = {};
  const oldest = new Date(now);
  oldest.setUTCFullYear(oldest.getUTCFullYear() - 2);
  if (!readyAt(window, now, 1) || window.start < oldest.getTime() / 1000) {
    return {date, values};
  }
  const definitions = [["page_media_view", "creative-fb-views"],
    ["page_daily_follows", "creative-fb-follows"]];
  async function read([metric]) {
    const report = await getMetric({
      host: "graph.facebook.com", id: pageId, token: accessToken,
      fetchImpl, metric,
      // Meta's Page Insights example uses August 2 to include all of July.
      params: {since: window.start, until: window.boundary(window.days + 2)},
    });
    return facebookDailyTotal(report, window);
  }
  const metrics = await Promise.allSettled(definitions.map(read));
  const failedMetrics = [];
  for (const [index, [, id]] of definitions.entries()) {
    const result = metrics[index];
    if (result.status === "rejected") failedMetrics.push(id);
    else if (result.value !== null) values[id] = result.value;
  }
  if (failedMetrics.length) {
    if (!Object.keys(values).length) {
      throw metrics.find((item) => item.status === "rejected").reason;
    }
    return {date, values, failedMetrics};
  }
  return {date, values};
}

function newFollows(row) {
  if (!row) return null;
  const breakdowns = row.total_value?.breakdowns;
  if (!Array.isArray(breakdowns)) throw new Error(invalid);
  const buckets = breakdowns.filter((group) =>
    group?.dimension_keys?.length === 1 &&
    group.dimension_keys[0] === "follow_type");
  if (buckets.length !== 1) throw new Error(invalid);
  if (buckets[0].results == null) return null;
  if (!Array.isArray(buckets[0].results)) throw new Error(invalid);
  const followed = buckets[0].results.filter((result) =>
    result?.dimension_values?.length === 1 &&
    result.dimension_values[0] === "FOLLOWER");
  if (followed.length > 1) throw new Error(invalid);
  return followed.length ? count(followed[0].value) : null;
}

// https://developers.facebook.com/documentation/instagram-platform/api-reference/instagram-user/insights
// https://developers.facebook.com/documentation/instagram-platform/insights
export async function collectCreativeInstagram({date, accountId, accessToken,
  timeZone, login = "instagram", includeInteractions = true,
  now = new Date(), fetchImpl = fetch}) {
  accountCredentials(accountId, accessToken);
  // Linked professional accounts use the Facebook Graph host. Keep the
  // original Instagram Login route for existing and unset configurations.
  if (!["", "instagram", "facebook"].includes(login)) {
    throw new Error("Set Instagram reporting login to facebook or instagram.");
  }
  const host = login === "facebook" ?
    "graph.facebook.com" : "graph.instagram.com";
  const window = monthWindow(date, timeZone);
  const values = {};
  if (!readyAt(window, now, 2) ||
      window.start < now.getTime() / 1000 - 90 * secondsPerDay) {
    return {date, values};
  }

  function read(metric, start, end, breakdown) {
    const params = {metric_type: "total_value", since: start, until: end - 1};
    if (breakdown) params.breakdown = breakdown;
    return getMetric({
      host, id: accountId, token: accessToken,
      metric, params, fetchImpl,
      allowLongRangeError: end - start > 30 * secondsPerDay,
    });
  }
  const longMonth = window.end - window.start > 30 * secondsPerDay;
  const middle = longMonth ? window.boundary(16) : window.end;
  // Views and interactions are additive. Never publish half a month.
  async function sumEvents(metric) {
    const [first, second] = await Promise.all([
      read(metric, window.start, middle),
      longMonth ? read(metric, middle, window.end) : null,
    ]);
    if (!first || (longMonth && !second)) return null;
    return count(count(first.total_value?.value) +
      (second ? count(second.total_value?.value) : 0));
  }
  // Follows count accounts and need one whole-month distinct count.
  // Only the Facebook Graph host offers cross-post inclusive total_views.
  const [interactions, views, follows] = await Promise.all([
    includeInteractions ? sumEvents("total_interactions") : null,
    login === "facebook" ? sumEvents("total_views") : null,
    read("follows_and_unfollows", window.start, window.end, "follow_type"),
  ]);
  if (interactions !== null) values["creative-ig-interactions"] = interactions;
  if (views !== null) values["creative-ig-views"] = views;
  const followed = newFollows(follows);
  if (followed !== null) values["creative-ig-follows"] = followed;
  return {date, values};
}
