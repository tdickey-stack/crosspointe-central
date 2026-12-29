import {seedPlan} from "../devotional-seed.js";
import {parsePassage} from "../scripture.js";
import {InputError, validateMessage} from "./keyword-workflows.js";
import {routeKey} from "./sermon-routes.js";

const collection = "centralDevotionals";
const routes = "centralDevotionalRouting";
const prefix = "https://central.crosspointe.tv/bible?devotional=";
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const postKey = (item) => routeKey(item?.platform, item?.mediaId);

function text(value, max, field, required = false) {
  const result = typeof value === "string" ?
    value.replace(/\r\n?/g, "\n").trim() : "";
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
    body: text(day.body, 12000, "the reading", publish),
    reflect: text(day.reflect, 4000, "the reflection", publish),
    respond: text(day.respond, 4000, "the response", publish)};
}

// Whitelist every level of the public response, even for data read from
// storage. Draft, social, attribution and revision fields stay server-side.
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
    description: text(plan.description, 2000, "the description"), days,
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

function record(id, data) {
  if (id !== seedPlan.id) return data || {};
  // The launch preview was made public before the series was scheduled.
  // Preserve any edits made against that original copy as a staff-only draft.
  if (!data) return {draft: {...seedPlan, publishedAt: "", hasDraft: true}};
  if (data.published?.publishedAt <= "2026-12-29T20:36:20.000Z") {
    return {...data, published: null, draft: data.draft || data.published};
  }
  return data;
}

function editable({published, draft}) {
  return {...(draft || published), publishedAt: published?.publishedAt || "",
    hasDraft: !!draft, publishedPosts: published?.posts || []};
}

export async function listDevotionals(db, admin = false) {
  const source = db.collection(collection);
  const {docs} = await (admin ? source : source.select("published")).get();
  const records = new Map([[seedPlan.id, record(seedPlan.id)]]);
  for (const doc of docs) records.set(doc.id, record(doc.id, doc.data()));
  const plans = [];
  for (const {published, draft} of records.values()) {
    if (admin) plans.push(editable({published, draft}));
    else if (published) {
      plans.push({...content(published, true),
        publishedAt: published.publishedAt});
    }
  }
  plans.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  return {plans, currentId: plans.find((p) => p.publishedAt)?.id || ""};
}

// Trust only post metadata from Meta or a prior verified selection. Old
// posts remain editable after they leave the live feed, even during outages.
async function verifiedPosts(ref, input, loadPosts) {
  const keys = array(input, 50, "posts").map(postKey);
  if (!keys.length) return [];
  if (keys.some((key) => !key) || new Set(keys).size !== keys.length) {
    throw new InputError(400, "Choose different Facebook or Instagram posts.");
  }
  const {draft, published} = (await ref.get()).data() || {};
  const known = new Map([...(published?.posts || []), ...(draft?.posts || [])]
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

export async function saveDevotional({db, body, userRef, permissions, uid,
  loadPosts, now}) {
  const {plan, publish} = body;
  if (typeof publish !== "boolean" || !Number.isSafeInteger(plan?.revision) ||
      plan.revision < 0) {
    throw new InputError(400, "Check the devotional revision and action.");
  }
  const next = {...content(plan, publish), ...social(plan, publish),
    revision: plan.revision + 1};
  const ref = db.collection(collection).doc(next.id);
  next.posts = await verifiedPosts(ref, plan.posts, loadPosts);
  // Leave room for both the published copy and a draft in one document.
  if (Buffer.byteLength(JSON.stringify(next)) > 400000) {
    throw new InputError(400, "Shorten this plan to under 400 KB.");
  }
  const routing = db.collection(routes);
  const currentRef = routing.doc("current");
  return db.runTransaction(async (tx) => {
    const [user, doc, latest] = await tx.getAll(userRef, ref, currentRef);
    if (!permissions(user.data())) throw new InputError(403, "View only.");
    const before = record(next.id, doc.data());
    const version = before.draft || before.published;
    if ((version?.revision || 0) !== plan.revision) {
      throw new InputError(409, "Plan changed. Refresh and try again.");
    }
    const current = latest.data() || {planId: "",
      publishedAt: new Date(0).toISOString()};
    const time = now();
    // Serialize publication order even for concurrent edits in one clock tick.
    const publishedAt = new Date(Math.max(time,
        Date.parse(current.publishedAt) + 1)).toISOString();
    const update = {updatedAt: new Date(time), updatedBy: uid,
      draft: publish ? null : next,
      published: publish ? {...next, publishedAt} : before.published || null};

    // Reserve the union of draft and published posts. A draft cannot steal
    // a route or release a live post. Only publication changes the reply.
    const keys = (row) => new Set([...(row.draft?.posts || []),
      ...(row.published?.posts || [])].map(postKey));
    const old = keys(before);
    const desired = keys(update);
    const refs = Array.from(new Set([...old, ...desired]), (k) =>
      routing.doc(k));
    for (const route of refs.length ? await tx.getAll(...refs) : []) {
      if (route.exists && route.data().planId !== next.id) {
        throw new InputError(409, "A post belongs to another devotional. " +
          "Remove it there before assigning it here.");
      }
      if (!desired.has(route.id)) tx.delete(route.ref);
      else if (!route.exists) tx.set(route.ref, {planId: next.id});
    }
    if (publish) {
      tx.set(currentRef, {planId: next.id, publishedAt});
    }
    tx.set(ref, update);
    return {plan: editable(update), currentId: publish ? next.id :
      current.planId};
  });
}

// Resolve the destination in the receipt transaction. A concurrent publish
// must not pair one plan’s message with another plan’s post or URL.
export async function devotionalWorkflow(db, tx, match) {
  const key = match.direct ? "current" : postKey(match);
  if (!key) return;
  const route = (await tx.get(db.collection(routes).doc(key))).data();
  const id = route?.planId;
  if (typeof id !== "string" || !slug.test(id)) return;
  const doc = await tx.get(db.collection(collection).doc(id));
  const {published} = record(id, doc.data());
  if (published?.id !== id || !match.direct &&
      !published.posts.some((post) => postKey(post) === key)) return;
  const {reply, button} = social(published, true);
  return {active: true, kind: "devotional", keyword: "READ", planId: id,
    channels: ["facebook", "instagram"],
    since: Date.parse(published.publishedAt),
    message: reply, button, revision: published.revision, url: prefix + id};
}
