import {seedPlan} from "../devotional-seed.js";
import {parsePassage} from "../scripture.js";
import {InputError, validateMessage} from "./keyword-workflows.js";
import {routeKey} from "./sermon-routes.js";

const collection = "centralDevotionals";
const routes = "centralDevotionalRouting";
const prefix = "https://central.crosspointe.tv/bible?devotional=";
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const postKey = (item) => routeKey(item?.platform, item?.mediaId);

function text(value, max, field, required = false, prose = false) {
  const normalized = typeof value === "string" ?
    value.replace(/\r\n?/g, "\n") : "";
  const trimmed = normalized.trim();
  const result = prose && trimmed ? normalized : trimmed;
  if ((value !== undefined && typeof value !== "string") ||
      (required && !result) || result.length > max ||
      /[\p{Cc}]/u.test(result.replace(/[\n\t]/g, ""))) {
    throw new InputError(400, `Check ${field} (up to ${max} characters).`);
  }
  return result;
}

function link(value, required) {
  const raw = text(value, 2048, "the link", required);
  if (!raw) return "";
  if (/^https:\/\//i.test(raw) && !/[\s\\]/.test(raw) && URL.canParse(raw)) {
    const url = new URL(raw);
    if (!url.username && !url.password && url.href.length <= 2048 &&
        !url.searchParams.has("access_token")) return url.href;
  }
  throw new InputError(400, "Use a public HTTPS URL without credentials.");
}

function array(items, max, field, required = false) {
  if (!Array.isArray(items) || items.length > max ||
      (required && !items.length)) {
    throw new InputError(400,
        `Use ${required ? 1 : 0}–${max} ${field}.`);
  }
  return items;
}

function validateDay(day, publish) {
  const id = day?.id;
  if (typeof id !== "string" || !/^[\w-]{1,80}$/.test(id)) {
    throw new InputError(400, "Check the day ID.");
  }
  const refs = array(day.refs, 12, "passages per day", publish).map((ref) => {
    const passage = typeof ref === "string" && ref.length <= 80 &&
      parsePassage(ref);
    if (!passage) throw new InputError(400, "Check the Bible passages.");
    return passage.code;
  });
  if (new Set(refs).size !== refs.length) {
    throw new InputError(400, "Remove duplicate passages from the same day.");
  }
  const links = array(day.links, 12, "links per day").map((item) => ({
    label: text(item?.label, 100, "the link label", publish),
    url: link(item?.url, publish),
  }));
  return {id, refs, links,
    title: text(day.title, 160, "the day title", publish),
    body: text(day.body, 12000, "the devotional thought", false, true),
    reflect: text(day.reflect, 4000, "the reflection", publish, true),
    respond: text(day.respond, 4000, "the response", publish, true)};
}

// Whitelist every level of the public response, even for data read from
// storage. Draft, social, attribution and revision fields stay server-side.
function seriesFields(plan) {
  const subtitle = text(plan.subtitle, 100, "the subtitle");
  if (/[\n\t]/.test(subtitle)) {
    throw new InputError(400, "Keep the subtitle on one line.");
  }
  const fields = subtitle ? {subtitle} : {};
  for (const key of ["week", "part"]) {
    const n = plan[key];
    if (n == null) continue;
    if (!Number.isInteger(n) || n < 1 || n > 999) {
      throw new InputError(400, "Use a whole number from 1 to 999 for " + key);
    }
    fields[key] = n;
  }
  return fields;
}

function content(plan, publish) {
  const {id} = plan || {};
  if (typeof id !== "string" || id.length > 80 || !slug.test(id)) {
    throw new InputError(400, "Use lowercase letters, digits and hyphens " +
      "for the devotional ID (up to 80 characters).");
  }
  const days = array(plan.days, 90, "days", publish).map((day) =>
    validateDay(day, publish));
  if (new Set(days.map((day) => day.id)).size !== days.length) {
    throw new InputError(400, "Each day needs its own ID.");
  }
  return {id, title: text(plan.title, 160, "the plan title", publish),
    ...seriesFields(plan),
    description: text(plan.description, 2000, "the description", false, true),
    days,
    artwork: plan.artwork === "/devotionals/unashamed.webp" ? plan.artwork :
      link(plan.artwork, false)};
}

