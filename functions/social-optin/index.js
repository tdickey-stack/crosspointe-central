import {workflowGuest} from "./workflow.js";
import {validId, newsletterConfigured} from "./config.js";
import {createHash, createHmac, randomBytes} from "node:crypto";
import {isIP} from "node:net";

// Bump whenever the public checkboxes' disclosures change.
const version = "next-v1";
const newsletterVersion = "newsletter-v1";
const origin = "https://central.crosspointe.tv";
const day = 24 * 60 * 60 * 1000;
const limits = "centralSocialOptInLimits";
const pending = "centralSocialOptInPending";
const consents = "centralSocialEmailConsents";
const smsRequests = "centralSocialSmsRequests";
const randomToken = () => randomBytes(32).toString("base64url");
const digest = (token) => createHash("sha256").update(token).digest("hex");
const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
const millis = (time) => time instanceof Date ? time.getTime() :
  time?.toMillis();

function normalizeMobile(input) {
  if (typeof input !== "string" || !/^[+() .0-9-]{7,32}$/.test(input)) {
    return null;
  }
  const number = input.replace(/[(). -]/g, "");
  if (/^\d{10}$/.test(number)) return "+1" + number;
  if (/^1\d{10}$/.test(number)) return "+" + number;
  return /^\+1\d{10}$|^\+[2-9]\d{6,14}$/.test(number) ? number : null;
}

function normalizeEmail(input) {
  if (typeof input !== "string" || input.length > 254 ||
      !/^[\x20-\x7e]+$/.test(input)) return null;
  const address = input.trim().toLowerCase();
  const [local, ...rest] = address.split("@");
  if (rest.length !== 1 || local.length > 64 ||
      !/^[a-z0-9_+%'-]+(?:\.[a-z0-9_+%'-]+)*$/.test(local)) return null;
  const parts = rest[0].split(".");
  if (parts.length < 2 || !/^[a-z]{2,63}$/.test(parts.at(-1))) return null;
  return parts.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
      .test(part)) ? address : null;
}

function parseRequest(body) {
  const newsletter = body?.topic === "newsletter";
  const expected = newsletter ? newsletterVersion : version;
  if (body?.action !== "request" || body.version !== expected ||
      (newsletter && !body.email) ||
      typeof body.source !== "string" ||
      !/^[A-Z][A-Z0-9_]{1,23}$/.test(body.source) ||
      typeof body.email !== "boolean" || typeof body.sms !== "boolean" ||
      (!body.email && !body.sms)) return null;
  const keys = ["action", "version", "source", "sms", "email"];
  if (body.email) keys.push("address");
  if (newsletter) keys.push("topic");
  if (body.sms || newsletter) keys.push("mobile");
  if (Object.keys(body).some((key) => !keys.includes(key))) return null;
  const address = body.email && normalizeEmail(body.address);
  const mobile = (newsletter || body.sms) && normalizeMobile(body.mobile);
  if ((body.email && !address) || ((newsletter || body.sms) && !mobile)) {
    return null;
  }
  return {address, mobile, source: body.source, newsletter,
    smsConsent: body.sms};
}

// Use the platform-resolved peer. Ignore supplied forwarding headers.
// Group IPv6 privacy addresses by /64 and IPv4 addresses by /24.
function networkOf(ip) {
  if (isIP(ip) === 4) return ip.split(".").slice(0, 3).join(".");
  if (isIP(ip) !== 6 || ip.includes("%")) return "unknown";
  const hex = new URL("http://[" + ip + "]").hostname.slice(1, -1);
  if (hex.startsWith("::ffff:")) {
    const [hi, lo] = hex.slice(7).split(":").map((part) => parseInt(part, 16));
    return [hi >> 8, hi & 255, lo >> 8].join(".");
  }
  const [prefix, suffix] = hex.split("::");
  const left = prefix ? prefix.split(":") : [];
  const right = suffix ? suffix.split(":") : [];
  while (left.length + right.length < 8) left.push("0");
  return left.concat(right).slice(0, 4).join(":");
}

// Generate a private, stable identifier key once. Losing it breaks duplicate
// and suppression matching. Never put phone numbers or IPs in document paths.
async function readKey(db) {
  const ref = db.collection("centralSocialOptInPrivate").doc("contactKey");
  return db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists) {
      const key = randomToken();
      tx.create(ref, {key});
      return key;
    }
    const key = doc.data().key;
    if (typeof key !== "string" || !tokenFormat.test(key)) throw new Error();
    return key;
  });
}

