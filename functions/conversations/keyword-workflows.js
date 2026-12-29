import {getSmsKeywordsPageAccess_} from "../team-permissions.js";
import {canEditKeywords} from "./keyword-access.js";
import {newsletterConfigured} from "../social-optin/config.js";
import {routeKey} from "./sermon-routes.js";
import {guideUrl} from "./social-button.js";

const collection = "centralSocialWorkflows";
const nextUrl = "https://central.crosspointe.tv/next-step?";
const youtube = "https://www.youtube.com/watch?v=";
const hosts = new Set(["crosspointe.tv", "www.crosspointe.tv",
  "central.crosspointe.tv", "live.crosspointe.tv",
  "crosspointetv.churchcenter.com"]);

export class InputError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function workflowMode(env) {
  const mode = env.SERMON_REPLY_MODE;
  return env.SOCIAL_KEYWORD_REPLIES === "true" &&
    (mode === "test" || mode === "live") ? mode : "off";
}

function trustedLink(value) {
  if (typeof value !== "string" || value.length > 500 ||
      !/^https:\/\//i.test(value) || /[\s\\]/.test(value) ||
      !URL.canParse(value)) return "";
  const url = new URL(value);
  if (!hosts.has(url.host) || url.username || url.password ||
      url.href.length > 500 || url.searchParams.has("access_token")) return "";
  return url.href;
}

export function safeDestination({kind, keyword, url, revision}) {
  switch (kind) {
    case "message":
      return "";
    case "workflow":
      return nextUrl + "topic=workflow&source=" + keyword +
        "&revision=" + revision;
    case "next":
      return nextUrl + "source=" + keyword;
    case "newsletter":
      return nextUrl + "topic=newsletter&source=" + keyword;
    case "sermon":
      if (typeof url === "string" && url.startsWith(youtube) &&
          /^[\w-]{11}$/.test(url.slice(youtube.length))) return url;
      throw new InputError(400, "Choose a full sermon on YouTube.");
    case "link":
    case "form": {
      // Only the approved guide may use Drive, and only as a resource link.
      if (kind === "link" && url === guideUrl) return guideUrl;
      const link = trustedLink(url);
      if (link) return link;
      throw new InputError(400,
          "Use a public HTTPS link on CrossPointe or our Church Center site.");
    }
    default:
      throw new InputError(400, "Choose a reply type.");
  }
}

function key(item) {
  return routeKey(item?.platform, item?.mediaId);
}

export function canSetUpSms(pages, env) {
  return env.KEYWORD_SMS_CREATION === "true" && canEditKeywords(pages) &&
    getSmsKeywordsPageAccess_(pages) === "admin" &&
    (Object.hasOwn(pages, "integrations") ? pages.integrations :
      pages.settings) === "admin";
}