function social(plan, publish) {
  const reply = text(plan.reply, 240, "the READ reply", publish);
  const button = text(plan.button, 20, "the Facebook button", publish);
  // READ permits paragraphs, with the same link and byte limits as other
  // keyword replies. Preserve the line breaks for delivery.
  try {
    if (reply) validateMessage(reply.replace(/\n/g, " "), prefix + plan.id);
    if (button) validateMessage(button);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    throw new InputError(400, "Use plain text without links for the READ " +
      "reply and a single line for the Facebook button.");
  }
  return {reply, button};
}

const previewEnd = "2026-12-29T20:36:20.000Z";

function isInstant(value) {
  if (typeof value !== "string" || value.length !== 24) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value;
}

// Resolve one immutable snapshot as of the same server instant on every
// surface. Crossing a release boundary needs no write or background task.
function record(id, data, time) {
  let {published, scheduled, draft, updatedAt} = data || {};
  if (id === seedPlan.id) {
    if (!data) draft = seedPlan;
    // Retain edits to the original launch preview for staff only.
    if (published?.publishedAt <= previewEnd && !published.sequence) {
      draft ||= published;
      published = null;
    }
  }
  if (scheduled?.id !== id || !isInstant(scheduled.publishedAt)) {
    scheduled = null;
  } else if (Date.parse(scheduled.publishedAt) <= time) {
    published = scheduled;
    scheduled = null;
  }
  if (published?.id !== id || !isInstant(published.publishedAt) ||
      Date.parse(published.publishedAt) > time) published = null;
  const lastPublished = data?.lastPublished;
  return {published, scheduled, draft, updatedAt, lastPublished};
}

function editable({published, scheduled, draft, updatedAt, lastPublished}) {
  const version = draft || scheduled || published;
  const date = updatedAt?.toDate?.() || updatedAt;
  return {...content(version, false), ...social(version, false),
    revision: version.revision, posts: version.posts || [],
    updatedAt: date instanceof Date ? date.toISOString() : "",
    hasDraft: !!draft, publishedAt: published?.publishedAt || "",
    lastPublishedAt: published?.publishedAt || lastPublished?.publishedAt || "",
    scheduledAt: scheduled?.publishedAt || "",
    publishedTitle: published?.title || "",
    publishedSeries: published ? seriesFields(published) : null,
    scheduledSeries: scheduled ? seriesFields(scheduled) : null,
    scheduledTitle: scheduled?.title || "",
    publishedPosts: published?.posts || [],
    scheduledPosts: scheduled?.posts || []};
}

function publicPlan(plan) {
  return {...content(plan, true), publishedAt: plan.publishedAt};
}

async function readRecord(db, id, now, tx) {
  if (typeof id !== "string" || id.length > 80 || !slug.test(id)) return {};
  const ref = db.collection(collection).doc(id);
  const doc = await (tx ? tx.get(ref) : ref.get());
  return record(id, doc.data(), now());
}

export async function getPublishedPlan(db, id, now = Date.now, tx) {
  const {published} = await readRecord(db, id, now, tx);
  return published ? publicPlan(published) : null;
}

// Statistics need day identities and names, never private edits or replies.
function labels({id, title, publishedAt, days}) {
  return {id, title, publishedAt,
    days: days.map(({id, title}) => ({id, title}))};
}

export async function getStatsPlan(db, id, now = Date.now) {
  const {published, lastPublished} = await readRecord(db, id, now);
  const plan = published || lastPublished;
  return plan && plan.id === id ? labels(plan) : null;
}

// A tie breaker keeps simultaneous releases deterministic without moving
// the READ eligibility cutoff a millisecond into the future.
function newest(a, b) {
  return (b?.publishedAt || "").localeCompare(a?.publishedAt || "") ||
    (b?.sequence || 0) - (a?.sequence || 0);
}

export async function listDevotionals(db, admin = false, now = Date.now) {
  const source = db.collection(collection);
  const {docs} = await (admin ? source :
    source.select("published", "scheduled")).get();
  const time = now();
  const rows = docs.map((doc) => record(doc.id, doc.data(), time));
  if (admin && !docs.some((doc) => doc.id === seedPlan.id)) {
    rows.push(record(seedPlan.id, null, time));
  }
  rows.sort((a, b) => newest(a.published, b.published));
  const plans = [];
  for (const row of rows) {
    if (admin && (row.draft || row.scheduled || row.published)) {
      plans.push(editable(row));
    } else if (row.published) {
      plans.push(publicPlan(row.published));
    }
  }
  return {plans, currentId: rows[0]?.published?.id || ""};
}

