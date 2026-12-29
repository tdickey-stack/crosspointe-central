/* eslint-disable require-jsdoc */

const endpoint = "https://business-api.tiktok.com/open_api/v1.3/business/get/";
const invalid = "TikTok Insights returned an invalid daily report.";
const dayMs = 86400000;
const activity = {
  video_views: "creative-tiktok-views",
  likes: "creative-tiktok-likes",
  comments: "creative-tiktok-comments",
  shares: "creative-tiktok-shares",
};
const followers = {
  daily_new_followers: "creative-tiktok-new",
  daily_total_followers: "creative-tiktok-net",
};

function reportPeriod(date, now) {
  if (typeof date !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Choose a TikTok reporting month-end date (YYYY-MM-DD).");
  }
  const [year, month, days] = date.split("-").map(Number);
  const last = Date.UTC(year, month, 0);
  if (new Date(last).toISOString().slice(0, 10) !== date) {
    throw new Error("Choose the last calendar day of the reporting month.");
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error("Invalid reporting time.");
  }
  // Wait 48 hours after the month closes and require the entire UTC month
  // to fit inside TikTok's 60-day history.
  const start = Date.UTC(year, month - 1, 1);
  const today = Math.floor(now.getTime() / dayMs) * dayMs;
  if (today < last + 3 * dayMs || start < today - 60 * dayMs) return null;
  return {start: date.slice(0, 7) + "-01", end: date, days};
}

function dailyTotals(rows, fields, period) {
  if (!Array.isArray(rows)) throw new Error(invalid);
  const dates = new Set();
  for (const row of rows) {
    const date = row?.date;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        date < period.start || date > period.end || dates.has(date)) {
      throw new Error(invalid);
    }
    dates.add(date);
  }
  const values = {};
  for (const [field, id] of Object.entries(fields)) {
    let total = 0;
    let reported = 0;
    for (const row of rows) {
      const count = row[field];
      if (count == null) continue;
      if (!Number.isSafeInteger(count) ||
          (count < 0 && field !== "daily_total_followers") ||
          !Number.isSafeInteger(total + count)) {
        throw new Error(invalid);
      }
      reported++;
      total += count;
    }
    if (reported === period.days) values[id] = total;
  }
  return values;
}

async function fetchMetrics({accountId, accessToken, period, fields,
  fetchImpl}) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({business_id: accountId,
    start_date: period.start, end_date: period.end,
    fields: JSON.stringify(Object.keys(fields))});
  let response;
  try {
    response = await fetchImpl(url, {
      headers: {"Access-Token": accessToken.trim()},
      redirect: "error", signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new Error("TikTok Insights request failed.");
  }
  if (!response.ok) {
    const status = response.status;
    throw new Error(`TikTok Insights request failed (HTTP ${status}).`);
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("TikTok Insights returned an unreadable response.");
  }
  // TikTok also reports API failures in HTTP 200 responses. Never expose
  // provider messages, which can include credentials or account information.
  if (body?.code !== 0) throw new Error("TikTok Insights request failed.");
  return body.data?.metrics;
}

export async function collectCreativeTikTok({date, accountId, accessToken,
  includeFollowers = true, now = new Date(), fetchImpl = fetch}) {
  if (typeof accountId !== "string" || !/^[\w-]{1,256}$/.test(accountId)) {
    throw new Error("Configure the TikTok reporting account open ID.");
  }
  if (typeof accessToken !== "string" || !accessToken.trim()) {
    throw new Error("Configure the TikTok reporting access token.");
  }
  const period = reportPeriod(date, now);
  const values = {};
  if (!period) return {date, values};

  // Separate Advanced Access fields so a denied follower request cannot
  // block activity totals or replace tracker values with zeroes.
  const groups = includeFollowers ? [activity, followers] : [activity];
  const reports = await Promise.allSettled(groups.map((fields) =>
    fetchMetrics({accountId, accessToken, period, fields, fetchImpl})));
  const failedMetrics = [];
  for (const [index, report] of reports.entries()) {
    const fields = groups[index];
    if (report.status === "rejected") {
      failedMetrics.push(...Object.values(fields));
    } else {
      Object.assign(values, dailyTotals(report.value, fields, period));
    }
  }
  if (failedMetrics.length) {
    if (!Object.keys(values).length) {
      throw reports.find((report) => report.status === "rejected").reason;
    }
    return {date, values, failedMetrics};
  }
  return {date, values};
}
