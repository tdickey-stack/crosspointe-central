#!/usr/bin/env node

import {spawnSync} from "node:child_process";
import {createHash, randomBytes} from "node:crypto";
import {once} from "node:events";
import {constants} from "node:fs";
import {appendFile, readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseEnv} from "node:util";
import {CREATIVE_YOUTUBE_CHANNEL_ID} from "../reporting/creative-youtube.js";

const project = "crosspointe-central";
const projectNumber = "37770648166";
const collector = `serviceAccount:${projectNumber}-compute@developer.gserviceaccount.com`;
const accessor = "roles/secretmanager.secretAccessor";
const clientLabel = "creative-youtube-oauth-client";
const clientSecretName = "REPORTING_YOUTUBE_CLIENT_SECRET";
const refreshTokenName = "REPORTING_YOUTUBE_REFRESH_TOKEN";
const secretNames = [clientSecretName, refreshTokenName];
const provider = "https://www.googleapis.com/auth/";
const scopes = [provider + "youtube.readonly", provider + "yt-analytics.readonly"];
const callbackPath = "/oauth2/callback";
const envFile = fileURLToPath(new URL(`../.env.${project}`, import.meta.url));

async function loadClient(path) {
  let client;
  try {
    client = JSON.parse(await readFile(path, "utf8"))?.installed;
  } catch {
    throw new Error("Could not read the downloaded Google Desktop OAuth client JSON.");
  }
  if (typeof client?.client_id !== "string" ||
      !/^[\w-]+\.apps\.googleusercontent\.com$/.test(client.client_id) ||
      typeof client.client_secret !== "string" || !client.client_secret.trim() ||
      client.project_id !== project) {
    throw new Error(`Use a dedicated Desktop OAuth client downloaded from ${project}.`);
  }
  return {id: client.client_id, secret: client.client_secret};
}

function reply(response, status, message, headers = {}) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Content-Type": "text/plain; charset=utf-8",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  response.end(message);
}

export async function authorize(clientId, {showUrl = console.log, timeoutMs = 300_000,
  createListener = createServer} = {}) {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  let origin;
  let redirectUri;
  let authUrl;
  let handlingCallback = false;
  let complete;
  const callback = new Promise((done) => {
    complete = done;
  });
  const server = createListener((request, response) => {
    if (!origin || request.method !== "GET" ||
        request.headers.host !== new URL(origin).host || !request.url?.startsWith("/")) {
      return reply(response, 400, "Invalid request.");
    }
    const url = URL.parse(request.url, origin);
    if (url?.origin !== origin) return reply(response, 400, "Invalid request.");
    if (url.pathname === "/start") {
      return reply(response, 302, "Redirecting to Google.", {Location: authUrl});
    }
    if (url.pathname !== callbackPath) return reply(response, 404, "Not found.");
    const states = url.searchParams.getAll("state");
    const codes = url.searchParams.getAll("code");
    if (states.length !== 1 || states[0] !== state) {
      return reply(response, 400, "This authorization response does not match this run.");
    }
    if (handlingCallback) return reply(response, 409, "Authorization was already received.");
    if (url.searchParams.has("error")) {
      handlingCallback = true;
      response.once("finish", () => complete({error: "Google did not grant authorization."}));
      reply(response, 400, "Authorization was declined. Return to the terminal.");
      return;
    }
    if (codes.length !== 1 || !codes[0]) return reply(response, 400, "Missing authorization code.");
    handlingCallback = true;
    response.once("finish", () => complete({code: codes[0]}));
    reply(response, 200, "Authorization received. Close this tab and return to the terminal.");
  });
  let timer;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    origin = `http://127.0.0.1:${server.address().port}`;
    redirectUri = origin + callbackPath;
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({client_id: clientId, redirect_uri: redirectUri,
      response_type: "code", scope: scopes.join(" "), access_type: "offline",
      prompt: "consent", state, code_challenge: challenge, code_challenge_method: "S256"});
    authUrl = url.toString();
    timer = setTimeout(() => complete({error: "YouTube authorization timed out."}), timeoutMs);
    server.on("error", () => complete({error: "The loopback authorization listener failed."}));
    showUrl(`Open ${origin}/start on this computer and authorize the CrossPointe YouTube channel.`);
    const result = await callback;
    if (result.error) throw new Error(result.error);
    return {...result, verifier, redirectUri};
  } catch (error) {
    if (!origin) throw new Error("Could not start the loopback authorization listener.");
    throw error;
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}

