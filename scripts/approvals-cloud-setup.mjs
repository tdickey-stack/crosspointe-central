#!/usr/bin/env node
import {createRequire} from "node:module";
import {resolve} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {pathToFileURL} from "node:url";
import {parseArgs} from "node:util";

const PROJECT_ID = "crosspointe-central";
const PROJECT_NUMBER = "37770648166";
const BUCKET = "crosspointe-central.firebasestorage.app";
const ACCOUNT_ID = "central-approvals";
const ACCOUNT_EMAIL = `${ACCOUNT_ID}@${PROJECT_ID}.iam.gserviceaccount.com`;
const MEMBER = `serviceAccount:${ACCOUNT_EMAIL}`;
const STORAGE_RULES_MEMBER = `serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-firebasestorage.iam.gserviceaccount.com`;
// Cross-service Storage Rules require this Google-managed agent's read-only
// Firestore role, not an additional role on the Approvals runtime account.
// https://firebase.google.com/docs/rules/manage-deploy#manage_permissions_for_cross-service
const STORAGE_RULES_ROLE = "roles/firebaserules.firestoreServiceAgent";
const DEFAULT_ORIGIN = "https://central.crosspointe.tv";
const GOOGLE_HOSTS = new Set([
  "serviceusage.googleapis.com", "cloudresourcemanager.googleapis.com", "iam.googleapis.com",
  "secretmanager.googleapis.com", "storage.googleapis.com",
]);
const APIS = ["transcoder.googleapis.com", "iamcredentials.googleapis.com"];
const SECRETS = ["CENTRAL_GMAIL_CLIENT_SECRET", "CENTRAL_GMAIL_REFRESH_TOKEN", "CENTRAL_PUMBLE_APP_KEY", "CENTRAL_PUMBLE_BOT_TOKEN"];
const PROJECT_ROLES = [
  "roles/datastore.user", "roles/firebaseauth.viewer", "roles/eventarc.eventReceiver",
  "roles/logging.logWriter", "roles/transcoder.admin",
];
const SIGNING_ROLE = "roles/iam.serviceAccountTokenCreator";
const ACCOUNT_COLLECTION = `https://iam.googleapis.com/v1/projects/${PROJECT_ID}/serviceAccounts`;
const ACCOUNT_URL = `${ACCOUNT_COLLECTION}/${encodeURIComponent(ACCOUNT_EMAIL)}`;
const BUCKET_URL = `https://storage.googleapis.com/storage/v1/b/${BUCKET}`;
const SERVICE_USAGE = "https://serviceusage.googleapis.com/v1";
const CORS_METHODS = ["GET", "HEAD"];
const CORS_HEADERS = ["Range", "Accept-Ranges", "Content-Range"];
const POLICY_OPTIONS = {options: {requestedPolicyVersion: 3}};
const CLOUD_PLATFORM = "https://www.googleapis.com/auth/cloud-platform";

class SetupError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function validateOrigin(origin) {
  if (typeof origin !== "string" || !(
    origin === DEFAULT_ORIGIN || origin === `https://${PROJECT_ID}.web.app` ||
    /^https:\/\/crosspointe-central--approvals-[a-z0-9]{1,30}\.web\.app$/.test(origin)
  )) {
    throw new SetupError("Choose an exact HTTPS Central, project Hosting, or Approvals preview origin.");
  }
  return origin;
}

function missingGrants(policy, grants) {
  if (!policy || typeof policy.etag !== "string" || !policy.etag ||
    (policy.bindings && !Array.isArray(policy.bindings))) {
    throw new SetupError("Google returned an IAM policy without a usable concurrency token.");
  }
  if (policy.version !== 3 && policy.bindings?.some(({condition}) => condition)) {
    throw new SetupError("Google returned a conditional IAM policy without version 3.");
  }
  return grants.filter(({role, member}) => !(policy.bindings || []).some((binding) =>
    binding.role === role && !binding.condition && binding.members.includes(member)));
}

export function mergePolicy(policy, roles) {
  return mergePolicyGrants(policy, roles.map((role) => ({role, member: MEMBER})));
}

