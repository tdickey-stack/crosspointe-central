import {currentReportingDate} from "./calendar.js";
import {CREATIVE_COLUMN_METRICS} from "./creative-model.js";
import {ClearstreamReadError, syncCreativeClearstreamReporting} from "./creative-clearstream.js";
import {syncCreativeGa4Reporting} from "./creative-ga4.js";
import {syncCreativeSheet} from "./creative-sheet-sync.js";
import {YouTubeReadError, syncCreativeYouTubeReporting} from "./creative-youtube.js";

function comparisonStatus(tracker, native, available) {
  if (!available) return "source unavailable";
  if (tracker === null) return "missing tracker value";
  return tracker === native ? "match" : "different";
}

function readFailure(source, reason) {
  // Authentication exceptions and provider bodies can contain credentials.
  // Only expose HTTP status codes from the collectors' own error formats.
  const status = /request failed \((?:HTTP )?([1-5]\d{2})\)\.$|tracker read failed \(HTTP ([1-5]\d{2})\)\.$/
      .exec(reason?.message);
  if (status) return `${source} returned HTTP ${status[1] || status[2]}.`;
  return `Could not read or validate ${source}.`;
}

export async function verifyCreativeSources({month, env, now,
  getAccessToken, readSecret, fetchImpl = fetch}) {
  if (typeof month !== "string" || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) ||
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
    const propertyId = new URL(url).pathname.match(/\/properties\/(\d+):runReport$/)[1];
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

  // Verification keeps all four collectors’ snapshots in memory.
  const snapshots = {sheet: {}, ga4: {}, clearstream: {}, youtube: {}};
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
      throw new ClearstreamReadError("secret_read", "Could not read the Clearstream API key.");
    }
    return syncCreativeClearstreamReporting({month, now, accountId: clearstreamId,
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
        throw new YouTubeReadError("Could not read a YouTube credential.", "secret_read", name);
      }
    };
    const [clientSecret, refreshToken] = await Promise.all([
      secretFor("REPORTING_YOUTUBE_CLIENT_SECRET"),
      secretFor("REPORTING_YOUTUBE_REFRESH_TOKEN"),
    ]);
    return syncCreativeYouTubeReporting({month, now, channelId, clientId,
      clientSecret, refreshToken, fetchImpl, saveSnapshot: capture("youtube")});
  }
  const [sheet, ga4, clear, yt] = await Promise.allSettled([
    syncCreativeSheet({spreadsheetId, now: sheetNow, fetchImpl,
      getAccessToken: () => getAccessToken("spreadsheets.readonly"), saveSnapshot: capture("sheet")}),
    syncCreativeGa4Reporting({websitePropertyId, centralPropertyId, month, now,
      getAccessToken: () => getAccessToken("analytics.readonly"), fetchImpl: fetchGa4,
      saveSnapshot: capture("ga4")}),
    readClearstream(), readYouTube(),
  ]);
  // A denied property can reject the combined report before its peer replies.
  await Promise.allSettled(pending);
  const readComplete = [sheet, ga4, clear, yt].every(({status}) => status === "fulfilled");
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
    const providerPending = yt.status === "fulfilled" && yt.value.status === "pending";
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
      status = rows.every((row) => row.status === "match") ? "matched" : "needs review";
    }
    youtube = {status, comparison: rows};
    if (yt.status === "rejected") {
      youtube.error = readFailure("YouTube", yt.reason);
      if (yt.reason instanceof YouTubeReadError) {
        youtube.diagnostic = {category: yt.reason.category, field: yt.reason.field || null};
      }
    }
  }
  const matched = comparison.every((row) => row.status === "match") &&
    ["match", "disabled"].includes(clearstream.status) &&
    ["matched", "disabled"].includes(youtube.status);

  let readStatus = youtube.status === "pending" ? "pending" : "complete";
  if (!readComplete) readStatus = "failed";
  return {mode: "verification", month, readStatus,
    status: matched ? "matched" : "needs review",
    sheet: sheet.status === "fulfilled" ?
      {observationsForMonth: Object.keys(snapshots.sheet).length,
        invalidAcrossTracker: sheet.value.invalid} : {error: readFailure("Sheets", sheet.reason)},
    ga4: {properties: observed, ...(ga4.status === "rejected" ?
      {error: readFailure("GA4", ga4.reason)} : {observationsForMonth: comparison.length})},
    comparison, ...(readSecret ? {clearstream, youtube} : {})};
}
