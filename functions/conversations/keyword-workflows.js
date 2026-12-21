import {newsletterConfigured} from "../social-optin/config.js";
import {postLink} from "./sermon-catalog.js";
import {routeKey} from "./sermon-routes.js";

const collection = "centralSocialWorkflows";
const guideUrl = "https://drive.google.com/file/d/" +
  "13FuUH4oLTGUPZSeJrNisjW65Tzz42198/view?usp=sharing";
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
  const level = ["planner", "studio", "settings"].find((key) =>
    Object.hasOwn(pages, key));
  return env.KEYWORD_SMS_CREATION === "true" &&
    ["admin", "approve", "edit"].includes(pages[level]) &&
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

function validate(input) {
  const {keyword, revision, active, kind, items} = input || {};
  if (typeof keyword !== "string" || !/^[A-Z][A-Z0-9_]{1,23}$/.test(keyword) ||
      keyword === "SERMON") {
    throw new InputError(400,
        "Choose a unique 2–24 character keyword. SERMON is reserved.");
  }
  if (!Number.isSafeInteger(revision) || revision < 0 ||
      typeof active !== "boolean") {
    throw new InputError(400, "Check the workflow settings.");
  }
  const selection = {};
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
        !/^[A-Z][A-Z0-9]{3,23}$/.test(keyword) ||
        !Array.isArray(items) || items.length !== 0) {
      throw new InputError(400, "Check the SMS-only keyword settings.");
    }
    return {keyword, revision, active, kind, url, message,
      smsOnly: true, items};
  }
  if (!Array.isArray(items) || !items.length || items.length > 50 ||
      items.some((item) => !key(item)) ||
      new Set(items.map(key)).size !== items.length) {
    throw new InputError(400, "Choose between 1 and 50 different posts.");
  }
  return {keyword, revision, active, kind, url, message, ...selection,
    items: items.map(({platform, mediaId}) => ({platform, mediaId}))};
}

function storedWorkflow(doc) {
  const data = doc.data();
  if (!data || data.keyword !== doc.id || !data.revision) return;
  try {
    const row = validate(data);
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

// Retain only trusted public metadata so an older selection remains editable
// if Meta's recent feed no longer contains it. Never persist CDN links.
async function saved(db) {
  const {docs} = await db.collection(collection).get();
  const workflows = [];
  const clips = new Map();
  for (const doc of docs) {
    const workflow = storedWorkflow(doc);
    if (!workflow) continue;
    workflows.push(workflow);
    for (const item of doc.data().items) {
      const {platform, mediaId, caption, publishedAt} = item;
      const link = postLink(item.url);
      if (link?.platform !== platform || typeof caption !== "string" ||
          typeof publishedAt !== "string") continue;
      clips.set(key(item), {platform, mediaId, caption, publishedAt,
        url: link.url, thumbnail: ""});
    }
  }
  return {workflows, clips};
}

export async function listWorkflows({db, posts, canEdit, env}) {
  const [catalog, {workflows, clips}] = await Promise.all([posts(), saved(db)]);
  for (const clip of catalog.clips) clips.set(key(clip), clip);
  return {workflows, canEdit, mode: workflowMode(env),
    newsletterEnabled: newsletterConfigured(env),
    unavailable: catalog.unavailable, clips: [...clips.values()].sort((a, b) =>
      b.publishedAt.localeCompare(a.publishedAt))};
}

export async function saveWorkflow({
  db, posts, input, uid, userRef, permissions, verify, listAutomations, env,
}) {
  const workflow = validate(input);
  const {keyword, revision, items} = workflow;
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
  const {clips, workflows} = await saved(db);
  const pause = !workflow.active && workflows.some((w) =>
    w.keyword === keyword && w.revision === revision &&
    w.kind === workflow.kind && w.url === workflow.url);
  if (workflow.kind === "sermon" && !pause) {
    // Verify the channel independently of any client-side video picker.
    const videoId = workflow.url.slice(youtube.length);
    const video = await verify(videoId);
    if (video?.videoId !== videoId) {
      throw new InputError(400, "Use a public video from CrossPointe Church.");
    }
  }
  if (items.some((item) => !clips.has(key(item)))) {
    for (const clip of (await posts()).clips) clips.set(key(clip), clip);
  }
  const selected = items.map((item) => {
    const clip = clips.get(key(item));
    if (!clip) {
      throw new InputError(409, "Couldn’t verify a post. Refresh and retry.");
    }
    return {...item, caption: clip.caption.slice(0, 500),
      publishedAt: clip.publishedAt, url: clip.url};
  });
  return db.runTransaction(async (tx) => {
    const [user, doc] = await tx.getAll(userRef, ref);
    if (!permissions(user.data())) throw new InputError(403, "View only.");
    if (workflow.smsOnly) {
      if (!canSetUpSms(user.data().pageAccess || {}, env)) {
        throw new InputError(403, "SMS setup requires administrator access.");
      }
      if (doc.exists && !doc.data().smsOnly) {
        throw new InputError(409, "Keep the existing social posts selected.");
      }
    }
    const current = doc.exists ? storedWorkflow(doc)?.revision : 0;
    if (current !== revision) {
      throw new InputError(409, "Workflow changed. Refresh and try again.");
    }
    const update = {...workflow, revision: revision + 1};
    tx.set(ref, {...update, items: selected, updatedAt: new Date(),
      updatedBy: uid});
    delete update.workflowAccount;
    return {workflow: update};
  });
}

// Cache only a negative filter for arbitrary one-word comments. A newly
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
