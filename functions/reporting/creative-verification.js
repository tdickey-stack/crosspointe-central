import {currentReportingDate} from "./calendar.js";
import {CREATIVE_COLUMN_METRICS} from "./creative-model.js";
import {collectCreativeTikTok} from "./creative-tiktok.js";
import {ClearstreamReadError,
  syncCreativeClearstreamReporting} from "./creative-clearstream.js";
import {collectCreativeFacebook,
  collectCreativeInstagram} from "./creative-meta.js";
import {syncCreativeGa4Reporting} from "./creative-ga4.js";
import {syncCreativeSheet} from "./creative-sheet-sync.js";
import {YouTubeReadError,
  syncCreativeYouTubeReporting} from "./creative-youtube.js";

function comparisonStatus(tracker, native, available) {
  if (!available) return "source unavailable";
  if (tracker === null) return "missing tracker value";
  return tracker === native ? "match" : "different";
}

function readFailure(source, reason) {
  // Authentication exceptions and provider bodies can contain credentials.
  // Only expose HTTP status codes from the collectors' own error formats.
  const status = /request failed \((?:HTTP )?([1-5]\d{2})\)\.$/
      .exec(reason?.message) ||
    /tracker read failed \(HTTP ([1-5]\d{2})\)\.$/.exec(reason?.message);
  if (status) return `${source} returned HTTP ${status[1]}.`;
  return `Could not read or validate ${source}.`;
}

export function compareTikTok(snapshot, tracker, unavailable = false) {
  const comparison = ["AD", "AE", "AF", "AG", "AI", "AJ"].map((col) => {
    const metric = CREATIVE_COLUMN_METRICS[col];
    const value = tracker[metric] ?? null;
    const tiktok = snapshot?.values[metric] ?? null;
    const failed = unavailable || snapshot?.failedMetrics?.includes(metric);
    const status = failed ? "source unavailable" : tiktok === null ?
      "provider pending" : comparisonStatus(value, tiktok, true);
    return {metric, tracker: value, tiktok, status};
  });
  const states = new Set(comparison.map((row) => row.status));
  const status = states.has("source unavailable") ? "source unavailable" :
    states.has("provider pending") ? "pending" :
    states.size === 1 && states.has("match") ? "matched" : "needs review";
  return {status, comparison};
}