function mergePolicyGrants(policy, grants) {
  const additions = missingGrants(policy, grants);
  if (!additions.length) return policy;
  const bindings = [...(policy.bindings || [])];
  for (const {role, member} of additions) {
    const index = bindings.findIndex((binding) => binding.role === role && !binding.condition);
    if (index < 0) bindings.push({role, members: [member]});
    else bindings[index] = {...bindings[index], members: [...bindings[index].members, member]};
  }
  return {...policy, bindings};
}

export function mergeCors(current, requestedOrigin) {
  const origin = validateOrigin(requestedOrigin);
  const rules = current ?? [];
  if (!Array.isArray(rules)) throw new SetupError("Google returned an invalid bucket CORS configuration.");
  const additions = [];
  for (const method of CORS_METHODS) {
    // Cloud Storage uses the first matching origin and method. Preserve its
    // existing response headers and cache lifetime for this origin and method.
    const matching = rules.find((rule) => (rule.origin?.includes(origin) || rule.origin?.includes("*")) && rule.method?.includes(method));
    const previousHeaders = matching?.responseHeader || [];
    const missingHeaders = CORS_HEADERS.filter((header) => !previousHeaders.some((previous) => previous.toLowerCase() === header.toLowerCase()));
    if (!missingHeaders.length) continue;
    const responseHeader = [...previousHeaders, ...missingHeaders];
    const maxAgeSeconds = matching?.maxAgeSeconds ?? (matching ? undefined : 3600);
    const sameHeaders = additions.find((rule) =>
      rule.maxAgeSeconds === maxAgeSeconds && JSON.stringify(rule.responseHeader) === JSON.stringify(responseHeader));
    if (sameHeaders) sameHeaders.method.push(method);
    else additions.push({origin: [origin], method: [method], responseHeader, ...(maxAgeSeconds == null ? {} : {maxAgeSeconds})});
  }
  return additions.length ? [...additions, ...rules] : rules;
}

async function firebaseAccessToken() {
  try {
    const require = createRequire(import.meta.url);
    const {googleOrigin} = require("firebase-tools/lib/api");
    // The CLI's token endpoint can be overridden for its tests. Keep the
    // operator's refresh token within the canonical Google OAuth endpoint.
    if (googleOrigin() !== "https://www.googleapis.com") {
      throw new SetupError("Remove the Firebase CLI OAuth endpoint override before using this script.");
    }
    const auth = require("firebase-tools/lib/auth");
    const account = auth.getGlobalDefaultAccount();
    if (account?.tokens?.refresh_token) {
      const token = await auth.getAccessToken(account.tokens.refresh_token, [CLOUD_PLATFORM]);
      if (token?.access_token && token.access_token !== account.tokens.refresh_token) return token.access_token;
    }
  } catch (error) {
    if (error instanceof SetupError) throw error;
  }
  throw new SetupError("A Firebase CLI login with Cloud Platform access is required. Run npx -y firebase-tools@latest login --reauth.");
}

function createClient({apply, fetchImpl, getToken}) {
  let tokenPromise;
  return async function request(method, target, operation, body) {
    const url = new URL(target);
    if (url.protocol !== "https:" || url.port || url.username || url.password || !GOOGLE_HOSTS.has(url.hostname)) {
      throw new SetupError("The request target is outside the approved Google Cloud APIs.");
    }
    const readOnly = method === "GET" || (method === "POST" && url.pathname.endsWith(":getIamPolicy"));
    if (!readOnly && apply !== true) throw new SetupError("Cloud mutations require explicit apply mode.");
    tokenPromise ??= Promise.resolve().then(getToken);
    const token = await tokenPromise;
    if (typeof token !== "string" || !token) throw new SetupError("A Firebase CLI access token could not be obtained.");
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: {Authorization: `Bearer ${token}`, ...(body === undefined ? {} : {"Content-Type": "application/json"})},
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new SetupError(`${operation} could not reach Google Cloud.`);
    }
    if (!response.ok) throw new SetupError(`${operation} failed (HTTP ${response.status}).`, response.status);
    try {
      return await response.json();
    } catch {
      throw new SetupError(`${operation} returned an unexpected response.`);
    }
  };
}

