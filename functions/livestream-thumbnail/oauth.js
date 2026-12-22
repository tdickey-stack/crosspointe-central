import {explainInvalidSecret} from "./secret-diagnostic.js";

// Read on demand so a missing grant never blocks unrelated deployments.
async function credentials() {
  const {GoogleAuth} = await import("google-auth-library");
  const auth = new GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  const project = await auth.getProjectId();
  const client = await auth.getClient();
  const result = await client.request({
    url: "https://secretmanager.googleapis.com/v1/projects/" + project +
      "/secrets/CENTRAL_YOUTUBE_THUMBNAIL_OAUTH/versions/latest:access",
    timeout: 5000, retry: false,
  });
  const bytes = Buffer.from(result.data.payload.data, "base64");
  return parseThumbnailSecret(bytes.toString("utf8"));
}

// Only fixed, local guidance may cross the admin API boundary. Transport,
// Secret Manager, and Google OAuth errors can include credential material.
class AccessProblem extends Error {}

export function parseThumbnailSecret(text) {
  try {
    return JSON.parse(text);
  } catch {
    // Never propagate the parser error. It can quote the credential itself.
    throw new AccessProblem(explainInvalidSecret(text));
  }
}

export function accessGuidance(error) {
  return error instanceof AccessProblem ? error.message :
    "Unable to check YouTube access. Try again in a few minutes.";
}

async function readGrant(read) {
  let grant;
  try {
    grant = await read();
  } catch (error) {
    if (error instanceof AccessProblem) throw error;
    if (error instanceof SyntaxError) {
      throw new AccessProblem("The thumbnail secret is not valid JSON. " +
          "Check the latest version in Secret Manager.");
    }
    const status = error?.response?.status || error?.code;
    if (status === 403) {
      throw new AccessProblem("Secret Manager denied access. Check the " +
          "runtime service account’s Secret Accessor role.");
    }
    if (status === 404) {
      throw new AccessProblem("Secret Manager could not find " +
          "CENTRAL_YOUTUBE_THUMBNAIL_OAUTH or its latest version.");
    }
    throw new AccessProblem("Central could not read the thumbnail secret. " +
        "Check that the latest version is enabled and try again.");
  }
  const keys = ["client_id", "client_secret", "refresh_token"];
  const missing = keys.filter((key) =>
    typeof grant?.[key] !== "string" || !grant[key].trim());
  if (missing.length) {
    throw new AccessProblem("Missing or invalid thumbnail secret fields " +
        "(" + missing.join(", ") + "). Check the JSON in Secret Manager.");
  }
  return Object.fromEntries(keys.map((key) => [key, grant[key].trim()]));
}

async function requestJson(send, url, options, label) {
  try {
    const res = await send(url, {...options,
      signal: AbortSignal.timeout(8000), redirect: "error"});
    return {ok: res.ok, data: await res.json(), status: res.status};
  } catch {
    throw new AccessProblem(label + " did not respond as expected. " +
        "Try again in a few minutes.");
  }
}

async function lookupScopes(token) {
  const {OAuth2Client} = await import("google-auth-library");
  return (await new OAuth2Client().getTokenInfo(token)).scopes;
}

async function verifyGrant(token, lookup) {
  let scopes;
  try {
    // Refresh responses can omit scope. Still require proof of both grants.
    scopes = new Set(token.scope?.trim() ? token.scope.trim().split(/\s+/) :
      await lookup(token.access_token));
  } catch {
    throw new AccessProblem("Google did not confirm the YouTube scopes. " +
        "Check the offline grant and retry.");
  }
  const missing = ["youtube.readonly", "youtube.upload"].filter((scope) =>
    !scopes.has("https://www.googleapis.com/auth/" + scope));
  if (missing.length) {
    throw new AccessProblem("Missing YouTube scopes (" + missing.join(", ") +
        "). Grant read and upload access and replace the refresh token.");
  }
}

async function verifyChannel(send, token, channelId) {
  const {ok, data, status} = await requestJson(send,
      "https://youtube.googleapis.com/youtube/v3/channels?part=id&mine=true",
      {headers: {Authorization: "Bearer " + token}}, "YouTube channel lookup");
  if (!ok) {
    const reason = data?.error?.errors?.[0]?.reason;
    if (reason === "accessNotConfigured" ||
        data?.error?.details?.some((d) => d.reason === "SERVICE_DISABLED")) {
      throw new AccessProblem("Enable YouTube Data API v3 in the OAuth " +
          "client’s project.");
    }
    if (reason === "quotaExceeded") {
      throw new AccessProblem("YouTube quota exceeded. Retry after it resets.");
    }
    throw new AccessProblem("YouTube channel lookup failed (HTTP " +
        status + "). Check the channel owner’s authorization.");
  }
  if (!Array.isArray(data?.items) ||
      !data.items.some((item) => item?.id === channelId)) {
    throw new AccessProblem("Google accepted the token but did not return " +
        "CrossPointe’s channel. Sign in as the owner, select CrossPointe " +
        "and save the new refresh token.");
  }
}

export async function thumbnailToken(channelId, read = credentials,
    send = fetch, lookup = lookupScopes) {
  const grant = await readGrant(read);
  const {ok, data, status} = await requestJson(send,
      "https://oauth2.googleapis.com/token", {
        method: "POST",
        body: new URLSearchParams({...grant, grant_type: "refresh_token"}),
      }, "Google OAuth");
  if (!ok || !data?.access_token) {
    if (data?.error === "invalid_grant") {
      throw new AccessProblem("Google rejected the refresh token " +
          "(invalid_grant). Replace it with an offline refresh token " +
          "from the same OAuth client.");
    }
    if (data?.error === "invalid_client") {
      throw new AccessProblem("Google rejected the OAuth client " +
          "(invalid_client). Check that the client ID and secret match.");
    }
    throw new AccessProblem("Google could not refresh the YouTube token " +
        "(HTTP " + status + "). Check the OAuth client and retry.");
  }
  await verifyGrant(data, lookup);
  if (channelId) await verifyChannel(send, data.access_token, channelId);
  return data.access_token;
}
