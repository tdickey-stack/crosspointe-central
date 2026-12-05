/* eslint-disable require-jsdoc */

export const CREATIVE_YOUTUBE_CHANNEL_ID = "UCPwx3EYPO6Urb5LwWuCfWDQ";

export class YouTubeReadError extends Error {
  constructor(message, category, field) {
    super(message);
    this.category = category;
    this.field = field;
  }
}

const metricIds = {
  views: "creative-yt-views",
  likes: "creative-yt-likes",
  shares: "creative-yt-shares",
  comments: "creative-yt-comments",
  subscribersGained: "creative-yt-gained",
  subscribersLost: "creative-yt-lost",
};
const metrics = Object.keys(metricIds);
const pacificMonth = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit",
});

function reportPeriod(month, now) {
  const current = Object.fromEntries(pacificMonth.formatToParts(now)
      .map(({type, value}) => [type, value]));
  const openMonth = current.year + "-" + current.month;
  const lastClosed = new Date(Date.UTC(+current.year, +current.month - 1, 0));
  const target = month ?? lastClosed.toISOString().slice(0, 7);
  if (typeof target !== "string" ||
      !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(target) || target >= openMonth) {
    throw new Error("Choose a closed YouTube reporting month (YYYY-MM).");
  }
  const [year, monthNumber] = target.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0));
  return {
    startDate: target + "-01",
    endDate: lastDay.toISOString().slice(0, 10), days: lastDay.getUTCDate(),
  };
}

async function fetchJson(fetchImpl, url, options, label) {
  let response;
  try {
    response = await fetchImpl(url, {...options, redirect: "error",
      signal: AbortSignal.timeout(30000)});
  } catch {
    throw new YouTubeReadError(label + " request failed.", label + " transport");
  }
  // Neither provider error bodies nor OAuth payloads belong in job logs.
  if (!response.ok) {
    throw new YouTubeReadError(label + " request failed (HTTP " + response.status + ").", label + " HTTP " + response.status);
  }
  try {
    return await response.json();
  } catch {
    throw new YouTubeReadError(label + " returned invalid JSON.", label + " JSON");
  }
}

function sumCompleteReport(report, period) {
  const invalid = "YouTube Analytics returned an invalid daily report.";
  const headers = report?.columnHeaders;
  if (!Array.isArray(headers) || headers.length !== metrics.length + 1) {
    throw new YouTubeReadError(invalid, "invalid_headers");
  }
  const columns = new Map(headers.map((header, index) =>
    [header?.name, index]));
  const dayColumn = columns.get("day");
  if (dayColumn === undefined || metrics.some((name) => !columns.has(name))) {
    throw new YouTubeReadError(invalid, "invalid_headers");
  }
  // YouTube omits rows when no data is available and can truncate the end
  // of a requested period while it processes recent activity.
  const rows = report.rows === undefined ? [] : report.rows;
  if (!Array.isArray(rows)) throw new YouTubeReadError(invalid, "invalid_rows");
  const dates = new Set();
  const totals = Object.fromEntries(Object.values(metricIds)
      .map((id) => [id, 0]));
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== headers.length) {
      throw new YouTubeReadError(invalid, "invalid_row_width");
    }
    const date = row[dayColumn];
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        date < period.startDate || date > period.endDate || dates.has(date)) {
      throw new YouTubeReadError(invalid, "invalid_date");
    }
    dates.add(date);
    for (const name of metrics) {
      const value = row[columns.get(name)];
      const id = metricIds[name];
      // YouTube reports removed likes as negative daily adjustments.
      if (!Number.isSafeInteger(value) || (value < 0 && name !== "likes") ||
          !Number.isSafeInteger(totals[id] + value)) {
        const category = Number.isSafeInteger(value) && value < 0 ? "negative_day" : "invalid_count";
        throw new YouTubeReadError(invalid, category, name);
      }
      totals[id] += value;
    }
  }
  if (dates.size !== period.days) return null;
  if (totals[metricIds.likes] < 0) {
    throw new YouTubeReadError(invalid, "negative_month", "likes");
  }
  totals["creative-yt-net"] =
    totals["creative-yt-gained"] - totals["creative-yt-lost"];
  return totals;
}

export async function syncCreativeYouTubeReporting({channelId, clientId,
  clientSecret, refreshToken, now = new Date(), month, saveSnapshot,
  fetchImpl = fetch} = {}) {
  const channel = String(channelId ?? "").trim();
  if (!channel) return {status: "disabled"};
  if (channel !== CREATIVE_YOUTUBE_CHANNEL_ID) {
    throw new YouTubeReadError("Configure the CrossPointe YouTube channel ID.", "channel_config");
  }
  if (![clientId, clientSecret, refreshToken].every((value) =>
    typeof value === "string" && value.trim())) {
    throw new YouTubeReadError("YouTube reporting needs channel-owner OAuth credentials.", "credential_config");
  }
  const period = reportPeriod(month, now);
  const token = await fetchJson(fetchImpl, "https://oauth2.googleapis.com/token",
      {method: "POST", body: new URLSearchParams({
        client_id: clientId.trim(), client_secret: clientSecret.trim(),
        refresh_token: refreshToken.trim(), grant_type: "refresh_token",
      })}, "YouTube OAuth");
  if (typeof token?.access_token !== "string" || !token.access_token.trim()) {
    throw new YouTubeReadError("YouTube OAuth returned no access token.", "empty_access_token");
  }
  const url = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
  url.search = new URLSearchParams({ids: "channel==" + channel,
    startDate: period.startDate, endDate: period.endDate, dimensions: "day",
    metrics: metrics.join(","), sort: "day", maxResults: String(period.days),
  }).toString();
  const report = await fetchJson(fetchImpl, url, {
    headers: {Authorization: "Bearer " + token.access_token},
  }, "YouTube Analytics");
  const values = sumCompleteReport(report, period);
  const date = period.endDate;
  if (!values) return {status: "pending", date};
  const observations = await saveSnapshot({date, channelId: channel, values});
  return {status: "synced", date, observations};
}
