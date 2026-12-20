// Facebook Login, using the Page token for both accounts. Instagram's
// professional account ID is distinct from its linked Facebook Page ID.
export const accounts = Object.freeze({
  facebook: "62276858269",
  instagram: "17841400574553798",
});

export function replyText(sermonUrl) {
  return "Here’s the full sermon you requested from CrossPointe Church:\n" +
    sermonUrl + "\n\nThis is an automated reply. " +
    "If you’d like to talk with someone, email central@crosspointe.tv.";
}

function epochMs(value) {
  if (!/^\d{10}(?:\d{3})?$/.test(String(value))) return NaN;
  return Number(value) * (String(value).length === 10 ? 1000 : 1);
}

function fresh(time, env, now) {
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

export function eligibleForReply(match, env, now) {
  const mode = env.SERMON_REPLY_MODE;
  if (mode !== "test" && mode !== "live") return false;
  const {platform, authorId, commentId, eventTime, createdTime} = match;
  if (!Object.hasOwn(accounts, platform) ||
      typeof authorId !== "string" || !/^\d+$/.test(authorId) ||
      authorId === accounts[platform] ||
      !/^\d+(?:_\d+)?$/.test(commentId)) return false;
  if (mode === "test") {
    const tester = platform === "facebook" ?
      env.SERMON_TEST_FACEBOOK_AUTHOR_ID : env.SERMON_TEST_INSTAGRAM_AUTHOR_ID;
    if (tester !== authorId) return false;
  }

  if (platform === "facebook") return fresh(epochMs(createdTime), env, now);
  return fresh(epochMs(eventTime), env, now);
}

// Instagram entry.time is notification time. Check the actual creation time
// against the selected Reel before any send. One read per signed batch.
// If a comment is absent from this bounded window, skip it rather than
// guessing or traversing a viewer's history.
export function instagramTimes(fetchImpl) {
  let pending;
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
    if (!pending) pending = read(mediaId, token);
    return pending;
  };
}

// Once a request might have reached Meta, a timeout is ambiguous. Never
// automatically send a second message, even if Meta redelivers the webhook.
export async function sendPrivateReply(match, token, context) {
  const {fetchImpl, now, env, deadline, times} = context;
  const account = accounts[match.platform];
  if (!token || !account) return {status: "unconfigured"};
  if (match.platform === "instagram") {
    const created = await times(match.mediaId, token);
    if (!created) return {status: "lookup_failed"};
    if (!fresh(created.get(match.commentId), env, now())) {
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
  const url = "https://graph.facebook.com/v27.0/" + account + "/messages";
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        recipient: {comment_id: match.commentId},
        message: {text: replyText(match.sermonUrl)},
      }),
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
