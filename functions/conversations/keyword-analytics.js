import {canSetUpSms} from "./keyword-workflows.js";
import {getAccess, verifySignIn} from "../reporting/handler.js";
import {activity, retentionDays, trackingStart} from "./keyword-activity.js";
import {keywordOutcomes} from "./keyword-outcomes.js";
import {routeKey} from "./sermon-routes.js";

const day = 86400000;
const platforms = ["facebook", "instagram"];
const word = /^[A-Z][A-Z0-9_]{1,23}$/;
const local = new Intl.DateTimeFormat("en-US", {timeZone: "America/Chicago",
  hourCycle: "h23", hour: "2-digit"});
const refused = (status) => Object.assign(new Error(), {status});

// The offset at midnight can differ between the two ends of a period.
function midnight(utc) {
  const probe = utc + 6 * 3600000;
  return new Date(probe - Number(local.format(probe)) * 3600000);
}

export function period(start, end) {
  const parse = (s) => {
    if (typeof s !== "string" || !/^20\d\d-\d\d-\d\d$/.test(s)) return NaN;
    const t = Date.parse(s + "T00:00:00Z");
    return Number.isFinite(t) && new Date(t).toISOString().startsWith(s) ?
      t : NaN;
  };
  const a = parse(start);
  const b = parse(end);
  if (!(a <= b && b - a < 366 * day)) throw refused(400);
  return {start, end, from: midnight(a), until: midnight(b + day)};
}

function bucket() {
  return {uses: 0, authors: new Set(), openedBy: new Set(),
    accepted: 0, failed: 0,
    unknown: 0, comments: 0, dms: 0, tracked: 0, clicks: 0};
}
function add(row, e) {
  row.uses++;
  row.authors.add(e.actor);
  row[e.source === "dm" ? "dms" : "comments"]++;
  if (e.status === "accepted") {
    row.accepted++;
    if (e.target) {
      row.tracked++;
      if (e.opened === true) {
        row.clicks++;
        row.openedBy.add(e.actor);
      }
    }
  } else if (e.status === "rejected") row.failed++;
  else row.unknown++;
}
const missing = {uses: null, unique: null, accepted: null, failed: null,
  clicks: null, uniqueOpens: null, tracked: null, dms: null,
  comments: null, unknown: null};
function values(row) {
  const {authors, openedBy, ...result} = row;
  return {...result, unique: authors.size,
    uniqueOpens: row.tracked ? openedBy.size : null,
    clicks: row.tracked ? row.clicks : null};
}
const smsValues = (r) => ({...missing, uses: r?.uses ?? null,
  unique: r?.unique ?? null});

async function socialActivity(db, range, env, time) {
  const from = Math.max(trackingStart(env), time - retentionDays * day);
  const until = Math.min(time + 1, +range.until);
  if (!(Math.max(from, +range.from) < until)) return null;
  const paused = env.SERMON_REPLY_MODE !== "live";
  const result = await db.collection(activity)
      .where("receivedAt", ">=", new Date(Math.max(+range.from, from)))
      .where("receivedAt", "<", new Date(until))
      .select("platform", "actor", "keyword", "source", "mediaId",
          "status", "target", "opened").limit(10001).get();
  if (result.docs.length > 10000) throw new Error("Choose a shorter period.");
  const totals = {facebook: bucket(), instagram: bucket()};
  const lookup = new Map();
  const posts = new Map();
  for (const doc of result.docs) {
    const e = doc.data();
    if (!platforms.includes(e.platform) || !word.test(e.keyword) ||
        typeof e.actor !== "string" || !e.actor ||
        !["accepted", "rejected", "unknown", "pending"].includes(e.status) ||
        !["dm", "comment"].includes(e.source)) continue;
    const key = e.keyword + ":" + e.platform;
    if (!lookup.has(key)) lookup.set(key, bucket());
    add(lookup.get(key), e);
    add(totals[e.platform], e);
    if (e.source === "comment" && routeKey(e.platform, e.mediaId)) {
      const id = key + ":" + e.mediaId;
      if (!posts.has(id)) {
        posts.set(id, {keyword: e.keyword, platform: e.platform,
          mediaId: e.mediaId, stats: bucket()});
      }
      add(posts.get(id).stats, e);
    }
  }
  if (paused && !lookup.size) return null;
  // Retain the eight highest per pair so filters never lose their top posts.
  const seen = new Map();
  const top = Array.from(posts.values(), ({stats, ...row}) =>
    ({...row, ...values(stats)})).sort((a, b) => b.uses - a.uses)
      .filter(({keyword, platform}) => {
        const key = keyword + ":" + platform;
        const n = (seen.get(key) || 0) + 1;
        seen.set(key, n);
        return n <= 8;
      });
  return {totals, lookup, top, paused, partial: paused || from > +range.from,
    from: new Date(from).toISOString()};
}

