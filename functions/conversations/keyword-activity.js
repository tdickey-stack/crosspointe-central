import {createHash, createHmac, randomBytes} from "node:crypto";
import {linkPrefix, socialSavings} from "./social-link.js";
import {safeDestination} from "./keyword-workflows.js";

export const activity = "centralKeywordActivity";
const targets = "centralKeywordDestinations";
const days = 86400000;
export const retentionDays = 400;

export function trackingStart(env) {
  const input = env.KEYWORD_ANALYTICS_FROM;
  return typeof input === "string" && /^\d{4}-\d\d-\d\dT/.test(input) &&
    input.endsWith("Z") ? Date.parse(input) : NaN;
}

function allowed(url) {
  if (typeof url !== "string" || url.startsWith(linkPrefix)) return false;
  if (/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(url)) {
    return true;
  }
  try {
    return safeDestination({kind: "link", url}) === url;
  } catch {
    return false;
  }
}

function targetKey(code) {
  return "social-" + createHash("sha256").update(code).digest("base64url");
}

async function shortCode(db, url, tracked) {
  // Untracked replies share a destination code. Tracked replies need a new
  // code per message. Permanent records contain only the approved URL.
  for (let attempt = 0; attempt < 3; attempt++) {
    // Leave punctuation out of plain-text links in Instagram messages.
    const bytes = tracked ? randomBytes(12) :
      createHash("sha256").update(attempt + ":" + url).digest();
    const token = bytes.toString("base64url").replace(/[-_]/g, "").slice(0, 8);
    if (token.length !== 8) continue;
    const code = (tracked ? "s" : "u") + token;
    const ref = db.collection(targets).doc(targetKey(code));
    try {
      await ref.create({url});
      return code;
    } catch (error) {
      if (error.code !== 6 && error.code !== "already-exists") throw error;
      // Never reuse a tracked code or redirect a collision to another URL.
      if (!tracked && (await ref.get()).data()?.url === url) return code;
    }
  }
}

// Shortening is independent of the analytics switches. Only the winning
// webhook receipt prepares a link. Failure falls back to the direct URL.
export async function startActivity(db, match, env, secret, time) {
  const {platform, authorId, mediaId, workflow} = match;
  const measure = env.SERMON_REPLY_MODE === "live" &&
    trackingStart(env) <= time && secret && authorId;
  const tracked = measure && env.KEYWORD_TRACK_LINKS === "true";
  const destination = workflow?.url || match.sermonUrl;
  const shorten = workflow ? workflow.shortenSocial : match.shortenSocial;
  let code;
  if (shorten !== false && socialSavings(destination) && allowed(destination)) {
    try {
      code = await shortCode(db, destination, tracked);
    } catch {
      // A destination outage should not suppress the request count.
    }
  }
  const link = code && linkPrefix + code;
  if (!measure) return link ? {link} : null;
  const actor = createHmac("sha256", secret)
      .update(JSON.stringify(["keyword-v1", platform, authorId]))
      .digest("base64url");
  const row = {
    platform, keyword: workflow?.keyword || "SERMON",
    actor, receivedAt: new Date(time),
    expiresAt: new Date(time + retentionDays * days),
    source: match.direct ? "dm" : "comment", status: "pending",
  };
  if (mediaId) row.mediaId = mediaId;
  if (tracked && code) row.target = targetKey(code);
  const id = row.target ? code : randomBytes(18).toString("base64url");
  const ref = db.collection(activity).doc(id);
  await ref.create(row);
  return {ref, link};
}

function countableOpen(req) {
  const agent = req.get("user-agent") || "";
  if (req.method !== "GET" || !agent ||
      /bot|spider|crawl|preview|facebookexternalhit/i.test(agent) ||
      /meta-external|fetcher|whatsapp|linkexpander/i.test(agent)) {
    return false;
  }
  return !["purpose", "sec-purpose", "x-purpose", "x-moz"].some((header) =>
    /prefetch|prerender|preview/i.test(req.get(header) || ""));
}

export function createKeywordLink(db) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");
    res.set("X-Robots-Tag", "noindex, nofollow");
    if (!["GET", "HEAD"].includes(req.method)) return res.status(405).end();
    const match = /^\/k\/([\w-]{24})\/([\w-]{24})$/.exec(req.path);
    const sms = /^\/k\/([A-Z][A-Z0-9]{3,23})(?:-([a-z0-9]{1,11}))?$/.exec(
        req.path);
    const code = /^\/k\/([su][\w-]{8})$/.exec(req.path)?.[1];
    if (!match && !sms && !code) return res.status(404).end();
    const target = code ? targetKey(code) : (match || sms)[1];
    const id = code?.startsWith("s") ? code : match?.[2];
    let url;
    try {
      // SMS destinations are untracked and pinned to the issued revision.
      const collection = sms ? "centralKeywordSmsSetups" : targets;
      const row = (await db.collection(collection).doc(target).get()).data();
      if (sms) {
        const revision = sms[2] ? parseInt(sms[2], 36) : 1;
        url = row?.shortDestinations?.[revision] ||
          (!sms[2] && row?.shortDestination);
      } else {
        url = row?.url;
      }
    } catch {
      return res.status(503).end();
    }
    if (!allowed(url)) return res.status(404).end();
    // Count one open per sent link. Previews may still make normal GETs.
    if (id && countableOpen(req)) {
      try {
        const ref = db.collection(activity).doc(id);
        await db.runTransaction(async (tx) => {
          const row = (await tx.get(ref)).data();
          if (row?.target === target && !row.opened &&
              row.expiresAt.toMillis() > Date.now()) {
            tx.update(ref, {opened: true});
          }
        });
      } catch {
        // Analytics must never strand visitors.
      }
    }
    return res.set("Location", url).status(302).end();
  };
}
