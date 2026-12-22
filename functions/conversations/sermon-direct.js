import {createHash} from "node:crypto";
import {accounts, eligibleCandidate, keywordOf} from "./sermon-reply.js";

// Only inbound plain text can request a reply. Ignore echoes,
// deletions, attachments, story replies, quick replies and unsupported media.
function plainRequest(message) {
  if (typeof message?.mid !== "string" || !/^[!-~]+$/.test(message.mid)) {
    return false;
  }
  return Object.keys(message).every((key) =>
    ["mid", "text", "seq"].includes(key) ||
    (["is_echo", "is_deleted", "is_unsupported"].includes(key) &&
      message[key] === false));
}

// Called only after verification of the original webhook bytes. Keep the
// message ID out of storage and use a separate namespace from comment IDs.
export function directCandidates(payload, env, nowMs) {
  if (env.SOCIAL_SERMON_DMS !== "true" &&
      env.SOCIAL_KEYWORD_REPLIES !== "true") return [];
  const matches = new Map();
  for (const event of Array.isArray(payload) ? payload : [payload]) {
    if (event?.object !== "page" && event?.object !== "instagram") continue;
    const platform = event.object === "page" ? "facebook" : "instagram";
    const account = accounts[platform];
    if (!Array.isArray(event.entry)) continue;
    for (const entry of event.entry) {
      if (entry?.id !== account || !Array.isArray(entry.messaging)) continue;
      for (const item of entry.messaging) {
        if (item?.recipient?.id !== account || !plainRequest(item.message)) {
          continue;
        }
        const keyword = keywordOf(item.message.text);
        if (!keyword) continue;
        const key = createHash("sha256").update(JSON.stringify(
            ["dm", platform, account, item.message.mid])).digest("hex");
        const match = {key, platform, authorId: item.sender?.id, direct: true,
          keyword, createdTime: item.timestamp};
        // Never choose between conflicting requests for the same message.
        const prior = matches.get(key);
        if (prior === undefined) {
          matches.set(key, match);
        } else if (prior && (prior.authorId !== match.authorId ||
            prior.createdTime !== match.createdTime ||
            prior.keyword !== keyword)) {
          matches.set(key, null);
        }
      }
    }
  }
  return [...matches.values()].filter((m) =>
    m && eligibleCandidate(m, env, nowMs));
}