function allPosts({draft, scheduled, published}) {
  return [...(published?.posts || []), ...(scheduled?.posts || []),
    ...(draft?.posts || [])];
}

// Trust only post metadata from Meta or a prior verified selection. Old
// posts remain editable after they leave the live feed, even during outages.
async function verifiedPosts(ref, input, loadPosts) {
  const keys = array(input, 50, "posts").map(postKey);
  if (!keys.length) return [];
  if (keys.some((key) => !key) || new Set(keys).size !== keys.length) {
    throw new InputError(400, "Choose different Facebook or Instagram posts.");
  }
  const known = new Map(allPosts((await ref.get()).data() || {})
      .map((post) => [postKey(post), post]));
  if (keys.some((key) => !known.has(key))) {
    const {clips} = await loadPosts();
    for (const {platform, mediaId, caption, url, publishedAt} of clips) {
      known.set(routeKey(platform, mediaId), {platform, mediaId,
        caption: caption.slice(0, 500), url, publishedAt});
    }
  }
  return keys.map((key) => {
    if (!known.has(key)) {
      throw new InputError(409, "Couldn’t verify a post. Refresh and retry.");
    }
    return known.get(key);
  });
}

// Keep only upcoming times and the latest live pointer on the DM route.
// A receipt reads two documents regardless of the number of weeks.
function currentId(route, time) {
  const due = route.upcoming?.find((p) => Date.parse(p.publishedAt) <= time);
  if (due) return due.planId;
  if (route.planId === seedPlan.id && !route.sequence &&
      route.publishedAt <= previewEnd) return "";
  return route.planId || "";
}

async function calendar(db, tx, id, update, time, sequence) {
  // Rebuild the route from release metadata in the same transaction as the
  // edit. Withdrawing the latest plan also restores its correct predecessor.
  const fields = ["published", "scheduled"].flatMap((name) =>
    ["id", "publishedAt", "sequence"].map((key) => name + "." + key));
  const {docs} = await tx.get(db.collection(collection).select(...fields));
  const rows = docs.filter((doc) => doc.id !== id)
      .map((doc) => record(doc.id, doc.data(), time));
  rows.push(update);
  const live = rows.map((row) => row.published).filter(Boolean).sort(newest)[0];
  const upcoming = rows.map((row) => row.scheduled).filter(Boolean)
      .sort(newest).map((plan) => ({
        planId: plan.id, publishedAt: plan.publishedAt,
      }));
  return {planId: live?.id || "", publishedAt: live?.publishedAt || "",
    upcoming, sequence};
}

async function reservePosts(tx, routing, id, before, update, time) {
  const old = allPosts(before).map(postKey);
  const desired = new Set(allPosts(update).map(postKey));
  const retained = new Set(allPosts({...update, published: null}).map(postKey));
  const refs = Array.from(new Set([...old, ...desired]), (k) => routing.doc(k));
  for (const route of refs.length ? await tx.getAll(...refs) : []) {
    const owner = route.data();
    if (!desired.has(route.id)) {
      if (owner?.planId === id) tx.delete(route.ref);
      continue;
    }
    if (owner && owner.planId !== id && !(Date.parse(owner.until) <= time)) {
      throw new InputError(409, "A post belongs to another devotional. " +
        "Remove it there before assigning it here.");
    }
    // Release live-only reservations exactly when a replacement takes over,
    // even if the old plan is never edited again.
    const until = !retained.has(route.id) && update.scheduled?.publishedAt;
    if (owner?.planId !== id || owner.until !== (until || undefined)) {
      tx.set(route.ref, until ? {planId: id, until} : {planId: id});
    }
  }
}