async function providerJson(fetchImpl, label, url, options) {
  let response;
  try {
    response = await fetchImpl(url, {...options, redirect: "error",
      signal: AbortSignal.timeout(30_000)});
  } catch {
    throw new Error(`${label} could not reach Google.`);
  }
  if (!response.ok) throw new Error(`${label} failed (HTTP ${response.status}).`);
  try {
    return await response.json();
  } catch {
    throw new Error(`${label} returned an unreadable response.`);
  }
}

async function verifyGrant(client, {code, verifier, redirectUri}, fetchImpl) {
  const token = (label, fields) => providerJson(fetchImpl, label,
      "https://oauth2.googleapis.com/token", {method: "POST",
        headers: {"Content-Type": "application/x-www-form-urlencoded"},
        body: new URLSearchParams({client_id: client.id, client_secret: client.secret, ...fields})});
  const grant = await token("YouTube authorization code exchange", {
    code, code_verifier: verifier, redirect_uri: redirectUri, grant_type: "authorization_code",
  });
  const refreshToken = grant?.refresh_token;
  if (typeof refreshToken !== "string" || !refreshToken.trim()) {
    throw new Error("Google did not return an offline refresh token. Repeat consent for the dedicated app.");
  }
  const granted = new Set(String(grant.scope ?? "").trim().split(/\s+/));
  if (granted.size !== scopes.length || !scopes.every((scope) => granted.has(scope))) {
    throw new Error("Grant both requested read-only YouTube scopes to the dedicated app.");
  }
  const refreshed = await token("YouTube offline token verification", {
    refresh_token: refreshToken, grant_type: "refresh_token",
  });
  if (typeof refreshed?.access_token !== "string" || !refreshed.access_token.trim()) {
    throw new Error("Google did not return an access token for the offline grant.");
  }
  const headers = {Authorization: `Bearer ${refreshed.access_token}`};
  const channels = await providerJson(fetchImpl,
      "YouTube Data API v3 owner check. Enable YouTube Data API v3 on the OAuth project if needed",
      "https://youtube.googleapis.com/youtube/v3/channels?part=id&mine=true", {headers});
  if (!Array.isArray(channels?.items) || !channels.items.some((item) =>
    item?.id === CREATIVE_YOUTUBE_CHANNEL_ID)) {
    throw new Error(`Authorize as an owner of CrossPointe’s YouTube channel (${CREATIVE_YOUTUBE_CHANNEL_ID}).`);
  }
  const date = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const reports = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
  reports.search = new URLSearchParams({ids: `channel==${CREATIVE_YOUTUBE_CHANNEL_ID}`,
    startDate: date, endDate: date, metrics: "views"});
  await providerJson(fetchImpl, "YouTube Analytics API access check", reports, {headers});
  return refreshToken;
}