async function contactHasher(db) {
  const key = await readKey(db);
  return (type, text) => createHmac("sha256", key)
      .update(type + ":" + text).digest("hex");
}

function emailId(hash, address, newsletter) {
  // Existing NEXT IDs must retain their original suppression namespace.
  return hash(newsletter ? "newsletter-email" : "email", address);
}

export async function suppressEmail(db, address, topic) {
  const normalized = normalizeEmail(address);
  if (!normalized || !["newsletter", "next"].includes(topic)) return false;
  const contact = emailId(await contactHasher(db), normalized,
      topic === "newsletter");
  const ref = db.collection(consents).doc(contact);
  const links = db.collection(pending).where("contact", "==", contact);
  await db.runTransaction(async (tx) => {
    // Read both sides of the confirmation transaction so a concurrent click
    // cannot recreate contact data, even when the link has yet to expire.
    const prior = (await tx.get(ref)).data();
    const requests = await tx.get(links);
    tx.set(ref, {topic, status: "suppressed",
      suppressedAt: prior?.suppressedAt || new Date()});
    for (const doc of requests.docs) {
      tx.set(doc.ref, {status: "suppressed", expiresAt: doc.data().expiresAt});
    }
  });
  return true;
}

async function allowNetwork(db, hash, req, at, confirming) {
  const network = networkOf(req.ip || req.socket?.remoteAddress);
  const bucket = confirming ? "network-confirm" : "network";
  const ref = db.collection(limits).doc(hash(bucket, network));
  return db.runTransaction(async (tx) => {
    const existing = (await tx.get(ref)).data();
    const active = existing && millis(existing.expiresAt) > at;
    const count = active ? existing.count : 0;
    if (count >= 20) return false;
    tx.set(ref, {count: count + 1, expiresAt: active ?
      existing.expiresAt : new Date(at + 10 * 60 * 1000)});
    return true;
  });
}

// Atomically reserve at most one provider attempt for a verified link. Only
// the successful transaction owner can dispatch, never a replay or a retry.
async function claimConfirmation({db, ref, at, hash, config, topic}) {
  return db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data();
    if (!data || data.topic !== topic || !(millis(data.expiresAt) > at)) {
      return null;
    }
    const newsletter = data.topic === "newsletter";
    if (data.version !== (newsletter ? newsletterVersion : version)) {
      return null;
    }
    if (newsletter && !config.newsletterEmail) return {disabled: true};
    if (data.status === "confirmed") {
      return {result: newsletter ? {confirmed: true, sms: data.sms} :
        {confirmed: true}};
    }
    const consent = db.collection(consents).doc(data.contact);
    if ((await tx.get(consent)).exists) return null;
    const row = {address: data.address, version: data.version,
      source: data.source, requestedAt: data.requestedAt,
      confirmedAt: new Date(at), status: "confirmed"};
    const receipt = {status: "confirmed", version: data.version,
      expiresAt: data.expiresAt};
    const result = {confirmed: true};
    if (newsletter) {
      const {mobile, smsConsent, accountId, listId} = data;
      if (typeof smsConsent !== "boolean" || !mobile ||
          normalizeMobile(mobile) !== mobile ||
          accountId !== config.accountId || listId !== config.newsletterId) {
        return {disabled: true};
      }
      let smsStatus = smsConsent ? "unavailable" : "skipped";
      if (smsConsent && config.newsletterSms) {
        const limit = db.collection(limits).doc(hash("newsletter-sms", mobile));
        const recent = (await tx.get(limit)).data();
        if (recent && millis(recent.expiresAt) > at) {
          smsStatus = "throttled";
        } else {
          tx.set(limit, {expiresAt: new Date(at + day)});
          smsStatus = "pending";
        }
      }
      Object.assign(row, {topic: "newsletter", smsConsent, smsStatus,
        mobile, accountId, listId});
      result.sms = smsConsent ? publicSmsStatus(smsStatus) : "skipped";
      Object.assign(receipt, {topic: "newsletter", sms: result.sms});
    }
    tx.create(consent, row);
    tx.set(ref, receipt);
    return row.smsStatus === "pending" ? {consent, row} : {result};
  });
}