export async function saveDevotional({db, body, userRef, permissions, uid,
  loadPosts, now = Date.now}) {
  const {plan, publish, scheduledAt} = body;
  const legacy = body.operation === undefined && typeof publish === "boolean";
  const operation = legacy ? (publish ? "publish" : "draft") : body.operation;
  if (!["draft", "publish", "schedule", "cancel", "unpublish"]
      .includes(operation) || (body.operation !== undefined &&
      publish !== undefined) || !Number.isSafeInteger(plan?.revision) ||
      plan.revision < 0 || plan.revision >= Number.MAX_SAFE_INTEGER) {
    throw new InputError(400, "Check the devotional revision and action.");
  }
  const schedule = operation === "schedule";
  const release = operation === "publish" || schedule;
  if (schedule ? !isInstant(scheduledAt) : !!scheduledAt) {
    throw new InputError(400, "Check the scheduled release date and time.");
  }
  const next = {...content(plan, release), ...social(plan, release),
    revision: plan.revision + 1};
  const ref = db.collection(collection).doc(next.id);
  next.posts = await verifiedPosts(ref, plan.posts, loadPosts);
  if (Buffer.byteLength(JSON.stringify(next)) > 400000) {
    throw new InputError(400, "Shorten this plan to under 400 KB.");
  }
  const routing = db.collection(routes);
  const currentRef = routing.doc("current");
  return db.runTransaction(async (tx) => {
    const [user, doc, latest] = await tx.getAll(userRef, ref, currentRef);
    if (!permissions(user.data())) throw new InputError(403, "View only.");
    const time = now();
    if (schedule && Date.parse(scheduledAt) <= time) {
      throw new InputError(400, "Choose a future date and time.");
    }
    const before = record(next.id, doc.data(), time);
    // A server-clock release changes publication state without changing
    // the editor revision. Never apply a stale reschedule or withdrawal.
    if (operation !== "draft" && body.expectedSchedule !== undefined &&
        body.expectedSchedule !== (before.scheduled?.publishedAt || "")) {
      throw new InputError(409, "The release changed or went live. " +
        "Refresh before changing publication.");
    }
    const version = before.draft || before.scheduled || before.published;
    if ((version?.revision || 0) !== plan.revision ||
        (operation === "cancel" && !before.scheduled) ||
        (operation === "unpublish" && !before.published)) {
      throw new InputError(409, "Plan changed. Refresh and try again.");
    }
    let route = latest.data() || {};
    const sequence = (route.sequence || 0) + 1;
    const update = {updatedAt: new Date(time), updatedBy: uid,
      draft: release ? null : next,
      published: operation === "unpublish" ? null : before.published,
      scheduled: operation === "draft" ? before.scheduled : null};
    if (schedule) {
      update.scheduled = {...next, sequence, publishedAt: scheduledAt};
    } else if (operation === "publish") {
      update.published = {...next, sequence,
        publishedAt: new Date(time).toISOString()};
    }
    if (operation === "unpublish") {
      update.lastPublished = labels(before.published);
    } else if (!update.published && before.lastPublished) {
      update.lastPublished = before.lastPublished;
    }
    // Leave space for Firestore overhead when all three copies coexist.
    if (Buffer.byteLength(JSON.stringify(update)) > 950000) {
      throw new InputError(400, "Shorten this plan or cancel its schedule " +
        "before saving another version.");
    }
    if (operation !== "draft") {
      route = await calendar(db, tx, next.id, update, time, sequence);
    }
    await reservePosts(tx, routing, next.id, doc.data() || {}, update, time);
    if (operation !== "draft") tx.set(currentRef, route);
    tx.set(ref, update);
    return {plan: editable(update), currentId: currentId(route, time)};
  });
}

// Resolve the destination in the receipt transaction. A concurrent publish
// must not pair one plan’s message with another plan’s post or URL.
export async function devotionalWorkflow(db, tx, match, now = Date.now) {
  const key = match.direct ? "current" : postKey(match);
  if (!key) return;
  const route = (await tx.get(db.collection(routes).doc(key))).data();
  if (!route) return;
  const time = now();
  const id = match.direct ? currentId(route, time) : route.planId;
  if (typeof id !== "string" || !slug.test(id)) return;
  const doc = await tx.get(db.collection(collection).doc(id));
  const {published} = record(id, doc.data(), time);
  if (!published || !match.direct &&
      !published.posts.some((post) => postKey(post) === key)) return;
  const {reply, button} = social(published, true);
  return {active: true, kind: "devotional", keyword: "READ", planId: id,
    channels: ["facebook", "instagram"],
    since: Date.parse(published.publishedAt),
    message: reply, button, revision: published.revision, url: prefix + id};
}