function policyResource(resource, url, roles, readMethod = "POST") {
  return {
    resource, grants: roles.map((role) => ({role, member: MEMBER})),
    get: (request) => request(readMethod, `${url}:getIamPolicy${readMethod === "GET" ? "?options.requestedPolicyVersion=3" : ""}`,
      `Read ${resource} IAM`, readMethod === "POST" ? POLICY_OPTIONS : undefined),
    set: (request, policy) => request("POST", `${url}:setIamPolicy`, `Update ${resource} IAM`, {policy}),
  };
}

const ACCOUNT_POLICY = policyResource(ACCOUNT_EMAIL, ACCOUNT_URL, [SIGNING_ROLE]);
const POLICY_RESOURCES = [
  {
    ...policyResource(PROJECT_ID, `https://cloudresourcemanager.googleapis.com/v3/projects/${PROJECT_NUMBER}`, PROJECT_ROLES),
    grants: [...PROJECT_ROLES.map((role) => ({role, member: MEMBER})),
      {role: STORAGE_RULES_ROLE, member: STORAGE_RULES_MEMBER}],
  },
  {
    resource: BUCKET,
    grants: [{role: "roles/storage.objectUser", member: MEMBER}],
    get: (request) => request("GET", `${BUCKET_URL}/iam?optionsRequestedPolicyVersion=3`, "Read bucket IAM"),
    set: (request, policy) => request("PUT", `${BUCKET_URL}/iam`, "Update bucket IAM", policy),
  },
  ...SECRETS.map((name) => policyResource(name, `https://secretmanager.googleapis.com/v1/projects/${PROJECT_NUMBER}/secrets/${name}`,
    ["roles/secretmanager.secretAccessor"], "GET")),
];

function serviceUrl(api) {
  return `${SERVICE_USAGE}/projects/${PROJECT_NUMBER}/services/${api}`;
}

async function readApiState(request, api) {
  const {state} = await request("GET", serviceUrl(api), `Read ${api} state`);
  if (state !== "ENABLED" && state !== "DISABLED") throw new SetupError(`Google returned an unexpected state for ${api}.`);
  return state;
}

async function readAccount(request) {
  try {
    const account = await request("GET", ACCOUNT_URL, "Read the Approvals service account");
    if (account.email !== ACCOUNT_EMAIL || account.disabled) {
      throw new SetupError("The Approvals service account has unexpected metadata or is disabled.");
    }
    return account;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

async function readBucket(request) {
  const bucket = await request("GET", `${BUCKET_URL}?fields=name,projectNumber,metageneration,cors`, "Read bucket CORS");
  if (bucket.name !== BUCKET || String(bucket.projectNumber) !== PROJECT_NUMBER || !/^\d+$/.test(bucket.metageneration)) {
    throw new SetupError("The bucket or its metageneration could not be verified for this project.");
  }
  return bucket;
}

async function makePlan(request, origin) {
  const [states, account, bucket, policies] = await Promise.all([
    Promise.all(APIS.map((api) => readApiState(request, api))),
    readAccount(request),
    readBucket(request),
    Promise.all(POLICY_RESOURCES.map((resource) => resource.get(request))),
  ]);
  const signingPolicy = account ? await ACCOUNT_POLICY.get(request) : null;
  const grants = POLICY_RESOURCES.flatMap(({resource, grants}, index) =>
    missingGrants(policies[index], grants).map((grant) => ({resource, ...grant})));
  if (!signingPolicy || missingGrants(signingPolicy, ACCOUNT_POLICY.grants).length) grants.push({resource: ACCOUNT_EMAIL, role: SIGNING_ROLE, member: MEMBER});
  const existingCors = bucket.cors ?? [];
  const nextCors = mergeCors(existingCors, origin);
  return {
    project: PROJECT_ID,
    projectNumber: PROJECT_NUMBER,
    bucket: BUCKET,
    serviceAccount: ACCOUNT_EMAIL,
    createServiceAccount: account === null,
    apisToEnable: APIS.filter((_, index) => states[index] === "DISABLED"),
    iamGrants: grants,
    corsOrigin: origin,
    corsRulesToAdd: nextCors.slice(0, nextCors.length - existingCors.length),
  };
}

async function enableApi(request, api, wait) {
  if (await readApiState(request, api) === "ENABLED") return;
  let operation = await request("POST", `${serviceUrl(api)}:enable`, `Enable ${api}`);
  for (let attempt = 0; !operation.done && attempt < 30; attempt++) {
    if (!/^operations\/[a-zA-Z0-9_.-]+$/.test(operation.name)) throw new SetupError(`Google returned an invalid enable operation for ${api}.`);
    await wait(2000);
    operation = await request("GET", `${SERVICE_USAGE}/${operation.name}`, `Check enablement of ${api}`);
  }
  if (!operation.done || operation.error || await readApiState(request, api) !== "ENABLED") {
    throw new SetupError(`Could not verify ${api} is enabled. Re-run the read-only plan to check its current state.`);
  }
}

async function ensureAccount(request) {
  if (await readAccount(request)) return;
  try {
    await request("POST", ACCOUNT_COLLECTION, "Create the Approvals service account", {
      accountId: ACCOUNT_ID,
      serviceAccount: {displayName: "Central Approvals runtime"},
    });
  } catch (error) {
    if (error.status !== 409 || !await readAccount(request)) throw error;
  }
}

async function retryConcurrent(work, wait) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (![409, 412].includes(error.status) || attempt === 2) throw error;
      await wait(200 * 2 ** attempt);
    }
  }
}