async function confirm({db, token, topic, at, hash, config, fetchImpl}) {
  const ref = db.collection(pending).doc(digest(token));
  const claim = await claimConfirmation({db, ref, at, hash, config, topic});
  if (!claim?.row) return claim;
  const {consent, row} = claim;
  const smsStatus = await subscribe({...row, key: config.key, fetchImpl});
  const sms = publicSmsStatus(smsStatus);
  await db.runTransaction(async (tx) => {
    const current = (await tx.get(consent)).data();
    const receipt = (await tx.get(ref)).data();
    // A subsequent suppression takes precedence over any provider result.
    if (current?.status === "confirmed" && current.smsStatus === "pending") {
      tx.update(consent, {smsStatus});
      if (receipt) tx.update(ref, {sms});
    }
  });
  return {result: {confirmed: true, sms}};
}

// Remember failed attempts through the cooldown. Keep the reservation even
// if a provider timed out after accepting a send.
async function deliver(db, ref, send) {
  try {
    if (await send()) return "requested";
  } catch {
    // Network and provider errors may contain the recipient's contact data.
  }
  await db.runTransaction(async (tx) => {
    tx.update(ref, {unavailable: true});
  });
  return "unavailable";
}

async function requestEmail({db, hash, sendEmail, address, audit, at,
  newsletter, mobile, smsConsent, config}) {
  const contact = emailId(hash, address, newsletter);
  const extra = newsletter ? {topic: "newsletter", mobile, smsConsent,
    accountId: config.accountId, listId: config.newsletterId} : {};
  const limit = db.collection(limits).doc(contact);
  const token = randomToken();
  const request = db.collection(pending).doc(digest(token));
  const expiresAt = new Date(at + day);
  const priorResult = await db.runTransaction(async (tx) => {
    const current = await tx.get(db.collection(consents).doc(contact));
    if (current.exists) return "requested";
    const recent = (await tx.get(limit)).data();
    if (recent && millis(recent.expiresAt) > at) {
      return recent.unavailable ? "unavailable" : "requested";
    }
    tx.set(limit, {expiresAt});
    tx.create(request, {...audit, ...extra, contact, address, expiresAt});
  });
  if (priorResult) return priorResult;
  return deliver(db, limit, async () => {
    const intro = newsletter ? [
      "Confirm your CrossPointe newsletter subscription.",
      smsConsent ?
        "You also requested texts. After you confirm, look for a text." :
        "You did not request text updates.",
    ] : ["Want emails from CrossPointe about church news and events?"];
    const path = newsletter ? "/next-step?topic=newsletter" : "/next-step";
    const subject = newsletter ? "Confirm your CrossPointe newsletter" :
      "Confirm your CrossPointe emails";
    await sendEmail({to: address, subject, text: [
      ...intro,
      "Open this link and select Confirm within 24 hours.",
      "",
      origin + path + "#confirm=" + token,
      "",
      "If you didn't request this, ignore this email.",
    ].join("\n")});
    return true;
  });
}

async function requestSms({db, hash, mobile, audit, at, config, fetchImpl}) {
  const ref = db.collection(smsRequests).doc(hash("sms", mobile));
  const {accountId, listId, key} = config;
  const priorResult = await db.runTransaction(async (tx) => {
    const prior = (await tx.get(ref)).data();
    if (prior && !(millis(prior.requestedAt) + day <= at)) {
      return prior.unavailable ? "unavailable" : "requested";
    }
    tx.set(ref, {...audit, accountId, listId});
  });
  if (priorResult) return priorResult;
  return deliver(db, ref, async () => {
    const status = await subscribe({mobile, accountId, listId, key, fetchImpl});
    return publicSmsStatus(status) === "requested";
  });
}

// Mask opt-outs, existing contacts and validation details in public responses.
// A request is never proof of either email delivery or SMS enrollment.
function publicSmsStatus(status) {
  return ["requested", "rejected", "throttled"].includes(status) ?
    "requested" : "unavailable";
}

async function subscribe({mobile, address, accountId, listId, key, fetchImpl}) {
  // https://api-docs.clearstream.io/#create-a-subscriber
  try {
    const response = await fetchImpl(
        "https://api.getclearstream.com/v1/subscribers", {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
          headers: {"Content-Type": "application/json", "X-Api-Key": key,
            "X-Account-Id": accountId},
          body: JSON.stringify({mobile_number: mobile, lists: [Number(listId)],
            ...(address ? {email: address} : {}),
            double_optin: true, override_optouts: false,
            overwrite_attributes: false}),
        });
    if (response.ok) return "requested";
    if ([400, 409, 422].includes(response.status)) return "rejected";
    return response.status >= 500 ? "unknown" : "unavailable";
  } catch {
    return "unknown";
  }
}

