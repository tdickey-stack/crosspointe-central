import {newsletterConfigured} from "../social-optin/config.js";
import {replyButtonTitle} from "./social-button.js";

// Facebook Login, using the Page token for both accounts. Instagram's
// professional account ID is distinct from its linked Facebook Page ID.
export const accounts = Object.freeze({
  facebook: "62276858269",
  instagram: "17841400574553798",
});
const youtube = /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/;

export function keywordOf(text) {
  if (typeof text !== "string") return "";
  const word = text.trim();
  return /^[a-z][a-z0-9_]{1,23}$/i.test(word) ? word.toUpperCase() : "";
}

export const defaultSermonIntro =
  "Here’s the full sermon you requested from CrossPointe Church:";

function replyMessage({platform, sermonUrl, workflow}, {link, sermonIntro}) {
  const text = workflow ? workflow.message : sermonIntro || defaultSermonIntro;
  const destination = workflow ? workflow.url : sermonUrl;
  if (!destination) return {text};
  const url = link || destination;
  // Instagram web doesn't display button templates. Keep its link visible.
  if (platform !== "facebook") return {text: text + "\n" + url};
  const title = replyButtonTitle(workflow || {keyword: "SERMON"});
  return {attachment: {type: "template", payload: {
    template_type: "button", text, buttons: [{type: "web_url", title, url}],
  }}};
}

function epochMs(value) {
  if (!/^\d{10}(?:\d{3})?$/.test(String(value))) return NaN;
  return Number(value) * (String(value).length === 10 ? 1000 : 1);
}

function fresh(time, env, now, workflow) {
  if (workflow && (!Number.isFinite(workflow.since) ||
      time < workflow.since)) return false;
  const value = env.SERMON_REPLY_FROM;
  const start = Date.parse(value || "");
  if (!Number.isFinite(start) || start > now ||
      new Date(start).toISOString() !== value) return false;
  if (env.SERMON_REPLY_MODE === "test" && now - start >= 86400000) {
    return false;
  }
  return Number.isFinite(time) && time >= start &&
    time >= now - 15 * 60 * 1000 && time <= now + 60000;
}

// Filter inbound requests before reading any saved keyword or playlist.
export function eligibleCandidate(match, env, now) {
  const mode = env.SERMON_REPLY_MODE;
  if (mode !== "test" && mode !== "live") return false;
  const {platform, authorId, commentId, createdTime, keyword} = match;
  if (!Object.hasOwn(accounts, platform) ||
      typeof authorId !== "string" || !/^[1-9]\d*$/.test(authorId) ||
      Object.values(accounts).includes(authorId)) return false;
  if (keyword && keyword !== "SERMON" &&
      env.SOCIAL_KEYWORD_REPLIES !== "true") return false;
  if (match.direct === true) {
    if (!keyword || keywordOf(keyword) !== keyword ||
        (keyword === "SERMON" && env.SOCIAL_SERMON_DMS !== "true") ||
        commentId !== undefined || match.mediaId !== undefined ||
        !Number.isSafeInteger(createdTime)) return false;
  } else if (!/^\d+(?:_\d+)?$/.test(commentId)) return false;
  if (mode === "test") {
    const tester = platform === "facebook" ?
      env.SERMON_TEST_FACEBOOK_AUTHOR_ID : env.SERMON_TEST_INSTAGRAM_AUTHOR_ID;
    if (tester !== authorId) return false;
  }

  // Both messaging webhooks report the message's own timestamp in ms.
  const time = match.direct === true ? createdTime :
    epochMs(platform === "facebook" ? createdTime : match.eventTime);
  return fresh(time, env, now, match.workflow);
}

export function eligibleForReply(match, env, now) {
  if (!eligibleCandidate(match, env, now)) return false;
  const {keyword, workflow, platform} = match;
  if (!keyword || keyword === "SERMON") return !workflow;
  if (match.sermonUrl || workflow?.active !== true ||
      workflow.keyword !== keyword || !Array.isArray(workflow.channels) ||
      !workflow.channels.includes(platform)) return false;
  if (workflow.kind === "workflow") {
    return env.KEYWORD_WORKFLOW_ENROLLMENT === "true";
  }
  return workflow.kind !== "newsletter" || newsletterConfigured(env);
}

// Instagram entry.time is notification time. Verify when the comment was
// created before any send. One read per post per batch.
// If a comment is absent from this bounded window, skip it rather than
// guessing or traversing a viewer's history.
export function instagramTimes(fetchImpl) {
  const pending = new Map();
  async function read(mediaId, token) {
    if (!/^\d+$/.test(mediaId)) return null;
    try {
      const response = await fetchImpl(
          "https://graph.facebook.com/v27.0/" + mediaId +
          "/comments?fields=id,timestamp&limit=50", {
            method: "GET", redirect: "error", signal: AbortSignal.timeout(3000),
            headers: {Authorization: "Bearer " + token},
          });
      if (!response.ok) return null;
      const {data} = await response.json();
      if (!Array.isArray(data)) return null;
      return new Map(data.map(({id, timestamp}) =>
        [id, Date.parse(timestamp)]));
    } catch {
      return null;
    }
  }
  return (mediaId, token) => {
    if (!pending.has(mediaId)) pending.set(mediaId, read(mediaId, token));
    return pending.get(mediaId);
  };
}

// Once a request might have reached Meta, a timeout is ambiguous. Never
// automatically send a second message, even if Meta redelivers the webhook.
export async function sendPrivateReply(match, token, context) {
  const {fetchImpl, now, env, deadline, times} = context;
  const direct = match.direct === true;
  if (!token || !Object.hasOwn(accounts, match.platform)) {
    return {status: "unconfigured"};
  }
  if (direct && !match.workflow && (typeof match.sermonUrl !== "string" ||
      !youtube.test(match.sermonUrl))) {
    return {status: "unconfigured"};
  }
  if (!direct && match.platform === "instagram") {
    const created = await times(match.mediaId, token);
    if (!created) return {status: "lookup_failed"};
    if (!fresh(created.get(match.commentId), env, now(), match.workflow)) {
      return {status: "unverified_time"};
    }
  }
  if (now() >= deadline || !eligibleForReply(match, env, now())) {
    return {status: "expired"};
  }
  if (env.SERMON_REPLY_MODE === "test") {
    if (!await context.claimTest(match.platform)) return {status: "test_used"};
    if (now() >= deadline || !eligibleForReply(match, env, now())) {
      return {status: "expired"};
    }
  }
  // With Facebook Login, Instagram DMs use the linked Page's Send API
  // and an Instagram-scoped recipient ID. Comment replies retain their route.
  const account = direct ? accounts.facebook : accounts[match.platform];
  const url = "https://graph.facebook.com/v27.0/" + account + "/messages";
  const payload = {
    recipient: direct ? {id: match.authorId} : {comment_id: match.commentId},
    message: replyMessage(match, context),
  };
  if (direct && match.platform === "facebook") {
    payload.messaging_type = "RESPONSE";
  }
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    const body = await response.json();
    if (response.ok && !body?.error &&
        typeof body?.message_id === "string" && body.message_id) {
      return {status: "accepted"};
    }
    if (body?.error && response.status < 500) {
      const code = body.error.code;
      return Number.isSafeInteger(code) ?
        {status: "rejected", code} : {status: "rejected"};
    }
  } catch {
    // Never log the exception, payload, token, recipient or Graph response.
  }
  return {status: "unknown"};
}
