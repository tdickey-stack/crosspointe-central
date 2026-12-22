import {appendFile, readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {parse as parseFirebaseEnv} from "firebase-tools/lib/functions/env.js";
import {GoogleAuth} from "google-auth-library";

const resource = "projects/crosspointe-central/locations/us-central1/functions/centralSermonWebhook";
const filters = {
  SERMON_FACEBOOK_POST_ID: /^\d{1,32}_\d{1,32}$/,
  SERMON_INSTAGRAM_MEDIA_ID: /^\d{1,32}$/,
  SERMON_YOUTUBE_VIDEO_ID: /^[A-Za-z0-9_-]{11}$/,
};
const routes = ["SOCIAL_SERMON_FALLBACK", "SOCIAL_SERMON_DMS", "SOCIAL_KEYWORD_REPLIES"];
const blankOnly = new Set([
  "SERMON_REPLY_FROM", "SERMON_TEST_FACEBOOK_AUTHOR_ID", "SERMON_TEST_INSTAGRAM_AUTHOR_ID",
]);

class ReleaseError extends Error {}

function checkedStart(deployed, key) {
  const value = deployed[key];
  const start = typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(start) || start > Date.now() || new Date(start).toISOString() !== value) {
    throw new ReleaseError("Invalid or missing deployed " + key + ".");
  }
  return value;
}

// A Firebase deploy with a dotenv file replaces the deployed environment.
// Public clip selectors are preserved by default. Only the production workflow
// opts into retaining an already live social reply configuration.
export async function prepareSermonRelease({
  enableKeywordCreation = false,
  preserveLiveSermon = false,
  envFile = new URL("../.env", import.meta.url),
  auth = new GoogleAuth({scopes: ["https://www.googleapis.com/auth/cloud-platform"]}),
} = {}) {
  const source = await readFile(envFile, "utf8");
  const {envs: local, errors} = parseFirebaseEnv(source);
  if (errors.length) throw new ReleaseError("Could not parse the Functions environment.");
  // Only the main release opts into admin-confirmed, create-only SMS.
  // A false value in the deployment environment remains a kill switch.
  for (const key of ["KEYWORD_SMS_CREATION", "KEYWORD_WORKFLOW_ENROLLMENT",
    "SOCIAL_OPTIN_SMS_ENABLED",
    "SOCIAL_OPTIN_EMAIL_ENABLED", "SOCIAL_OPTIN_NEWSLETTER_ENABLED"]) {
    if (key === "KEYWORD_SMS_CREATION" && enableKeywordCreation === true &&
        local[key] === "true") continue;
    if (local[key] && local[key] !== "false") {
      throw new ReleaseError("Shared releases require keyword delivery and signup writes disabled.");
    }
  }
  const mode = "SERMON_REPLY_MODE";
  const analytics = "KEYWORD_ANALYTICS_FROM";
  if (local[analytics] || (local.KEYWORD_TRACK_LINKS && local.KEYWORD_TRACK_LINKS !== "false")) {
    throw new ReleaseError("Shared releases cannot start social measurement or track links locally.");
  }
  for (const key of routes) {
    if (local[key] && local[key] !== "false") {
      throw new ReleaseError("Shared releases support only disabled social replies in local settings.");
    }
  }
  for (const key of Object.keys(local)) {
    if (!key.startsWith("SERMON_") || Object.hasOwn(filters, key)) continue;
    if (key === mode && local[key] === "off") continue;
    if (blankOnly.has(key) && local[key] === "") continue;
    throw new ReleaseError("Shared releases support only SERMON filters and disabled replies in local settings.");
  }

  let response;
  try {
    response = await auth.request({
      method: "GET", url: "https://cloudfunctions.googleapis.com/v2/" + resource,
      params: {fields: "serviceConfig/environmentVariables"},
      timeout: 15000, validateStatus: () => true,
    });
  } catch {
    // The provider error may include credentials or environment contents.
    throw new ReleaseError("Could not read the deployed SERMON settings.");
  }
  const deployed = response.data?.serviceConfig?.environmentVariables;
  if (response.status !== 200 || !deployed || typeof deployed !== "object" || Array.isArray(deployed)) {
    throw new ReleaseError("Could not read the deployed SERMON settings.");
  }

  const additions = [];
  if (enableKeywordCreation === true && !Object.hasOwn(local, "KEYWORD_SMS_CREATION")) {
    additions.push("KEYWORD_SMS_CREATION=true");
  }
  for (const [key, pattern] of Object.entries(filters)) {
    // Explicit empty strings disable a filter. Missing settings must not
    // silently turn off a configured webhook during an unrelated release.
    const value = local[key] ?? deployed[key];
    if (typeof value !== "string" || (value !== "" && !pattern.test(value))) {
      throw new ReleaseError("Invalid or missing " + key + ".");
    }
    if (!Object.hasOwn(local, key)) additions.push(key + "=" + value);
  }
  // Keep historical coverage when replies pause. The receiver only records
  // live requests. Never derive the measurement start from a reply restart.
  if (preserveLiveSermon === true && Object.hasOwn(deployed, analytics) && deployed[analytics] !== "") {
    if (Object.hasOwn(local, analytics)) {
      throw new ReleaseError("Omit KEYWORD_ANALYTICS_FROM to preserve deployed measurement.");
    }
    additions.push(analytics + "=" + checkedStart(deployed, analytics));
    // Preserve an explicit opt-in only after measurement has started.
    // An explicit local false remains an emergency stop for new links.
    if (deployed.KEYWORD_TRACK_LINKS === "true" && !Object.hasOwn(local, "KEYWORD_TRACK_LINKS")) {
      additions.push("KEYWORD_TRACK_LINKS=true");
    }
  }
  if (preserveLiveSermon === true && deployed[mode] === "live" &&
      !Object.hasOwn(local, mode) && !Object.hasOwn(local, "SERMON_REPLY_FROM")) {
    // Match the receiver's freshness check. Never invent or reset a cutoff.
    const value = checkedStart(deployed, "SERMON_REPLY_FROM");
    additions.push(mode + "=live", "SERMON_REPLY_FROM=" + value);
    for (const key of routes) {
      if (!Object.hasOwn(local, key) && deployed[key] === "true") additions.push(key + "=true");
    }
  } else if (!Object.hasOwn(local, mode)) {
    additions.push(mode + "=off");
  }
  if (!additions.length) return;
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const prefix = source && !source.endsWith("\n") ? newline : "";
  await appendFile(envFile, prefix + additions.join(newline) + newline);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await prepareSermonRelease({
      enableKeywordCreation: process.argv.includes("--enable-keyword-creation"),
      preserveLiveSermon: process.argv.includes("--preserve-live-sermon"),
    });
    console.log("SERMON release settings prepared.");
  } catch (error) {
    console.error(error instanceof ReleaseError ? error.message : "Could not prepare SERMON settings.");
    process.exitCode = 1;
  }
}
