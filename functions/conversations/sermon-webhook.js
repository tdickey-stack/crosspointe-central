import {socialSavings} from "./social-link.js";
import {startActivity} from "./keyword-activity.js";
import {directCandidates} from "./sermon-direct.js";
import {readSermonReply} from "./sermon-intro.js";
import {watchUrl} from "./sermon-latest.js";
import {createHash, createHmac, timingSafeEqual} from "node:crypto";

import {
  accounts, eligibleCandidate, eligibleForReply, instagramTimes, keywordOf,
  sendPrivateReply,
} from "./sermon-reply.js";
import {effectiveVideoId, readRoutes, routeKey} from "./sermon-routes.js";
import {workflowLookup, workflowMode} from "./keyword-workflows.js";
import {devotionalWorkflow} from "./devotionals.js";

const collection = "centralSermonReceipts";

function equalText(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function matchComment(platform, accountId, change, eventTime, keywords) {
  const fb = platform === "page";
  const value = change?.value;
  if (!value || value.from?.id === accountId) return;
  if (fb) {
    if (change.field !== "feed" || value.item !== "comment" ||
        value.verb !== "add") return;
  } else if (change.field !== "comments") {
    return;
  }

  const mediaId = fb ? value.post_id : value.media?.id;
  if (!routeKey(fb ? "facebook" : "instagram", mediaId)) return;
  // Page top-level comments can include the post itself as parent.
  if (value.parent_id && !(fb && value.parent_id === mediaId)) return;
  const keyword = keywordOf(fb ? value.message : value.text);
  if (!keyword || !keywords && keyword !== "SERMON") return;
  const commentId = fb ? value.comment_id : value.comment_id || value.id;
  if (typeof commentId !== "string" || !commentId.trim()) return;

  // The raw identifiers below stay in memory for this request only.
  const key = createHash("sha256")
      .update(JSON.stringify([platform, accountId, commentId])).digest("hex");
  return {
    key, keyword, platform: fb ? "facebook" : "instagram", mediaId,
    commentId, authorId: value.from?.id, eventTime,
    createdTime: value.created_time,
  };
}

function commentCandidates(payload, keywords = false) {
  const matches = new Map();
  for (const event of Array.isArray(payload) ? payload : [payload]) {
    const platform = event?.object;
    if (platform !== "page" && platform !== "instagram") continue;
    const accountId = platform === "page" ? accounts.facebook :
      accounts.instagram;
    if (!Array.isArray(event.entry)) continue;
    for (const entry of event.entry) {
      if (entry?.id !== accountId || !Array.isArray(entry.changes)) continue;
      for (const change of entry.changes) {
        const match = matchComment(platform, accountId, change, entry.time,
            keywords);
        if (!match) continue;
        // Ignore conflicting posts, senders or keywords for a single comment.
        const prior = matches.get(match.key);
        matches.set(match.key, prior === undefined ||
          prior?.mediaId === match.mediaId &&
          prior.authorId === match.authorId &&
          prior.keyword === match.keyword ? match : null);
      }
    }
  }
  return [...matches.values()].filter(Boolean);
}

function resolveReceipts(candidates, env, routes, workflows, defaults) {
  const receipts = [];
  for (const match of candidates) {
    const {platform, mediaId, keyword} = match;
    if (keyword === "READ") {
      // Resolve against the published plan while claiming the receipt.
      receipts.push(match);
      continue;
    }
    if (keyword !== "SERMON") {
      const workflow = workflows?.get(keyword);
      if (workflow) receipts.push({...match, workflow});
      continue;
    }
    const data = routes?.get(routeKey(platform, mediaId));
    const videoId = effectiveVideoId(platform, mediaId, data, env);
    if (!videoId) {
      // Unlink explicitly removes a clip override, even for the original
      // pilot. A paused link or damaged record must never silently reroute.
      const unlinked = data === undefined || (data?.platform === platform &&
        data.mediaId === mediaId && data.active === false &&
        data.videoId === "" && data.revision > 0);
      if (defaults && unlinked) defaults.push(match);
      continue;
    }
    const sermonUrl = "https://www.youtube.com/watch?v=" + videoId;
    receipts.push({...match, sermonUrl});
  }
  return receipts;
}

// Local operator checks use only their explicit pilot configuration.
export function sermonReceipts(payload, env) {
  return resolveReceipts(commentCandidates(payload), env);
}

// Bound each optional read so a slow lookup leaves time for delivery.
async function prepareWithinDeadline(task, ms = 400) {
  let timer;
  try {
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    });
    return await Promise.race([task, timeout]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// Internal processor shared with a local operator test. No unsigned HTTP
// endpoint is exposed. A test session allows only one attempt per platform.
export function sermonRecorder({
  db, env, pageToken, fetchImpl = fetch, now = Date.now, analyticsKey,
  preparationMs = 400,
}) {
  async function claimTest(platform) {
    const session = createHash("sha256")
        .update(JSON.stringify([platform, env.SERMON_REPLY_FROM]))
        .digest("hex");
    try {
      await db.collection(collection).doc("test-" + session).create({
        platform, receivedAt: new Date(now()), testAttempt: true,
      });
      return true;
    } catch (error) {
      if (error.code === 6) return false;
      throw error;
    }
  }

  const context = {deadline: now() + 10000, fetchImpl, env, now, claimTest,
    times: instagramTimes(fetchImpl)};
  let sermonReply;
  async function record(match) {
    const {key, platform, mediaId, sermonUrl} = match;
    const read = match.keyword === "READ";
    let {workflow} = match;
    const ref = db.collection(collection).doc(key);
    const eligible = read ? eligibleCandidate(match, env, now()) :
      eligibleForReply(match, env, now());
    if ((read || workflow || match.direct) && !eligible) return;
    const token = eligible ? pageToken() : "";
    if (eligible && (!token || now() >= context.deadline)) {
      throw new Error("Reply service unavailable");
    }
    const receipt = {platform, receivedAt: new Date(now())};
    if (match.direct) receipt.source = "dm";
    else receipt.mediaId = mediaId;
    if (eligible) receipt.reply = {status: "claimed"};
    try {
      // This single atomic create is also the permission to attempt a send.
      // Replays of test, ignored and historical receive-only matches stop here.
      if (read) {
        workflow = await db.runTransaction(async (tx) => {
          const plan = await devotionalWorkflow(db, tx, match, now);
          if (!plan || !eligibleForReply({...match, workflow: plan},
              env, now())) return;
          tx.create(ref, {...receipt, keyword: "READ", planId: plan.planId,
            revision: plan.revision});
          return plan;
        });
        if (!workflow) return;
        match = {...match, workflow};
      } else if (workflow) {
        // A keyword can be deleted or edited between matching the webhook
        // and claiming the reply. Only the current revision may claim it.
        const route = db.collection("centralSocialWorkflows")
            .doc(workflow.keyword);
        const claimed = await db.runTransaction(async (tx) => {
          const current = (await tx.get(route)).data();
          if (current?.active !== true || current.deleted ||
              current.revision !== workflow.revision) return false;
          tx.create(ref, {...receipt, keyword: workflow.keyword,
            revision: workflow.revision});
          return true;
        });
        if (!claimed) return;
      } else {
        await ref.create({...receipt, sermonUrl});
      }
    } catch (error) {
      if (error.code === 6) return "duplicate";
      throw error;
    }
    if (!eligible) {
      console.info("SERMON receipt created", platform);
      return;
    }

    // Share one read per delivery, only after a SERMON claim succeeds.
    if (!workflow && !sermonReply) {
      sermonReply = prepareWithinDeadline(readSermonReply(db), preparationMs);
    }
    const settings = workflow || await sermonReply;
    const shortenSocial = !!settings && settings.shortenSocial !== false;
    const activity = startActivity(db, {...match, shortenSocial}, env,
        analyticsKey, now()).catch(() => {
      console.warn("Keyword analytics unavailable");
      return null;
    });
    // Leave time for Instagram verification and send even on slow storage.
    let link;
    if (shortenSocial && socialSavings(workflow?.url || sermonUrl) &&
        context.deadline - now() > 8500) {
      link = (await prepareWithinDeadline(activity, preparationMs))?.link;
    }
    const reply = await sendPrivateReply(match, token, {...context, link,
      sermonIntro: workflow ? undefined : settings?.message});
    console.info(workflow ? "Keyword private reply" : "SERMON private reply",
        platform, reply.status, reply.code);
    await Promise.all([ref.update({reply}), activity.then((metric) => {
      if (!metric?.ref) return;
      const update = {status: reply.status};
      if (!link && metric.link) update.target = null;
      return metric.ref.update(update).catch(() =>
        console.warn("Keyword outcome unavailable"));
    })]);
    return reply.status;
  }

  return {record, deadline: context.deadline};
}

export function createSermonWebhook({
  db, appSecret, verifyToken, env = process.env, pageToken = () => "",
  fetchImpl = fetch, now = Date.now, useRoutes = false, latest, syncPlans,
  preparationMs,
}) {
  const lookup = workflowLookup(db, now);
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.method === "GET") {
      const token = verifyToken();
      if (!token) return res.status(503).end();
      const challenge = req.query["hub.challenge"];
      if (req.query["hub.mode"] !== "subscribe" ||
          !equalText(req.query["hub.verify_token"], token) ||
          typeof challenge !== "string" || !challenge) {
        return res.status(403).end();
      }
      return res.status(200).type("text/plain").send(challenge);
    }
    if (req.method !== "POST") {
      return res.set("Allow", "GET, POST").status(405).end();
    }

    const secret = appSecret();
    if (!secret) return res.status(503).end();
    const raw = req.rawBody;
    if (!Buffer.isBuffer(raw)) return res.status(400).end();
    if (raw.length > 1024 * 1024) return res.status(413).end();
    const mac = createHmac("sha256", secret).update(raw).digest("hex");
    if (!equalText(req.get("X-Hub-Signature-256"), "sha256=" + mac)) {
      return res.status(401).end();
    }
    let payload;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch {
      return res.status(400).end();
    }
    const {record, deadline} = sermonRecorder({
      db, env, pageToken, fetchImpl, now, analyticsKey: secret, preparationMs,
    });
    const keywords = useRoutes && workflowMode(env) !== "off";
    const candidates = commentCandidates(payload, keywords)
        .filter((m) => m.keyword === "SERMON" ||
          eligibleCandidate(m, env, now()));
    // Direct SERMON requests use the playlist independently of the fallback
    // switch for unlinked posts. READ never uses the playlist or fallback.
    const direct = useRoutes ? directCandidates(payload, env, now()) : [];
    candidates.push(...direct.filter((m) => m.keyword !== "SERMON"));
    let routes;
    let workflows;
    let unavailable = false;
    // Production opts in at composition. A storage outage must never be
    // mistaken for a missing override (especially a paused pilot clip).
    if (useRoutes) {
      try {
        const sermons = candidates.filter((m) => m.keyword === "SERMON");
        const other = candidates.filter((m) =>
          m.keyword !== "SERMON" && m.keyword !== "READ");
        [routes, workflows] = await Promise.all([
          readRoutes(db, sermons), lookup(other),
        ]);
        if (syncPlans && sermons.length) {
          const eligible = sermons.filter((m) =>
            eligibleForReply(m, env, now()));
          if (eligible.length) {
            // Reserve time for unrelated replies. A retry can finish a slow
            // match, without substituting the default sermon in the meantime.
            const checked = await prepareWithinDeadline(
                syncPlans(eligible, new Map(routes)), 3000);
            if (checked) routes = checked;
            else {
              unavailable = true;
              for (const {platform, mediaId} of eligible) {
                const id = routeKey(platform, mediaId);
                if (!routes.has(id) &&
                    !effectiveVideoId(platform, mediaId, undefined, env)) {
                  routes.set(id, {active: false});
                }
              }
            }
          }
        }
      } catch {
        return res.status(503).end();
      }
    }
    const missing = useRoutes && env.SOCIAL_SERMON_FALLBACK === "true" ?
      [] : null;
    const receipts = resolveReceipts(candidates, env, routes, workflows,
        missing);
    const waiting = (missing || []).filter((m) =>
      eligibleForReply(m, env, now()));
    waiting.push(...direct.filter((m) => m.keyword === "SERMON"));
    if (waiting.length) {
      try {
        const sermonUrl = watchUrl(await latest());
        if (!sermonUrl) throw new Error("No full sermon.");
        for (const m of waiting) receipts.push({...m, sermonUrl});
      } catch {
        // Still deliver unrelated linked replies. Atomic receipts make a
        // retry of this mixed batch safe once the playlist is available.
        unavailable = true;
      }
    }
    // Bound write concurrency. A failed delivery can safely be replayed.
    for (let i = 0; i < receipts.length; i += 20) {
      if (now() >= deadline) return res.status(503).end();
      const results = await Promise.allSettled(
          receipts.slice(i, i + 20).map(record));
      if (results.some((r) => r.status === "rejected")) {
        return res.status(503).end();
      }
    }
    return res.status(unavailable ? 503 : 200).end();
  };
}
