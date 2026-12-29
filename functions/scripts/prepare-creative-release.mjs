import {appendFile, readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {parse as parseFirebaseEnv} from "firebase-tools/lib/functions/env.js";
import {GoogleAuth} from "google-auth-library";

const resource = "projects/crosspointe-central/locations/us-central1/functions/centralReportingCreativeSync";
const numericId = /^[1-9]\d{0,31}$/;
const zoneName = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;
const allowed = {
  REPORTING_CREATIVE_SHEET_ID: /^[A-Za-z0-9_-]{1,256}$/,
  REPORTING_GA4_WEBSITE_PROPERTY_ID: numericId,
  REPORTING_GA4_CENTRAL_PROPERTY_ID: numericId,
  REPORTING_YOUTUBE_CHANNEL_ID: /^UC[A-Za-z0-9_-]{22}$/,
  REPORTING_YOUTUBE_CLIENT_ID: /^\d{1,32}(?:-[A-Za-z0-9_-]{1,128})?\.apps\.googleusercontent\.com$/,
  REPORTING_FACEBOOK_PAGE_ID: numericId,
  REPORTING_INSTAGRAM_ACCOUNT_ID: numericId,
  REPORTING_INSTAGRAM_TIME_ZONE: zoneName,
  REPORTING_INSTAGRAM_LOGIN: /^(?:facebook|instagram)$/,
  REPORTING_TIKTOK_ADMIN_UID: /^[\w-]{1,128}$/,
  REPORTING_TIKTOK_ACCOUNT_ID: /^[\w-]{1,256}$/,
  REPORTING_TIKTOK_METRICS: /^(?:views|likes|comments|shares|new|net)(?:,(?:views|likes|comments|shares|new|net)){0,5}$/,
  REPORTING_CLEARSTREAM_ACCOUNT_ID: numericId,
  REPORTING_CLEARSTREAM_TIME_ZONE: zoneName,
};

class ReleaseError extends Error {}

function valid(value, pattern) {
  if (value === "") return true;
  if (typeof value !== "string" || value.length > 256 || !pattern.test(value)) return false;
  if (pattern === zoneName) {
    try {
      new Intl.DateTimeFormat("en-US", {timeZone: value});
    } catch {
      return false;
    }
  }
  return true;
}

export async function prepareCreativeRelease({
  envFile = new URL("../.env", import.meta.url),
  auth = new GoogleAuth({scopes: ["https://www.googleapis.com/auth/cloud-platform"]}),
} = {}) {
  let response;
  try {
    response = await auth.request({
      url: "https://cloudfunctions.googleapis.com/v2/" + resource,
      method: "GET", params: {fields: "name,serviceConfig/environmentVariables"},
      timeout: 15000, validateStatus: () => true,
    });
  } catch {
    throw new ReleaseError("Could not read deployed Creative reporting settings.");
  }
  if (response.status === 404) return {firstDeploy: true, added: 0};
  if (response.status !== 200) {
    const status = Number.isInteger(response.status) && response.status >= 100 && response.status <= 599 ?
      " (HTTP " + response.status + ")" : "";
    throw new ReleaseError("Could not read deployed Creative reporting settings" + status + ".");
  }
  const deployed = response.data?.serviceConfig?.environmentVariables ?? {};
  if (typeof response.data?.name !== "string" || typeof deployed !== "object" || Array.isArray(deployed)) {
    throw new ReleaseError("Unexpected Creative reporting function metadata.");
  }

  const source = await readFile(envFile, "utf8");
  // Use the deploying CLI's grammar, including quoted multiline secrets and
  // explicit empty assignments. Its diagnostics can contain the source line.
  const {envs: local, errors} = parseFirebaseEnv(source);
  if (errors.length) throw new ReleaseError("Could not parse the Functions environment.");
  const additions = [];
  for (const [key, pattern] of Object.entries(allowed)) {
    if (Object.hasOwn(local, key) || !Object.hasOwn(deployed, key)) continue;
    const value = deployed[key];
    if (!valid(value, pattern)) throw new ReleaseError("Invalid deployed setting for " + key + ".");
    additions.push(key + "=" + value);
  }
  if (additions.length) {
    const newline = source.includes("\r\n") ? "\r\n" : "\n";
    const prefix = source && !source.endsWith("\n") ? newline : "";
    await appendFile(envFile, prefix + additions.join(newline) + newline);
  }
  return {firstDeploy: false, added: additions.length};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const {firstDeploy, added} = await prepareCreativeRelease();
    console.log(firstDeploy ? "Creative reporting has no previous deployment." :
      `Preserved ${added} deployed Creative reporting settings.`);
  } catch (error) {
    console.error(error instanceof ReleaseError ? error.message : "Could not prepare the Functions environment.");
    process.exitCode = 1;
  }
}
