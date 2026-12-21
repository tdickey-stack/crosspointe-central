import {accounts} from "./sermon-reply.js";

export const routeCollection = "centralSermonLinks";
const facebookPost = new RegExp("^" + accounts.facebook + "_[0-9]{1,32}$");

export function routeKey(platform, mediaId) {
  if (typeof mediaId !== "string") return "";
  if (platform === "facebook" && facebookPost.test(mediaId) ||
      platform === "instagram" && /^\d{1,32}$/.test(mediaId)) {
    return platform + "_" + mediaId;
  }
  return "";
}

// Only an absent document permits the original pilot settings to apply.
// A paused or malformed document overrides the pilot with no destination.
export function effectiveVideoId(platform, mediaId, data, env = process.env) {
  if (!routeKey(platform, mediaId)) return "";
  let id;
  if (data === undefined) {
    const pilot = platform === "facebook" ? env.SERMON_FACEBOOK_POST_ID :
      env.SERMON_INSTAGRAM_MEDIA_ID;
    if (mediaId !== pilot) return "";
    id = env.SERMON_YOUTUBE_VIDEO_ID;
  } else {
    if (data?.active !== true || data.platform !== platform ||
        data.mediaId !== mediaId) return "";
    id = data.videoId;
  }
  return typeof id === "string" && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : "";
}

// Only authenticated, top-level SERMON candidates reach this point. Resolve
// all distinct clips before creating receipts so failed reads are retryable.
export async function readRoutes(db, candidates) {
  const ids = new Set(candidates.map((m) => routeKey(m.platform, m.mediaId)));
  if (!ids.size) return new Map();
  if (ids.size > 50) throw new Error("Too many SERMON clips in one delivery");
  const links = db.collection(routeCollection);
  const snapshots = await db.getAll(...Array.from(ids, (id) => links.doc(id)));
  const routes = new Map();
  for (const snapshot of snapshots) {
    if (!ids.delete(snapshot.id)) throw new Error("Unexpected SERMON route");
    if (snapshot.exists === false) continue;
    const data = snapshot.data();
    if (!data) throw new Error("Unreadable SERMON route");
    routes.set(snapshot.id, data);
  }
  if (ids.size) throw new Error("Incomplete SERMON route lookup");
  return routes;
}