function readiness(env, apiKey, emailReady, sendEmail, fetchImpl) {
  let email = false;
  let sms = false;
  const accountId = env.REPORTING_CLEARSTREAM_ACCOUNT_ID;
  const listId = env.SOCIAL_OPTIN_SMS_LIST_ID;
  let key;
  if (env.SOCIAL_OPTIN_EMAIL_ENABLED === "true" &&
      typeof sendEmail === "function") {
    try {
      email = emailReady() === true;
    } catch {
      email = false;
    }
  }
  if (env.SOCIAL_OPTIN_SMS_ENABLED === "true" &&
      validId(accountId) && validId(listId) &&
      typeof fetchImpl === "function") {
    try {
      key = apiKey();
      sms = typeof key === "string" && /^[!-~]+$/.test(key);
    } catch {
      sms = false;
    }
  }
  const newsletterId = env.SOCIAL_OPTIN_NEWSLETTER_LIST_ID;
  const newsletterEmail = email && newsletterConfigured(env);
  return {sms, email, accountId, listId, key, newsletterId, newsletterEmail,
    newsletterSms: newsletterEmail && sms};
}

export function createSocialOptIn({db, env = process.env, apiKey, sendEmail,
  automations,
  emailReady = () => true, fetchImpl = fetch, now = Date.now}) {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const error = (code, message) => res.status(code).json({error: message});
    const unavailable = () => error(503, "Please try again later.");
    const invalid = () => error(400, "Check your selections and try again.");
    try {
      const workflow = () => workflowGuest({
        db, req, res, env, automations, sendEmail, emailReady, now,
        contactHasher, allowNetwork, normalizeMobile, normalizeEmail,
      });
      if (req.method === "GET" && req.query?.topic === "workflow") {
        return await workflow();
      }
      const config = readiness(env, apiKey, emailReady, sendEmail, fetchImpl);
      const {sms, email} = config;
      if (req.method === "GET") {
        if (req.query?.topic === "newsletter") {
          return res.json({sms: config.newsletterSms,
            email: config.newsletterEmail, version: newsletterVersion});
        }
        if (req.query?.topic !== undefined && req.query.topic !== "next") {
          return invalid();
        }
        return res.json({sms, email, version});
      }
      if (req.method !== "POST") return error(405, "Method not allowed.");
      if (req.headers.origin && req.headers.origin !== origin) {
        return error(403, "Request not allowed.");
      }
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"])) {
        return error(415, "JSON required.");
      }
      if (req.rawBody?.length > 2048) return error(413, "Request too large.");
      const body = req.body;
      if (body?.topic === "workflow") return await workflow();
      const confirming = body?.action === "confirm";
      const submission = parseRequest(body);
      if (confirming) {
        const count = body.topic === "newsletter" ? 3 : 2;
        if (Object.keys(body).length !== count ||
            typeof body.token !== "string" || !tokenFormat.test(body.token)) {
          return invalid();
        }
        if (!email) return unavailable();
      } else {
        if (!submission) return invalid();
        if (submission.newsletter) {
          if (!config.newsletterEmail ||
              (submission.smsConsent && !config.newsletterSms)) {
            return unavailable();
          }
        } else if (!(submission.mobile && sms || submission.address && email)) {
          return unavailable();
        }
      }
      const hash = await contactHasher(db);
      const at = now();
      if (!await allowNetwork(db, hash, req, at, confirming)) {
        return error(429, "Please wait a few minutes and try again.");
      }
      if (confirming) {
        const outcome = await confirm({db, token: body.token, at,
          topic: body.topic, hash, config, fetchImpl});
        if (outcome?.disabled) return unavailable();
        return outcome ? res.json(outcome.result) :
          error(400, "This confirmation link is invalid or expired.");
      }
      const audit = {version: body.version, source: submission.source,
        requestedAt: new Date(at)};
      const options = {db, hash, ...submission, audit, at};
      if (submission.newsletter) {
        const status = await requestEmail({...options, sendEmail, config});
        return res.json({email: status,
          sms: submission.smsConsent ? status : "skipped"});
      }
      // Reserve before either outbound call. Never retry an uncertain send
      // automatically. One provider's failure must not repeat the other.
      const result = await Promise.all([
        !submission.mobile ? "skipped" : !sms ? "unavailable" :
          requestSms({...options, config, fetchImpl})
              .catch(() => "unavailable"),
        !submission.address ? "skipped" : !email ? "unavailable" :
          requestEmail({...options, sendEmail}).catch(() => "unavailable"),
      ]);
      return res.json({sms: result[0], email: result[1]});
    } catch {
      // Provider errors can contain PII or tokens. Never echo or log them.
      return unavailable();
    }
  };
}