async function applyPolicy(request, resource, wait) {
  await retryConcurrent(async () => {
    const policy = await resource.get(request);
    const next = mergePolicyGrants(policy, resource.grants);
    if (next !== policy) await resource.set(request, next);
  }, wait);
}

async function applyCors(request, origin, wait) {
  await retryConcurrent(async () => {
    const bucket = await readBucket(request);
    const existing = bucket.cors ?? [];
    const cors = mergeCors(existing, origin);
    if (cors !== existing) await request("PATCH", `${BUCKET_URL}?ifMetagenerationMatch=${bucket.metageneration}`, "Update bucket CORS", {cors});
  }, wait);
}

export async function runCloudSetup({
  origin = DEFAULT_ORIGIN, apply = false, fetchImpl = globalThis.fetch, getToken = firebaseAccessToken,
  emit = (report) => console.log(JSON.stringify(report, null, 2)), wait = sleep,
} = {}) {
  validateOrigin(origin);
  const request = createClient({apply, fetchImpl, getToken});
  const plan = await makePlan(request, origin);
  emit({phase: "plan", mode: apply === true ? "apply" : "read-only", ...plan});
  if (apply !== true) return plan;

  for (const api of plan.apisToEnable) await enableApi(request, api, wait);
  if (plan.createServiceAccount) await ensureAccount(request);
  for (const resource of [...POLICY_RESOURCES, ACCOUNT_POLICY]) await applyPolicy(request, resource, wait);
  await applyCors(request, origin, wait);

  const pending = await makePlan(request, origin);
  emit({phase: "verification", ...pending});
  if (pending.createServiceAccount || pending.apisToEnable.length || pending.iamGrants.length || pending.corsRulesToAdd.length) {
    throw new SetupError("Some changes could not be verified. Re-run the read-only plan before continuing.");
  }
  return pending;
}

async function main() {
  let values;
  try {
    ({values} = parseArgs({strict: true, options: {
      origin: {type: "string"}, apply: {type: "boolean"}, help: {type: "boolean"},
    }}));
  } catch {
    throw new SetupError("Invalid arguments. Use --help for usage.");
  }
  if (values.help) {
    console.log("Usage: node scripts/approvals-cloud-setup.mjs [--origin=https://central.crosspointe.tv] [--apply]\nThe default prints a read-only plan for crosspointe-central. --apply applies the missing setup and checks the result.");
    return;
  }
  await runCloudSetup(values);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof SetupError ? error.message : "Cloud setup failed. Re-run the read-only plan to check current state.");
    process.exitCode = 1;
  }
}
