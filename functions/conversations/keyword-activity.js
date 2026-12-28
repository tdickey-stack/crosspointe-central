import {createHmac, randomBytes} from "node:crypto";
import {safeDestination} from "./keyword-workflows.js";

export const activity = "centralKeywordActivity";
const targets = "centralKeywordDestinations";
const days = 86400000;
const domain = "https://central.crosspointe.tv";
export const retentionDays = 400;

export function trackingStart(env) {
  const input = env.KEYWORD_ANALYTICS_FROM;
  return typeof input === "string" && /^\d{4}-\d\d-\d\dT/.test(input) &&
    input.endsWith("Z") ? Date.parse(input) : NaN;
}

function allowed(url) {
  if (typeof url !== "string" || url.startsWith(domain + "/k/")) return false;
  if (/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(url)) {
    return true;
  }
  try {
    return safeDestination({kind: "link", url}) === url;
  } catch {
    return false;
  }
}

// Called only by the winner of the webhook receipt claim. Analytics must
// never prevent sending the original destination if metrics are unavailable.
export async function startActivity(db, match, env, secret, time) {
  if (env.SERMON_REPLY_MODE !== "live" || !(trackingStart(env) <= time) ||
      !secret || !match.authorId) return null;
  const {platform, authorId, mediaId, workflow} = match;
  const digest = (purpose, value) => createHmac("sha256", secret)
      .update(JSON.stringify(["keyword-v1", purpose, value]))
      .digest("base64url");
  const row = {
    platform, keyword: workflow?.keyword || "SERMON",
    actor: digest(platform, authorId), receivedAt: new Date(time),
    expiresAt: new Date(time + retentionDays * days),
    source: match.direct ? "dm" : "comment", status: "pending",
  };
  if (mediaId) row.mediaId = mediaId;
  const id = randomBytes(18).toString("base64url");
  const ref = db.collection(activity).doc(id);
  const destination = workflow?.url || match.sermonUrl;
  let link;
  if (env.KEYWORD_TRACK_LINKS === "true" && allowed(destination)) {
    // The destination survives analytics expiry, without retaining the
    // person or the individual tracking ID in the destination collection.
    const target = digest("target", destination).slice(0, 24);
    const route = db.collection(targets).doc(target);
    let ready = true;
    try {
      await route.create({url: destination});
    } catch (error) {
      // An existing destination is reusable. A storage failure should
      // still count the request and send its original URL.
      ready = error.code === 6;
    }
    if (ready) {
      row.target = target;
      link = domain + "/k/" + target + "/" + id;
    }
  }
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
    if (!match && !sms) return res.status(404).end();
    const target = (match || sms)[1];
    const id = match?.[2];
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
