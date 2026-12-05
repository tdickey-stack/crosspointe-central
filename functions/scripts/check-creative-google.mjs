// Run from the repository root with Node 22+, an authenticated gcloud CLI,
// and permission to impersonate the reporting service account:
// node --env-file=functions/.env.reporting-pilot.local functions/scripts/check-creative-google.mjs YYYY-MM
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {pathToFileURL} from "node:url";
import {verifyCreativeSources} from "../reporting/creative-verification.js";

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
  let token;
  function sharedToken() {
    token ??= Promise.resolve().then(getToken);
    return token;
  }
  const result = await verifyCreativeSources({month, env, now, fetchImpl,
    getAccessToken: sharedToken});
  // Keep CLI authentication failures actionable without exposing SDK errors.
  if (token) await token;
  return {...result, serviceAccount};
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