function gcloud(args, {input, missingOk = false} = {}) {
  const result = spawnSync("gcloud", [...args, `--project=${project}`, "--quiet", "--format=json"], {
    input, encoding: "utf8", timeout: 60_000,
    env: {...process.env, CLOUDSDK_CORE_LOG_HTTP: "false", CLOUDSDK_CORE_DISABLE_FILE_LOGGING: "true"},
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (result.error?.code === "ENOENT") {
    throw new Error("Install the Google Cloud CLI and sign in with an authorized account.");
  }
  if (missingOk && /\bNOT_FOUND\b/.test(result.stderr ?? "")) return undefined;
  if (result.error || result.status !== 0) {
    throw new Error(`Google Cloud CLI failed during ${args.slice(0, 3).join(" ")}. Check sign-in, IAM and connectivity.`);
  }
  try {
    return result.stdout.trim() ? JSON.parse(result.stdout) : undefined;
  } catch {
    throw new Error("Google Cloud CLI returned an unreadable response.");
  }
}

function checkSecretClient(runCloud, name, fingerprint) {
  const record = runCloud(["secrets", "describe", name], {missingOk: true});
  if (record && record.labels?.[clientLabel] !== fingerprint) {
    throw new Error(`${name} already exists outside this OAuth client’s enrollment. Its versions were left untouched.`);
  }
  return record;
}

function prepareSecret(runCloud, name, fingerprint) {
  if (!checkSecretClient(runCloud, name, fingerprint)) {
    runCloud(["secrets", "create", name, "--replication-policy=automatic",
      `--labels=${clientLabel}=${fingerprint}`]);
  }
  const policy = runCloud(["secrets", "get-iam-policy", name]);
  const alreadyBound = policy?.bindings?.some(({role, members, condition}) =>
    role === accessor && !condition && members?.includes(collector));
  if (!alreadyBound) {
    runCloud(["secrets", "add-iam-policy-binding", name, `--member=${collector}`,
      `--role=${accessor}`, "--condition=None"]);
  }
}

async function envUpdate(path, entries) {
  let content = "";
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("Could not read the project Functions environment file.");
  }
  const current = parseEnv(content);
  const additions = [];
  for (const [key, value] of Object.entries(entries)) {
    if (current[key] && current[key] !== value) {
      throw new Error(`${key} already names a different configuration. Review the project Functions environment file.`);
    }
    if (!current[key]) additions.push(`${key}=${value}`);
  }
  if (!additions.length) return undefined;
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const prefix = content && !content.endsWith("\n") ? newline : "";
  return prefix + additions.join(newline) + newline;
}

async function saveEnv(path, entries) {
  const additions = await envUpdate(path, entries);
  if (additions === undefined) return;
  const flag = constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW;
  await appendFile(path, additions, {flag, mode: 0o600});
}

export async function setupYouTube(path, {fetchImpl = fetch, getCode = authorize,
  runCloud = gcloud, settingsPath = envFile} = {}) {
  const client = await loadClient(path);
  const entries = {REPORTING_YOUTUBE_CHANNEL_ID: CREATIVE_YOUTUBE_CHANNEL_ID,
    REPORTING_YOUTUBE_CLIENT_ID: client.id};
  const fingerprint = createHash("sha256").update(client.id).digest("hex").slice(0, 40);
  await envUpdate(settingsPath, entries);
  const metadata = runCloud(["projects", "describe", project]);
  if (String(metadata?.projectNumber) !== projectNumber) {
    throw new Error(`Google Cloud CLI did not verify the ${project} project.`);
  }
  for (const name of secretNames) checkSecretClient(runCloud, name, fingerprint);

  const refreshToken = await verifyGrant(client, await getCode(client.id), fetchImpl);
  for (const name of secretNames) prepareSecret(runCloud, name, fingerprint);
  // Both Secret Manager resources must belong to the same OAuth client. This
  // keeps retries and any interruption between version writes on one client.
  try {
    runCloud(["secrets", "versions", "add", clientSecretName, "--data-file=-"], {input: client.secret});
    runCloud(["secrets", "versions", "add", refreshTokenName, "--data-file=-"], {input: refreshToken});
  } catch {
    throw new Error("Secret Manager did not confirm both versions. The local settings were left untouched. Retry with the same Desktop OAuth client after checking Google Cloud access and connectivity.");
  }
  try {
    await saveEnv(settingsPath, entries);
  } catch {
    throw new Error("Secret Manager accepted both versions, but the local settings could not be saved. Check the Functions environment file and retry with the same Desktop OAuth client.");
  }
}

async function main([path, ...rest]) {
  if (!path || path === "--help" || rest.length) {
    console.log("Usage: node functions/scripts/setup-creative-youtube.mjs <desktop-oauth-client.json>");
    if (path !== "--help") process.exitCode = 1;
    return;
  }
  await setupYouTube(path);
  console.log(`Verified YouTube owner access and saved the provider credentials in ${project} Secret Manager.`);
  console.log(`Saved the two public YouTube settings in functions/.env.${project}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
