// Run from the repository root with Node 22+, an authenticated gcloud CLI,
// and permission to impersonate the reporting service account:
// node --env-file=functions/.env.reporting-pilot.local functions/scripts/check-creative-google.mjs YYYY-MM
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {pathToFileURL} from "node:url";
import {currentReportingDate} from "../reporting/calendar.js";
import {CREATIVE_COLUMN_METRICS} from "../reporting/creative-model.js";
import {syncCreativeSheet} from "../reporting/creative-sheet-sync.js";
import {syncCreativeGa4Reporting} from "../reporting/creative-ga4.js";

const serviceAccount = "37770648166-compute@developer.gserviceaccount.com";

async function readToken() {
  let source;
  try {
    const result = await promisify(execFile)("gcloud", [
      "auth", "print-access-token", "--quiet",
    ], {timeout: 30000});
    source = result.stdout.trim();
  } catch (error) {
    throw new Error(error.code === "ENOENT" ? "Google Cloud CLI is unavailable." :
      "Google Cloud CLI could not authenticate its active account.");
  }
  const response = await fetch(
      "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/" +
      serviceAccount + ":generateAccessToken", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
        headers: {Authorization: "Bearer " + source, "Content-Type": "application/json"},
        body: JSON.stringify({lifetime: "300s", scope: [
          "https://www.googleapis.com/auth/spreadsheets.readonly",
          "https://www.googleapis.com/auth/analytics.readonly",
        ]}),
      });
  if (!response.ok) {
    throw new Error(`Service account impersonation returned HTTP ${response.status}.`);
  }
  const {accessToken} = await response.json();
  if (!accessToken) throw new Error("Service account impersonation returned no token.");
  return accessToken;
}

export async function checkCreativeGoogle({month, env = process.env, now = new Date(),
  getToken = readToken, fetchImpl = fetch}) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      month >= currentReportingDate(now).slice(0, 7)) {
    throw new Error("Supply a completed reporting month in YYYY-MM format.");
  }
  const spreadsheetId = env.REPORTING_CREATIVE_SHEET_ID?.trim();
  const websitePropertyId = env.REPORTING_GA4_WEBSITE_PROPERTY_ID?.trim();
  const centralPropertyId = env.REPORTING_GA4_CENTRAL_PROPERTY_ID?.trim();
  if (!spreadsheetId || !websitePropertyId || !centralPropertyId) {
    throw new Error("Set the tracker ID and both GA4 property IDs.");
  }

  const token = await getToken();
  const getAccessToken = () => token;
  const sheetNow = new Date(month + "-01T12:00:00Z");
  // Replay the scheduled sheet reader's window immediately after month close.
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

  let sheetValues = {};
  let ga4Values = {};
  const [sheet, ga4] = await Promise.allSettled([
    syncCreativeSheet({spreadsheetId, now: sheetNow, getAccessToken, fetchImpl,
      saveSnapshot: ({date, values}) => {
        if (date.slice(0, 7) === month) sheetValues = values;
      }}),
    syncCreativeGa4Reporting({websitePropertyId, centralPropertyId,
      month, now, getAccessToken, fetchImpl: fetchGa4,
      saveSnapshot: ({values}) => {
        ga4Values = values;
      }}),
  ]);
  // A denied property can reject the combined report before the other replies.
  await Promise.allSettled(pending);
  const comparison = ["B", "C", "D", "AB", "AC"].map((column) => {
    const metric = CREATIVE_COLUMN_METRICS[column];
    const tracker = sheetValues[metric] ?? null;
    const native = ga4Values[metric] ?? null;
    let status = "source unavailable";
    if (sheet.status === "fulfilled" && ga4.status === "fulfilled") {
      if (tracker === null) status = "missing tracker value";
      else status = tracker === native ? "match" : "different";
    }
    return {metric, tracker, ga4: native, status};
  });
  const matched = comparison.every((row) => row.status === "match");

  return {month, serviceAccount, status: matched ? "matched" : "needs review",
    sheet: sheet.status === "fulfilled" ?
      {observationsForMonth: Object.keys(sheetValues).length,
        invalidAcrossTracker: sheet.value.invalid} : {error: safeError(sheet.reason)},
    ga4: {properties: observed, ...(ga4.status === "rejected" ?
      {error: safeError(ga4.reason)} : {observationsForMonth: comparison.length})},
    comparison};
}

function safeError(error) {
  // SyntaxError can include part of a provider's response body.
  if (error instanceof SyntaxError) return "The provider returned invalid JSON.";
  if (error instanceof TypeError) return "Could not complete the provider request.";
  return error.message;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await checkCreativeGoogle({month: process.argv[2]});
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== "matched") process.exitCode = 1;
  } catch (error) {
    console.error(safeError(error));
    process.exitCode = 1;
  }
}
