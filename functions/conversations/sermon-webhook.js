import {createHash, createHmac, timingSafeEqual} from "node:crypto";

import {
  accounts, eligibleForReply, instagramTimes, sendPrivateReply,
} from "./sermon-reply.js";

const collection = "centralSermonReceipts";

function equalText(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function matchComment(platform, accountId, change, env, eventTime) {
  const fb = platform === "page";
  const value = change?.value;
  if (!value || value.from?.id === accountId) return;
  if (fb) {
    if (change.field !== "feed" || value.item !== "comment" ||
        value.verb !== "add") return;
  } else if (change.field !== "comments") {
    return;
  }

  const expected = fb ? env.SERMON_FACEBOOK_POST_ID :
    env.SERMON_INSTAGRAM_MEDIA_ID;
  const mediaId = fb ? value.post_id : value.media?.id;
  if (!expected || mediaId !== expected) return;
  // Page top-level comments can include the post itself as parent.
  if (value.parent_id && !(fb && value.parent_id === mediaId)) return;
  const text = fb ? value.message : value.text;
  if (typeof text !== "string" || !/^SERMON$/i.test(text.trim())) {
    return;
  }
  const commentId = fb ? value.comment_id : value.comment_id || value.id;
  if (typeof commentId !== "string" || !commentId.trim()) return;

  // The raw identifiers below stay in memory for this request only.
  const key = createHash("sha256")
      .update(JSON.stringify([platform, accountId, commentId])).digest("hex");
  return {
    key, platform: fb ? "facebook" : "instagram", mediaId,
    commentId, authorId: value.from?.id, eventTime,
    createdTime: value.created_time,
  };
}

export function sermonReceipts(payload, env) {
  const videoId = env.SERMON_YOUTUBE_VIDEO_ID;
  if (typeof videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    return [];
  }
  const sermonUrl = "https://www.youtube.com/watch?v=" + videoId;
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
        const match = matchComment(platform, accountId, change, env,
            entry.time);
        if (match) matches.set(match.key, {...match, sermonUrl});
      }
    }
  }
  return [...matches.values()];
}

// Internal processor shared with a local operator test. No unsigned HTTP
// endpoint is exposed. A test session allows only one attempt per platform.
export function sermonRecorder({
  db, env, pageToken, fetchImpl = fetch, now = Date.now,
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
  async function record(match) {
    const {key, platform, mediaId, sermonUrl} = match;
    const ref = db.collection(collection).doc(key);
    const eligible = eligibleForReply(match, env, now());
    const token = eligible ? pageToken() : "";
    if (eligible && (!token || now() >= context.deadline)) {
      throw new Error("Reply service unavailable");
    }
    const receipt = {platform, mediaId, sermonUrl, receivedAt: new Date(now())};
    if (eligible) receipt.reply = {status: "claimed"};
    try {
      // This single atomic create is also the permission to attempt a send.
      // Replays of test, ignored and historical receive-only matches stop here.
      await ref.create(receipt);
    } catch (error) {
      if (error.code === 6) return "duplicate";
      throw error;
    }
    if (!eligible) {
      console.info("SERMON receipt created", platform);
      return;
    }

    const reply = await sendPrivateReply(match, token, context);
    console.info("SERMON private reply", platform, reply.status, reply.code);
    await ref.update({reply});
    return reply.status;
  }

  return {record, deadline: context.deadline};
}

export function createSermonWebhook({
  db, appSecret, verifyToken, env = process.env, pageToken = () => "",
  fetchImpl = fetch, now = Date.now,
}) {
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
      db, env, pageToken, fetchImpl, now,
    });
    const receipts = sermonReceipts(payload, env);
    // Bound write concurrency. A failed delivery can safely be replayed.
    for (let i = 0; i < receipts.length; i += 20) {
      if (now() >= deadline) return res.status(503).end();
      const results = await Promise.allSettled(
          receipts.slice(i, i + 20).map(record));
      if (results.some((r) => r.status === "rejected")) {
        return res.status(503).end();
      }
    }
    return res.status(200).end();
  };
}
