/* eslint-disable require-jsdoc */
import {createCipheriv, createDecipheriv, createHash, randomBytes}
  from "node:crypto";
import {loadSecret} from "./creative-secret.js";
import {ReportingError} from "./store.js";

const redirect = "https://central.crosspointe.tv/scoreboard/tiktok/";
const endpoint = "https://business-api.tiktok.com/open_api/v1.3/tt_user/oauth2/";
const path = "centralReportingIntegrations/tiktok";
const openId = /^[\w-]{1,256}$/;
const nonce = () => randomBytes(32).toString("base64url");
const digest = (state) => createHash("sha256").update(state).digest("hex");
const string = (x) => typeof x === "string" && /^[!-~]{1,4096}$/.test(x);

function problem(message, status = 400) {
  return new ReportingError(status, "reporting-tiktok", message);
}

export function canConnectTikTok(access, actor, env) {
  return access.manage && access.scoreboardView &&
    /^[\w-]{1,128}$/.test(actor.uid) &&
    actor.uid === env.REPORTING_TIKTOK_ADMIN_UID;
}

export function tikTokSettings(env) {
  const accountId = env.REPORTING_TIKTOK_ACCOUNT_ID?.trim();
  const chosen = env.REPORTING_TIKTOK_METRICS?.trim();
  const metrics = chosen ? chosen.split(",") : [];
  if ((accountId && !openId.test(accountId)) ||
      (chosen && !accountId) || metrics.length !== new Set(metrics).size ||
      metrics.some((key) => !/^(views|likes|comments|shares|new|net)$/
          .test(key))) {
    throw problem("Check the TikTok reporting account and metrics.");
  }
  return {accountId, metrics: metrics.map((k) => "creative-tiktok-" + k)};
}

// Only the app configuration and a dedicated wrapping key live in Secret
// Manager. Encrypt the rotating grant so it can be replaced atomically.
function seal(app, grant) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", app.key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify([path, app.clientId, grant.id])));
  const bytes = Buffer.concat([cipher.update(JSON.stringify(grant)),
    cipher.final(), cipher.getAuthTag()]);
  return {iv: iv.toString("base64"), sealed: bytes.toString("base64"),
    accountId: grant.id, expiresAt: grant.expiresAt};
}

function open(app, record) {
  const iv = Buffer.from(record.iv, "base64");
  const bytes = Buffer.from(record.sealed, "base64");
  const cipher = createDecipheriv("aes-256-gcm", app.key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify([path, app.clientId,
    record.accountId])));
  cipher.setAuthTag(bytes.subarray(-16));
  const data = Buffer.concat([cipher.update(bytes.subarray(0, -16)),
    cipher.final()]);
  return JSON.parse(data.toString("utf8"));
}

async function readApp(readSecret) {
  const app = JSON.parse(await readSecret("REPORTING_TIKTOK_APP"));
  const key = Buffer.from(app.grantKey, "base64");
  if (!string(app.clientId) || !string(app.clientSecret) ||
      key.length !== 32 || key.toString("base64") !== app.grantKey) {
    throw problem("Check TikTok app configuration.", 503);
  }
  return {...app, key};
}

function allowedScopes(scope) {
  const scopes = typeof scope === "string" ? scope.split(/[\s,]+/) : [];
  return scopes.includes("user.insights") &&
    scopes.every((s) => ["user.insights", "user.info.basic"].includes(s));
}

function authorizationUrl(app, state) {
  const url = new URL(app.authorizationUrl);
  const params = url.searchParams;
  if (url.origin !== "https://www.tiktok.com" || url.username ||
      url.password || url.hash ||
      !/^\/v2\/auth\/authorize\/?$/.test(url.pathname) ||
      new Set(params.keys()).size !== params.size ||
      !allowedScopes(params.get("scope")) ||
      params.getAll("redirect_uri").length !== 1 ||
      params.get("redirect_uri") !== redirect ||
      params.get("response_type") !== "code" ||
      (!params.get("client_key") && !params.get("client_id")) ||
      [...params.keys()].some((key) =>
        !["client_key", "client_id", "redirect_uri", "scope", "state",
          "response_type", "disable_auto_auth"].includes(key)) ||
      [...params.values()].some((v) =>
        v.includes(app.clientSecret) || v.includes(app.grantKey))) {
    throw problem("Check the TikTok account holder authorization URL.", 503);
  }
  params.set("state", state);
  params.set("disable_auto_auth", "1");
  return url.href;
}

// Never surface bearer credentials, provider payloads or transport errors.
async function post(app, action, params, fetchImpl) {
  try {
    const response = await fetchImpl(endpoint + action + "/", {
      method: "POST", headers: {"Content-Type": "application/json"},
      redirect: "error", signal: AbortSignal.timeout(15000),
      body: JSON.stringify({client_id: app.clientId,
        client_secret: app.clientSecret, ...params}),
    });
    if (response.ok) {
      const body = await response.json();
      if (body?.code === 0) return body.data;
    }
  } catch {
    // Fall through to the same safe error.
  }
  throw problem("TikTok authorization failed. Check access and retry.", 502);
}