async function savedKeywords(db) {
  const {docs} = await db.collection("centralSocialWorkflows")
      .where("active", "in", [true, false])
      .select("keyword").limit(501).get();
  if (docs.length > 500) throw new Error("Too many workflows.");
  return docs.filter((d) => word.test(d.id) && d.id === d.data().keyword)
      .map((d) => d.id);
}

export function combine(range, social, sms, outcomes, canManageKeywords,
    saved = []) {
  const catalog = new Map((sms?.rows || []).map((r) => [r.keyword, r]));
  const goals = new Map((outcomes?.rows || []).map((r) => [r.keyword, r]));
  const names = new Set(["SERMON", ...saved, ...catalog.keys(), ...goals.keys(),
    ...Array.from(social?.lookup.keys() || [], (s) => s.split(":")[0])]);
  const channels = {sms: smsValues(sms)};
  for (const p of platforms) {
    channels[p] = social ? values(social.totals[p]) : missing;
  }
  const rows = [...names].sort().map((keyword) => {
    const row = {keyword, sms: smsValues(catalog.get(keyword)),
      emails: goals.get(keyword)?.emails ?? null,
      smsRequests: goals.get(keyword)?.smsRequests ?? null, forms: null};
    for (const p of platforms) {
      row[p] = social ?
        values(social.lookup.get(keyword + ":" + p) || bucket()) : missing;
    }
    return row;
  });
  return {start: range.start, end: range.end, channels, rows,
    canManageKeywords, from: social?.from || null,
    partial: !social || social.partial || !sms || sms.partial ||
      !outcomes || outcomes.partial,
    coverage: {social: !!social, sms: !!sms, outcomes: !!outcomes,
      socialPaused: !!social?.paused, outcomesPartial: !!outcomes?.partial,
      smsPartial: !!sms?.partial, socialPartial: !!social?.partial},
    top: canManageKeywords ? social?.top || [] : [],
    outcomes: {forms: null, emails: outcomes?.emails ?? null,
      smsRequests: outcomes?.smsRequests ?? null}};
}

export async function keywordAccess(req, db, auth, env) {
  const actor = await verifySignIn(req, auth);
  const profile = await db.collection("centralAdmin/root/users")
      .doc(actor.uid).get();
  const access = getAccess(profile, actor);
  const pages = profile.data().pageAccess || {};
  const level = ["planner", "studio", "settings"].find((key) =>
    Object.hasOwn(pages, key));
  const planner = ["admin", "approve", "edit", "propose", "view"]
      .includes(pages[level]);
  const canCreateSms = canSetUpSms(pages, env);
  return {planner, access, canCreateSms};
}

export function createKeywordAnalytics({db, auth, readSms, env = process.env,
  now = Date.now, readOutcomes = keywordOutcomes, listAutomations}) {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const fail = (status) => res.status(status).json({error:
      status === 400 ? "Choose a date range of up to 366 days." :
      status === 403 || status === 401 ? "Sign in with Central access." :
      "Keyword data is unavailable. Please try again."});
    if (req.method !== "POST") return fail(405);
    try {
      const {access, planner, canCreateSms} =
        await keywordAccess(req, db, auth, env);
      const {action, start, end} = req.body || {};
      if (action === "catalog") {
        if (!planner) return fail(403);
        const [result, catalog] = await Promise.all([
          readSms({fresh: canCreateSms}),
          listAutomations ? listAutomations().catch(() => null) : [],
        ]);
        const automations = (catalog || []).map(({id, name}) => ({id, name}));
        const rows = result.rows.map(({keyword, steps}) => ({keyword, steps}));
        return res.json({canCreateSms, rows, partial: result.partial,
          automations, automationError: !catalog});
      }
      if (!planner && !access.view) return fail(403);
      if (action !== "analytics") return fail(400);
      const range = period(start, end);
      const [social, sms, outcomes, saved] = await Promise.allSettled([
        socialActivity(db, range, env, now()), readSms({start, end}),
        readOutcomes(db, range), savedKeywords(db),
      ]);
      const result = combine(range, social.value, sms.value, outcomes.value,
          planner, saved.value);
      if (saved.status === "rejected") result.partial = true;
      result.coverage.catalogError = saved.status === "rejected";
      result.coverage.socialError = social.status === "rejected";
      return res.json(result);
    } catch (error) {
      return fail([400, 401, 403].includes(error.status) ? error.status : 503);
    }
  };
}