export async function verifyCreativeSources({month, env, now, withTikTok,
  getAccessToken, readSecret, fetchImpl = fetch}) {
  if (typeof month !== "string" ||
      !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) ||
      month >= currentReportingDate(now).slice(0, 7)) {
    throw new Error("Supply a completed reporting month in YYYY-MM format.");
  }
  const spreadsheetId = env.REPORTING_CREATIVE_SHEET_ID?.trim();
  const websitePropertyId = env.REPORTING_GA4_WEBSITE_PROPERTY_ID?.trim();
  const centralPropertyId = env.REPORTING_GA4_CENTRAL_PROPERTY_ID?.trim();
  if (!spreadsheetId || !websitePropertyId || !centralPropertyId) {
    throw new Error("Set the tracker ID and both GA4 property IDs.");
  }

  // Reproduce the sheet reader's window immediately after the target month.
  const sheetNow = new Date(month + "-01T12:00:00Z");
  sheetNow.setUTCMonth(sheetNow.getUTCMonth() + 1);
  const observed = {};
  const pending = [];
  function fetchGa4(url, init) {
    const propertyId = new URL(url).pathname
        .match(/\/properties\/(\d+):runReport$/)[1];
    const request = fetchImpl(url, init).then((response) => {
      observed[propertyId] = response.status;
      return response;
    }, (error) => {
      observed[propertyId] = "request failed";
      throw error;
    });
    pending.push(request);
    return request;
  }

  // Verification keeps collector snapshots in memory.
  const snapshots = {sheet: {}, ga4: {}, clearstream: {}, youtube: {},
    facebook: {}, instagram: {}};
  const capture = (source) => ({date, values}) => {
    if (date.slice(0, 7) === month) snapshots[source] = values;
  };
  const clearstreamId = env.REPORTING_CLEARSTREAM_ACCOUNT_ID?.trim();
  async function readClearstream() {
    if (!readSecret || !clearstreamId) return {status: "disabled"};
    let apiKey;
    try {
      apiKey = await readSecret("REPORTING_CLEARSTREAM_API_KEY");
    } catch {
      throw new ClearstreamReadError("secret_read",
          "Could not read the Clearstream API key.");
    }
    return syncCreativeClearstreamReporting({month, now,
      accountId: clearstreamId,
      timeZone: env.REPORTING_CLEARSTREAM_TIME_ZONE,
      apiKey,
      fetchImpl, saveSnapshot: capture("clearstream")});
  }
  const channelId = env.REPORTING_YOUTUBE_CHANNEL_ID?.trim();
  async function readYouTube() {
    if (!readSecret || !channelId) return {status: "disabled"};
    const clientId = env.REPORTING_YOUTUBE_CLIENT_ID?.trim();
    if (!clientId) throw new Error("Configure the YouTube client ID.");
    const secretFor = async (name) => {
      try {
        return await readSecret(name);
      } catch {
        throw new YouTubeReadError("Could not read a YouTube credential.",
            "secret_read", name);
      }
    };
    const [clientSecret, refreshToken] = await Promise.all([
      secretFor("REPORTING_YOUTUBE_CLIENT_SECRET"),
      secretFor("REPORTING_YOUTUBE_REFRESH_TOKEN"),
    ]);
    return syncCreativeYouTubeReporting({month, now, channelId, clientId,
      clientSecret, refreshToken, fetchImpl, saveSnapshot: capture("youtube")});
  }
  const pageId = env.REPORTING_FACEBOOK_PAGE_ID?.trim();
  const instagramId = env.REPORTING_INSTAGRAM_ACCOUNT_ID?.trim();
  const [year, monthNumber] = month.split("-").map(Number);
  const monthEnd = new Date(Date.UTC(year, monthNumber, 0))
      .toISOString().slice(0, 10);
  async function readMeta(source, accountId) {
    if (!readSecret || !accountId) return {status: "disabled"};
    const token = await readSecret(source === "facebook" ?
      "REPORTING_FACEBOOK_PAGE_ACCESS_TOKEN" :
      "REPORTING_INSTAGRAM_ACCESS_TOKEN");
    const snapshot = source === "facebook" ?
      await collectCreativeFacebook({date: monthEnd, pageId: accountId,
        accessToken: token, now, fetchImpl}) :
      await collectCreativeInstagram({date: monthEnd, accountId,
        accessToken: token, timeZone: env.REPORTING_INSTAGRAM_TIME_ZONE,
        login: env.REPORTING_INSTAGRAM_LOGIN, now, fetchImpl});
    capture(source)(snapshot);
    return snapshot;
  }
  const accountId = env.REPORTING_TIKTOK_ACCOUNT_ID?.trim();
  async function readTikTok() {
    if (!accountId || !withTikTok) return;
    const snapshot = await withTikTok((accessToken) =>
      collectCreativeTikTok({date: monthEnd, now, accountId, accessToken,
        fetchImpl}));
    if (!snapshot) throw new Error("TikTok is disconnected.");
    return snapshot;
  }
  const [sheet, ga4, clear, yt, fb, ig, tt] = await Promise.allSettled([
    syncCreativeSheet({spreadsheetId, now: sheetNow, fetchImpl,
      getAccessToken: () => getAccessToken("spreadsheets.readonly"),
      saveSnapshot: capture("sheet")}),
    syncCreativeGa4Reporting({websitePropertyId, centralPropertyId, month, now,
      getAccessToken: () => getAccessToken("analytics.readonly"),
      fetchImpl: fetchGa4,
      saveSnapshot: capture("ga4")}),
    readClearstream(), readYouTube(),
    readMeta("facebook", pageId), readMeta("instagram", instagramId),
    readTikTok(),
  ]);
  // A denied property can reject the combined report before its peer replies.
  await Promise.allSettled(pending);
  const readComplete = [sheet, ga4, clear, yt, fb, ig, tt]
      .every(({status, value}) =>
        status === "fulfilled" && !value?.failedMetrics?.length);
  const comparison = ["B", "C", "D", "AB", "AC"].map((column) => {
    const metric = CREATIVE_COLUMN_METRICS[column];
    const tracker = snapshots.sheet[metric] ?? null;
    const native = snapshots.ga4[metric] ?? null;
    const status = comparisonStatus(tracker, native,
        sheet.status === "fulfilled" && ga4.status === "fulfilled");
    return {metric, tracker, ga4: native, status};
  });
  let clearstream = {status: "disabled"};
  if (readSecret && clearstreamId) {
    const metric = CREATIVE_COLUMN_METRICS.I;
    const tracker = snapshots.sheet[metric] ?? null;
    const native = snapshots.clearstream[metric] ?? null;
    const status = comparisonStatus(tracker, native,
        sheet.status === "fulfilled" && clear.status === "fulfilled");
    clearstream = {metric, tracker, clearstream: native, status};
    if (clear.status === "rejected") {
      clearstream.error = readFailure("Clearstream", clear.reason);
      clearstream.diagnostic = clear.reason instanceof ClearstreamReadError ?
        clear.reason.diagnostic : {category: "unknown"};
    }
  }
  let youtube = {status: "disabled"};
  if (readSecret && channelId) {
    const providerPending = yt.status === "fulfilled" &&
      yt.value.status === "pending";
    const available = yt.status === "fulfilled" && sheet.status === "fulfilled";
    const rows = ["S", "T", "U", "V", "Y", "Z", "AA"].map((column) => {
      const metric = CREATIVE_COLUMN_METRICS[column];
      const tracker = snapshots.sheet[metric] ?? null;
      const native = snapshots.youtube[metric] ?? null;
      return {metric, tracker, youtube: native, status: providerPending ?
        "provider pending" : comparisonStatus(tracker, native, available)};
    });
    let status = "source unavailable";
    if (providerPending) status = "pending";
    else if (available) {
      status = rows.every((row) => row.status === "match") ?
        "matched" : "needs review";
    }
    youtube = {status, comparison: rows};
    if (yt.status === "rejected") {
      youtube.error = readFailure("YouTube", yt.reason);
      if (yt.reason instanceof YouTubeReadError) {
        youtube.diagnostic = {category: yt.reason.category,
          field: yt.reason.field || null};
      }
    }
  }
  function metaResult(source, result, columns) {
    const unavailable = result.status === "rejected" ||
      sheet.status === "rejected";
    const rows = columns.map((column) => {
      const metric = CREATIVE_COLUMN_METRICS[column];
      const tracker = snapshots.sheet[metric] ?? null;
      const native = snapshots[source][metric] ?? null;
      const failed = result.value?.failedMetrics?.includes(metric);
      const status = unavailable || failed ?
        "source unavailable" : native === null ? "provider pending" :
        comparisonStatus(tracker, native, true);
      return {metric, tracker, [source]: native, status};
    });
    let status = "needs review";
    if (unavailable || result.value?.failedMetrics?.length) {
      status = "source unavailable";
    } else if (rows.some((row) => row.status === "provider pending")) {
      status = "pending";
    } else if (rows.every((row) => row.status === "match")) {
      status = "matched";
    }
    const report = {status, comparison: rows};
    if (result.status === "rejected") {
      report.error = readFailure(
          source === "facebook" ? "Facebook" : "Instagram", result.reason);
    }
    return report;
  }
  const facebook = readSecret && pageId ?
    metaResult("facebook", fb, ["M", "K"]) : null;
  const igColumns = env.REPORTING_INSTAGRAM_LOGIN === "facebook" ?
    ["P", "O", "Q"] : ["P", "O"];
  const instagram = readSecret && instagramId ?
    metaResult("instagram", ig, igColumns) : null;
  const tiktok = accountId && withTikTok ? compareTikTok(tt.value,
      snapshots.sheet,
      tt.status === "rejected" || sheet.status === "rejected") : null;
  if (tiktok && tt.status === "rejected") {
    tiktok.error = readFailure("TikTok", tt.reason);
  }
  const matched = comparison.every((row) => row.status === "match") &&
    (!tiktok || tiktok.status === "matched") &&
    ["match", "disabled"].includes(clearstream.status) &&
    ["matched", "disabled"].includes(youtube.status) &&
    (!facebook || facebook.status === "matched") &&
    (!instagram || instagram.status === "matched");

  let readStatus = [youtube, facebook, instagram, tiktok]
      .some((source) => source?.status === "pending") ?
    "pending" : "complete";
  if (!readComplete) readStatus = "failed";
  return {mode: "verification", month, readStatus,
    status: matched ? "matched" : "needs review",
    sheet: sheet.status === "fulfilled" ?
      {observationsForMonth: Object.keys(snapshots.sheet).length,
        invalidAcrossTracker: sheet.value.invalid} :
      {error: readFailure("Sheets", sheet.reason)},
    ga4: {properties: observed, ...(ga4.status === "rejected" ?
      {error: readFailure("GA4", ga4.reason)} :
      {observationsForMonth: comparison.length})},
    comparison, ...(readSecret ? {clearstream, youtube} : {}),
    ...(facebook ? {facebook} : {}), ...(instagram ? {instagram} : {}),
    ...(tiktok ? {tiktok} : {})};
}
