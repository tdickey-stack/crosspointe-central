import {createHash, randomBytes} from "node:crypto";
import {validId} from "./config.js";

const version = "workflow-v1";
const day = 86400000;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const pending = "centralSocialOptInPending";
const limits = "centralSocialOptInLimits";
const routes = "centralSocialWorkflows";
const requested = {status: "requested"};
const validSource = (source) => typeof source === "string" &&
  /^[A-Z][A-Z0-9_]{1,23}$/.test(source) && source !== "SERMON";
const link = "https://central.crosspointe.tv/next-step?topic=workflow";

function validRoute(row, source, revision, accountId) {
  return row?.kind === "workflow" && row.keyword === source &&
    row.revision === revision && row.active === true &&
    row.workflowAccount === accountId && validId(row.workflowId) &&
    ["sms", "email"].includes(row.workflowChannel) &&
    typeof row.workflowName === "string" && !!row.workflowName.trim();
}

async function lookup({db, source, revision, accountId, automations}) {
  if (!validSource(source) || !Number.isSafeInteger(revision) ||
      revision <= 0) return;
  const row = (await db.collection(routes).doc(source).get()).data();
  if (!validRoute(row, source, revision, accountId)) return;
  const catalog = await automations.list();
  if (catalog.some((item) => item.id === row.workflowId &&
      item.name === row.workflowName)) return row;
}

async function start({db, hash, at, route, mobile, address, sendEmail,
  automations}) {
  const {workflowName, workflowId, workflowAccount, workflowChannel,
    keyword, revision} = route;
  const contact = hash("workflow-" + workflowAccount + "-" + workflowId,
      mobile);
  const limit = db.collection(limits).doc(hash("workflow-email", address));
  const allowed = await db.runTransaction(async (tx) => {
    const prior = (await tx.get(limit)).data();
    if (prior?.expiresAt?.toMillis() > at) return false;
    tx.set(limit, {expiresAt: new Date(at + day)});
    return true;
  });
  if (!allowed || !await automations.matches({mobile, address})) return;
  const token = randomBytes(32).toString("base64url");
  const ref = db.collection(pending).doc(digest(token));
  await ref.create({topic: "workflow", version, status: "pending",
    source: keyword, revision, workflowName, workflowId, workflowAccount,
    workflowChannel, mobile, address, contact, consent: true,
    requestedAt: new Date(at), expiresAt: new Date(at + day)});
  const channel = workflowChannel === "sms" ? "texts" : "emails";
  await sendEmail({to: address, subject: "Confirm your CrossPointe follow-up",
    text: [
      "You requested " + channel + " from CrossPointe about " +
        workflowName + ".",
      "Open this link and select Confirm follow-up within 24 hours.",
      link + "#confirm=" + token,
      "If you did not request this, ignore this message.",
    ].join("\n")});
}

async function finish({db, hash, at, token, accountId, automations}) {
  const ref = db.collection(pending).doc(digest(token));
  const initial = await ref.get();
  const rowTime = initial.updateTime;
  const row = initial.data();
  if (row?.topic !== "workflow" || row.version !== version ||
      row.status !== "pending" || row.consent !== true ||
      !(row.expiresAt?.toMillis() > at)) return false;
  const {source, revision, workflowId, workflowChannel, workflowName,
    mobile, address, contact} = row;
  if (row.workflowAccount !== accountId || contact !==
      hash("workflow-" + accountId + "-" + workflowId, mobile)) return false;
  const route = await lookup({db, source, revision, accountId, automations});
  if (!route || workflowId !== route.workflowId ||
      workflowChannel !== route.workflowChannel ||
      workflowName !== route.workflowName) return false;
  const target = db.collection(routes).doc(source);
  const claim = db.collection(limits).doc(contact);
  const claimed = await db.runTransaction(async (tx) => {
    const [current, saved, prior] = await tx.getAll(ref, target, claim);
    const config = saved.data();
    if (!current.updateTime?.isEqual(rowTime) ||
        !validRoute(config, source, revision, accountId) ||
        config.workflowId !== workflowId ||
        config.workflowName !== workflowName ||
        config.workflowChannel !== workflowChannel || prior.exists) {
      return false;
    }
    // Bind the consent to the exact offer and consume the token before
    // contacting the provider. Ambiguous writes require manual review.
    tx.set(ref, {status: "consumed", expiresAt: row.expiresAt});
    tx.create(claim, {version, source, revision, workflowId, workflowChannel,
      workflowName, requestedAt: row.requestedAt, confirmedAt: new Date(at),
      status: "claimed", expiresAt: new Date(at + 400 * day)});
    return true;
  });
  if (!claimed) return false;
  const {status} = await automations.enroll({workflowId, mobile, address,
    confirmed: true});
  await claim.update({status});
  return status === "enrolled";
}

export async function workflowGuest({db, req, res, env, automations,
  sendEmail, emailReady, now, contactHasher, allowNetwork, normalizeMobile,
  normalizeEmail}) {
  const accountId = env.REPORTING_CLEARSTREAM_ACCOUNT_ID;
  const ready = env.KEYWORD_WORKFLOW_ENROLLMENT === "true" && automations &&
    validId(accountId) && typeof sendEmail === "function" && emailReady();
  const closed = () => res.status(503).json({error: "Follow-up unavailable."});
  const invalid = () => res.status(400).json({error: "Invalid request."});
  if (req.method === "GET") {
    const {source, revision} = req.query;
    const row = ready && validId(revision) && await lookup({
      db, source, revision: Number(revision), accountId, automations,
    });
    return res.json(row ? {enabled: true, name: row.workflowName,
      channel: row.workflowChannel} : {enabled: false});
  }
  if (!ready) return closed();
  const body = req.body;
  const {action, source, revision, token} = body;
  const confirming = action === "confirm";
  if (body.version !== version) return invalid();
  const mobile = normalizeMobile(body.mobile);
  const address = normalizeEmail(body.address);
  if (confirming) {
    if (Object.keys(body).length !== 4 || typeof token !== "string" ||
        !/^[\w-]{43}$/.test(token)) return invalid();
  } else if (action !== "request" || Object.keys(body).length !== 8 ||
      !validSource(source) || !Number.isSafeInteger(revision) ||
      revision <= 0 || !address || !mobile || body.consent !== true) {
    return invalid();
  }
  const hash = await contactHasher(db);
  const at = now();
  if (!await allowNetwork(db, hash, req, at, confirming)) {
    return res.status(429).json({error: "Try again later."});
  }
  if (confirming) {
    const enrolled = await finish({db, hash, at, token, accountId,
      automations});
    return enrolled ? res.json({status: "enrolled"}) : closed();
  }
  const route = await lookup({db, source, revision, accountId, automations});
  if (!route) return closed();
  // Do not disclose whether the contact is already subscribed.
  await start({db, hash, at, route, mobile, address, sendEmail, automations})
      .catch(() => console.warn("Workflow verification unavailable"));
  return res.json(requested);
}
