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
const pilotOnly = new Set([
  "SERMON_REPLY_FROM", "SERMON_TEST_FACEBOOK_AUTHOR_ID", "SERMON_TEST_INSTAGRAM_AUTHOR_ID",
]);

class ReleaseError extends Error {}

// A Firebase deploy with a dotenv file replaces the deployed environment.
// Carry over only the public clip selectors. Never inherit a sending session.
export async function prepareSermonRelease({
  enableKeywordCreation = false,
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
  for (const key of Object.keys(local)) {
    if (!key.startsWith("SERMON_") || Object.hasOwn(filters, key)) continue;
    if (key === mode && local[key] === "off") continue;
    if (pilotOnly.has(key) && local[key] === "") continue;
    throw new ReleaseError("Shared releases support only the three SERMON filters and reply mode off.");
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
  if (!Object.hasOwn(local, mode)) additions.push(mode + "=off");
  if (!additions.length) return;
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const prefix = source && !source.endsWith("\n") ? newline : "";
  await appendFile(envFile, prefix + additions.join(newline) + newline);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await prepareSermonRelease({
      enableKeywordCreation: process.argv.includes("--enable-keyword-creation"),
    });
    console.log("SERMON settings prepared with automatic replies off.");
  } catch (error) {
    console.error(error instanceof ReleaseError ? error.message : "Could not prepare SERMON settings.");
    process.exitCode = 1;
  }
}