export function validateMessage(value, url = "") {
  const message = typeof value === "string" ? value.trim() : "";
  const links = /\/\/|[a-z]:\S|[.。][\p{L}\p{N}]/iu;
  const unsafe = /[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
  if (!message || message.length > 240 ||
      unsafe.test(message) || links.test(message.normalize("NFKC")) ||
      Buffer.byteLength(message + url) > 840) {
    throw new InputError(400,
        "Use one plain line of up to 240 characters without links.");
  }
  return message;
}

function validate(input, stored = false) {
  const {keyword, revision, active, kind, items} = input || {};
  if (typeof keyword !== "string" || !/^[A-Z][A-Z0-9_]{1,23}$/.test(keyword) ||
      keyword === "SERMON" || keyword === "READ") {
    throw new InputError(400,
        "Choose a unique 2–24 character keyword. " +
        "SERMON and READ are reserved.");
  }
  if (!Number.isSafeInteger(revision) || revision < 0 ||
      typeof active !== "boolean") {
    throw new InputError(400, "Check the workflow settings.");
  }
  const selection = {};
  if (input.shortenSocial !== undefined &&
      typeof input.shortenSocial !== "boolean") {
    throw new InputError(400, "Check the social link setting.");
  }
  if (kind !== "message" && input.shortenSocial === false) {
    selection.shortenSocial = false;
  }
  if (kind === "workflow") {
    const {workflowId, workflowChannel} = input;
    if (typeof workflowId !== "string" || !/^[1-9]\d*$/.test(workflowId) ||
        !Number.isSafeInteger(Number(workflowId)) ||
        !["sms", "email"].includes(workflowChannel)) {
      throw new InputError(400, "Choose an automated workflow and channel.");
    }
    Object.assign(selection, {workflowId, workflowChannel});
  }
  const url = safeDestination(input);
  const message = validateMessage(input.message, url);
  if (input.smsOnly === true) {
    if (active || kind === "workflow" ||
        (input.channels !== undefined && (!Array.isArray(input.channels) ||
          input.channels.length !== 0)) ||
        !/^[A-Z][A-Z0-9]{3,23}$/.test(keyword) ||
        !Array.isArray(items) || items.length !== 0) {
      throw new InputError(400, "Check the SMS-only keyword settings.");
    }
    return {keyword, revision, active, kind, url, message,
      smsOnly: true, items};
  }
  // Existing rules used posts to identify their platforms. Derive only the
  // platforms represented by valid stored selections. Never reinterpret a
  // submission from an older editor as consent to enable a global rule.
  let channels = input.channels;
  if (stored && channels === undefined && Array.isArray(items) &&
      items.length && items.length <= 50 && items.every(key) &&
      new Set(items.map(key)).size === items.length) {
    channels = [...new Set(items.map((item) => item.platform))];
  } else if (!Array.isArray(items) || items.length) {
    throw new InputError(400, "Refresh Keyword Manager and choose channels.");
  }
  if (!Array.isArray(channels) || !channels.length || channels.length > 2 ||
      channels.some((id) => id !== "facebook" && id !== "instagram") ||
      new Set(channels).size !== channels.length) {
    throw new InputError(400, "Choose Facebook, Instagram or both.");
  }
  return {keyword, revision, active, kind, url, message, ...selection,
    channels, items: []};
}

function storedWorkflow(doc) {
  const data = doc.data();
  if (!data || data.deleted || data.keyword !== doc.id ||
      !data.revision) return;
  try {
    const row = validate(data, true);
    if (row.kind === "workflow") {
      if (!data.workflowName || typeof data.workflowName !== "string" ||
          data.url !== row.url) return;
      row.workflowName = data.workflowName;
    }
    return row;
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
  }
}

export async function listWorkflows({db, canEdit, env}) {
  const {docs} = await db.collection(collection).get();
  const workflows = docs.map(storedWorkflow).filter(Boolean);
  const removedRevisions = Object.fromEntries(docs
      .filter((doc) => doc.data().deleted === true)
      .map((doc) => [doc.id, doc.data().revision]));
  return {workflows, removedRevisions, canEdit, mode: workflowMode(env),
    newsletterEnabled: newsletterConfigured(env),
    unavailable: [], clips: []};
}

export async function deleteWorkflow({db, body, userRef, permissions, uid,
  env}) {
  const {keyword, revision, confirm} = body;
  if (typeof keyword !== "string" || !/^[A-Z][A-Z0-9_]{1,23}$/.test(keyword) ||
      keyword === "SERMON" || keyword === "READ" || confirm !== keyword ||
      !Number.isSafeInteger(revision) || revision < 1 ||
      Object.keys(body).length !== 4) {
    throw new InputError(400, "Confirm the exact Central keyword.");
  }
  const ref = db.collection(collection).doc(keyword);
  return db.runTransaction(async (tx) => {
    const [user, doc] = await tx.getAll(userRef, ref);
    if (!permissions(user.data())) throw new InputError(403, "View only.");
    const current = storedWorkflow(doc);
    if (current?.revision !== revision) {
      throw new InputError(409, "Keyword changed. Refresh before deleting.");
    }
    if (current.smsOnly && !canSetUpSms(user.data().pageAccess || {}, env)) {
      throw new InputError(403, "SMS drafts require administrator access.");
    }
    // Discard the reply and its route. Keep a version so reusing the name
    // cannot revive a pending signup, old edit or SMS setup request.
    const marker = {deleted: true, revision: revision + 1,
      deletedBy: uid, deletedAt: new Date()};
    if (["next", "newsletter"].includes(current.kind)) {
      // Retain the source label for past signup reports.
      Object.assign(marker, {keyword, kind: current.kind});
    }
    tx.set(ref, marker);
    return {deleted: true, keyword, revision: marker.revision};
  });
}

export async function saveWorkflow({
  db, input, uid, userRef, permissions, verify, listAutomations, env,
}) {
  const workflow = validate(input);
  const {keyword, revision} = workflow;
  if (workflow.kind === "workflow") {
    // Staff can prepare a draft. Publishing requires a separate release.
    if (workflow.active) throw new InputError(403, "Enrollment is off.");
    const options = await listAutomations();
    const choice = options.find((entry) => entry.id === workflow.workflowId);
    if (!choice) throw new InputError(409, "Refresh and choose a workflow.");
    workflow.workflowName = choice.name;
    workflow.workflowAccount = env.REPORTING_CLEARSTREAM_ACCOUNT_ID;
    workflow.url = safeDestination({...workflow, revision: revision + 1});
  }
  const ref = db.collection(collection).doc(keyword);
  if (workflow.kind === "sermon") {
    const previous = !workflow.active && revision ?
      storedWorkflow(await ref.get()) : undefined;
    const pause = previous?.revision === revision &&
      previous.kind === workflow.kind && previous.url === workflow.url;
    if (!pause) {
      // Verify the channel independently of any client-side video picker.
      const videoId = workflow.url.slice(youtube.length);
      const video = await verify(videoId);
      if (video?.videoId !== videoId) {
        throw new InputError(400,
            "Use a public video from CrossPointe Church.");
      }
    }
  }
  return db.runTransaction(async (tx) => {
    const [user, doc] = await tx.getAll(userRef, ref);
    if (!permissions(user.data())) throw new InputError(403, "View only.");
    // Converting a saved SMS-only draft replaces that draft, too.
    if ((workflow.smsOnly || doc.data()?.smsOnly) &&
        !canSetUpSms(user.data().pageAccess || {}, env)) {
      throw new InputError(403, "SMS setup requires administrator access.");
    }
    if (workflow.smsOnly && doc.exists && !doc.data().deleted &&
        !doc.data().smsOnly) {
      throw new InputError(409, "Keep at least one social channel.");
    }
    const current = doc.data()?.deleted === true ? doc.data().revision :
      doc.exists ? storedWorkflow(doc)?.revision : 0;
    if (current !== revision) {
      throw new InputError(409, "Workflow changed. Refresh and try again.");
    }
    const update = {...workflow, revision: revision + 1};
    // Editors opened before this option existed omit the setting.
    if (input.shortenSocial === undefined && workflow.kind !== "message" &&
        !workflow.smsOnly && doc.data()?.shortenSocial === false) {
      update.shortenSocial = false;
    }
    tx.set(ref, {...update, updatedAt: new Date(), updatedBy: uid});
    delete update.workflowAccount;
    return {workflow: update};
  });
}

// Cache only a negative filter for arbitrary one-word requests. A newly
// activated keyword can take 30 seconds to appear. Always re-read a positive
// match so a paused workflow or changed destination takes effect immediately.
export function workflowLookup(db, now) {
  let expires = 0;
  let index;
  async function activeKeywords() {
    const {docs} = await db.collection(collection).where("active", "==", true)
        .select().get();
    return new Set(docs.map((doc) => doc.id));
  }
  return async (candidates) => {
    const matches = new Map();
    if (!candidates.length) return matches;
    if (!index || now() >= expires) {
      expires = now() + 30000;
      index = activeKeywords().catch((error) => {
        index = null;
        throw error;
      });
    }
    const active = await index;
    const ids = new Set(candidates.map((c) => c.keyword)
        .filter((keyword) => active.has(keyword)));
    if (!ids.size) return matches;
    if (ids.size > 50) throw new Error("Too many workflow lookups");
    const refs = Array.from(ids, (id) => db.collection(collection).doc(id));
    for (const doc of await db.getAll(...refs)) {
      if (!ids.delete(doc.id)) throw new Error("Unexpected workflow");
      const workflow = storedWorkflow(doc);
      if (!workflow?.active) continue;
      const updated = doc.data().updatedAt;
      const since = updated instanceof Date ? updated.getTime() :
        updated?.toMillis?.();
      if (!Number.isFinite(since)) continue;
      matches.set(doc.id, {...workflow, since});
    }
    if (ids.size) throw new Error("Incomplete workflow lookup");
    return matches;
  };
}