function validateGrant(data, expectedId, issuedAt, previousExpiry = Infinity) {
  const validTtl = (seconds) => Number.isSafeInteger(seconds) &&
    seconds > 0 && seconds <= 366 * 86400;
  if (!string(data?.open_id) || !openId.test(data.open_id) ||
      (expectedId && data.open_id !== expectedId) ||
      !string(data.access_token) || !string(data.refresh_token) ||
      data.token_type !== "Bearer" || !allowedScopes(data.scope) ||
      !validTtl(data.expires_in) || !validTtl(data.refresh_token_expires_in)) {
    throw problem("Verify the TikTok account and read-only insights access.");
  }
  return {id: data.open_id, token: data.access_token,
    refresh: data.refresh_token, accessUntil: issuedAt + data.expires_in * 1000,
    expiresAt: Math.min(previousExpiry,
        issuedAt + data.refresh_token_expires_in * 1000)};
}

export function createTikTokConnection({firestore, env = process.env,
  readSecret = loadSecret, fetchImpl = fetch, clock = Date.now}) {
  const ref = firestore.doc(path);

  function status(record) {
    if (record?.reauthorize) {
      return {connected: false, mode: "off", revokeFailed: true};
    }
    if (!record?.sealed) return {connected: false, mode: "off"};
    const result = {connected: true, accountId: record.accountId,
      expiresAt: record.expiresAt, mode: "off"};
    try {
      const {accountId, metrics} = tikTokSettings(env);
      if (accountId === record.accountId && record.expiresAt > clock()) {
        result.mode = metrics.length && !env.REPORTING_CREATIVE_VERIFY_MONTH ?
          "live" : "check";
      }
    } catch {
      // A misconfigured collector must not prevent revoking a grant.
    }
    return result;
  }

  // TikTok rotates refresh tokens. Serialize OAuth and reads across both
  // functions without ever retrying a provider call inside a transaction.
  async function exclusive(work) {
    const lease = nonce();
    const record = await firestore.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data() || {};
      if (current.busyUntil > clock()) {
        throw problem("TikTok is busy. Try again in a moment.", 409);
      }
      tx.set(ref, {...current, lease, busyUntil: clock() + 180000});
      return current;
    });
    const commit = (next) => firestore.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data();
      if (current?.lease !== lease) {
        throw problem("TikTok connection changed. Check its status.", 409);
      }
      const update = next === null ?
        {...current, busyUntil: 0, lease: null} :
        {...next, lease, busyUntil: current.busyUntil};
      tx.set(ref, update);
    });
    try {
      return await work(record, commit);
    } finally {
      await commit(null);
    }
  }

  async function freshGrant(app, record, commit) {
    const prior = open(app, record);
    const now = clock();
    if (prior.expiresAt <= now) {
      throw problem("TikTok authorization expired. Reconnect the account.");
    }
    if (prior.accessUntil > now + 120000) return prior;
    // A lost response may already have invalidated the previous token.
    // Never replay it, even after a worker restart.
    await commit({reauthorize: true});
    const data = await post(app, "refresh_token",
        {grant_type: "refresh_token", refresh_token: prior.refresh}, fetchImpl);
    const grant = validateGrant(data, prior.id, now, prior.expiresAt);
    // Persist the replacement before starting any other request. A refresh
    // cannot extend the owner's original authorization deadline.
    await commit(seal(app, grant));
    return grant;
  }

  async function withGrant(read) {
    const {accountId} = tikTokSettings(env);
    return exclusive(async (record, commit) => {
      if (record.reauthorize) throw problem("Reconnect TikTok.");
      if (!record.sealed) return null;
      if (!accountId || accountId !== record.accountId) {
        throw problem("Check the connected TikTok account.");
      }
      const app = await readApp(readSecret);
      const grant = await freshGrant(app, record, commit);
      return read(grant.token);
    });
  }

  async function admin(actor, body) {
    if (body.operation === "status") return status((await ref.get()).data());
    return exclusive(async (record, commit) => {
      if (body.operation === "disconnect") {
        // Stop local access even if TikTok is unavailable or the grant expired.
        await commit({});
        if (!record.sealed) return status(record);
        try {
          const app = await readApp(readSecret);
          const grant = await freshGrant(app, record, async () => {});
          await post(app, "revoke", {access_token: grant.token}, fetchImpl);
          return status();
        } catch {
          return {...status(), revokeFailed: true};
        }
      }
      const {accountId} = tikTokSettings(env);
      if (record.sealed) {
        throw problem("Disconnect TikTok before authorizing again.", 409);
      }
      if (body.operation === "start") {
        const app = await readApp(readSecret);
        const state = nonce();
        const url = authorizationUrl(app, state);
        await commit({pending: {uid: actor.uid, hash: digest(state),
          until: clock() + 600000, clientId: app.clientId}});
        return {url, state};
      }
      if (body.operation !== "finish") throw problem("Unknown TikTok action.");
      const pending = record.pending;
      if (pending?.uid !== actor.uid || pending.until <= clock() ||
          !string(body.code) || !string(body.state) ||
          pending.hash !== digest(body.state)) {
        throw problem("TikTok authorization did not match. Start again.");
      }
      await commit({});
      const app = await readApp(readSecret);
      if (pending.clientId !== app.clientId) {
        throw problem("TikTok app changed. Start again.");
      }
      const now = clock();
      const data = await post(app, "token", {grant_type: "authorization_code",
        auth_code: body.code, redirect_uri: redirect}, fetchImpl);
      let grant;
      try {
        grant = validateGrant(data, accountId, now);
      } catch (error) {
        // An owner may have selected another account. Do not leave an
        // untracked grant active when we can revoke it here.
        if (string(data?.access_token)) {
          try {
            await post(app, "revoke", {access_token: data.access_token},
                fetchImpl);
          } catch {
            await commit({reauthorize: true});
          }
        }
        throw error;
      }
      const next = seal(app, grant);
      await commit(next);
      return status(next);
    });
  }
  return {admin, withGrant};
}
