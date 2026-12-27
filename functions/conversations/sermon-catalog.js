import {accounts} from "./sermon-reply.js";
import {routeKey} from "./sermon-routes.js";

const edges = {
  facebook: "published_posts",
  instagram: "media",
};
const fields = {
  facebook: "id,from,permalink_url,message,full_picture,created_time",
  instagram: "id,owner,permalink,caption,thumbnail_url,timestamp," +
    "media_type,media_product_type",
};

// Compare public links locally. Never request a supplied URL or use its video
// number as the Page post ID that will arrive in the comments webhook.
function reelLink(value) {
  if (typeof value !== "string" || !URL.canParse(value)) return;
  const {protocol, host, username, password, pathname} = new URL(value);
  if (protocol !== "https:" || username || password) return;
  if (/^(?:(?:m|www)\.)?facebook\.com$/.test(host)) {
    const id = pathname.match(/^\/reels?\/(\d+)\/?$/)?.[1];
    if (id) {
      return {platform: "facebook",
        url: `https://www.facebook.com/reel/${id}/`};
    }
  }
  if (/^(?:www\.)?instagram\.com$/.test(host)) {
    const path = /^\/(?:[\w.]+\/)?(?:reels?|p)\/([\w-]+)\/?$/;
    const code = pathname.match(path)?.[1];
    if (code) {
      return {platform: "instagram",
        url: `https://www.instagram.com/reel/${code}/`};
    }
  }
}

// Published posts are available to keyword workflows only. Strip tracking
// parameters and keep ordinary Instagram post URLs distinct from Reels.
export function postLink(value) {
  if (typeof value !== "string" || !URL.canParse(value)) return;
  const {protocol, host, username, password, pathname, searchParams} =
    new URL(value);
  if (protocol !== "https:" || username || password) return;
  if (/^(?:www\.)?instagram\.com$/.test(host)) {
    const path = /^\/(?:[\w.]+\/)?(reels?|p)\/([\w-]+)\/?$/;
    const match = pathname.match(path);
    if (!match) return;
    const type = match[1] === "p" ? "p" : "reel";
    return {platform: "instagram",
      url: `https://www.instagram.com/${type}/${match[2]}/`};
  }
  if (!/^(?:(?:m|www)\.)?facebook\.com$/.test(host)) return;
  const base = "https://www.facebook.com";
  const post = /^\/(?:[\w.]+\/)?(?:posts|videos|photos)\/[\w.]+(?:\/\d+)?\/?$/;
  if (post.test(pathname)) return {platform: "facebook", url: base + pathname};
  if (/^\/photo(?:\.php|\/)?$/.test(pathname)) {
    const id = searchParams.get("fbid");
    if (id && /^\d+$/.test(id)) {
      return {platform: "facebook", url: base + "/photo/?fbid=" + id};
    }
  }
  if (/^\/(?:story|permalink)\.php$/.test(pathname) &&
      searchParams.get("id") === accounts.facebook) {
    const id = searchParams.get("story_fbid");
    if (id && /^\w+$/.test(id)) {
      const url = base + pathname + "?story_fbid=" + id +
        "&id=" + accounts.facebook;
      return {platform: "facebook", url};
    }
  }
  return reelLink(value);
}

function thumbnail(value) {
  if (typeof value !== "string" || !URL.canParse(value)) return "";
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password ||
      !/\.(fbcdn\.net|cdninstagram\.com)$/.test(url.host) ||
      url.searchParams.has("access_token")) return "";
  return url.href;
}

function clipFrom(platform, item, posts) {
  if (typeof item?.id !== "string") return;
  const fb = platform === "facebook";
  if (fb) {
    if (item.from?.id !== accounts.facebook ||
        !item.id.startsWith(accounts.facebook + "_") ||
        !/^\d+_\d+$/.test(item.id)) return;
  } else {
    if (item.owner?.id !== accounts.instagram || !/^\d+$/.test(item.id)) return;
    const reel = item.media_type === "VIDEO" &&
      item.media_product_type === "REELS";
    const feed = item.media_product_type === "FEED" &&
      ["IMAGE", "VIDEO", "CAROUSEL_ALBUM"].includes(item.media_type);
    if (!reel && !(posts && feed)) return;
  }
  const link = (posts ? postLink : reelLink)(
      fb ? item.permalink_url : item.permalink);
  const time = Date.parse(fb ? item.created_time : item.timestamp);
  if (link?.platform !== platform || !Number.isFinite(time)) return;
  const caption = fb ? item.message : item.caption;
  return {
    platform, mediaId: item.id, url: link.url,
    caption: typeof caption === "string" ? caption : "",
    thumbnail: thumbnail(fb ? item.full_picture :
        item.thumbnail_url || (posts && item.media_type === "IMAGE" &&
        item.media_url)),
    publishedAt: new Date(time).toISOString(),
  };
}

async function readAccount(platform, target, pageToken, fetchImpl, posts) {
  if (typeof pageToken !== "string" || !pageToken.trim()) return null;
  const endpoint = new URL(`https://graph.facebook.com/v27.0/` +
    `${accounts[platform]}/${edges[platform]}`);
  endpoint.searchParams.set("fields", fields[platform] +
    (posts && platform === "instagram" ? ",media_url" : ""));
  endpoint.searchParams.set("limit", "50");
  const signal = AbortSignal.timeout(8000);
  const clips = new Map();
  try {
    for (let page = 0; page < (target ? 4 : 1); page++) {
      const response = await fetchImpl(endpoint.href, {
        method: "GET", redirect: "error", signal,
        headers: {Authorization: "Bearer " + pageToken},
      });
      if (!response.ok) return null;
      const result = await response.json();
      if (result?.error || !Array.isArray(result?.data)) return null;
      for (const item of result.data) {
        const clip = clipFrom(platform, item, posts);
        if (!clip) continue;
        if (target && clip.url === target.url) return [clip];
        if (!target) clips.set(clip.mediaId, clip);
      }
      // Graph's next URL can include credentials. Only copy the opaque
      // cursor as one escaped parameter on the same, fixed account edge.
      const after = result.paging?.cursors?.after;
      if (!result.paging?.next || typeof after !== "string" || !after ||
          after === endpoint.searchParams.get("after")) break;
      endpoint.searchParams.set("after", after);
    }
    return [...clips.values()];
  } catch {
    // No Graph errors, raw responses, links with credentials or headers
    // should be exposed to clients or recorded in logs.
    return null;
  }
}

export function loadReels({pageToken, fetchImpl = fetch, url}) {
  return loadCatalog(pageToken, fetchImpl, url, false);
}

export function loadPosts({pageToken, fetchImpl = fetch}) {
  return loadCatalog(pageToken, fetchImpl, undefined, true);
}

function isoDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function scheduledTime(value) {
  if (typeof value === "number" ||
      typeof value === "string" && /^\d+$/.test(value)) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) && seconds > 0 ?
      isoDate(seconds * 1000) : "";
  }
  return typeof value === "string" ? isoDate(value) : "";
}

function upcomingReel(item) {
  if (item?.published !== false || typeof item.post_id !== "string") return;
  // The fixed Page edge owns bare post IDs. A qualified ID must also match
  // that Page. The Video ID and the permalink ID are separate from post_id.
  const mediaId = item.post_id.includes("_") ? item.post_id :
    accounts.facebook + "_" + item.post_id;
  if (!routeKey("facebook", mediaId)) return;

  const permalink = item.permalink_url;
  const relative = typeof permalink === "string" &&
    /^\/reels?\//.test(permalink);
  const link = reelLink(relative ? "https://www.facebook.com" + permalink :
    permalink);
  const uploadedAt = typeof item.created_time === "string" ?
    isoDate(item.created_time) : "";
  if (link?.platform !== "facebook" || !uploadedAt) return;
  return {
    platform: "facebook", mediaId, url: link.url, uploadedAt, publishedAt: "",
    caption: typeof item.description === "string" ? item.description : "",
    thumbnail: thumbnail(item.picture),
    scheduledAt: scheduledTime(item.scheduled_publish_time),
  };
}

export async function loadUpcomingReels({
  pageToken, fetchImpl = fetch, requestedIds,
}) {
  if (typeof pageToken !== "string" || !pageToken.trim()) {
    return {clips: [], unavailable: ["facebook"]};
  }
  const pageSize = 100;
  const pageCount = 2;
  const endpoint = new URL("https://graph.facebook.com/v27.0/" +
    accounts.facebook + "/videos");
  endpoint.searchParams.set("fields", "id,description,post_id,permalink_url," +
    "published,picture,scheduled_publish_time,created_time");
  endpoint.searchParams.set("limit", String(pageSize));
  const signal = AbortSignal.timeout(8000);
  const clips = new Map();
  const unavailable = [];
  try {
    for (let page = 0; page < pageCount; page++) {
      const response = await fetchImpl(endpoint.href, {
        method: "GET", redirect: "error", signal,
        headers: {Authorization: "Bearer " + pageToken},
      });
      if (!response.ok) throw new Error("Facebook Reels unavailable.");
      const result = await response.json();
      if (result?.error || !Array.isArray(result?.data)) {
        throw new Error("Facebook Reel metadata is invalid.");
      }
      for (const item of result.data.slice(0, pageSize)) {
        const clip = upcomingReel(item);
        if (clip && !clips.has(clip.mediaId)) clips.set(clip.mediaId, clip);
      }
      if (page + 1 === pageCount || !result.paging?.next) break;
      if (Array.isArray(requestedIds) && requestedIds.length &&
          requestedIds.every((id) => clips.has(id))) break;
      // The next URL can include credentials. Only carry the opaque cursor
      // to the same Page edge.
      const after = result.paging?.cursors?.after;
      if (typeof after !== "string" || !after || after.length > 2048) {
        throw new Error("Facebook Reel pagination is unavailable.");
      }
      endpoint.searchParams.set("after", after);
    }
  } catch {
    unavailable.push("facebook");
  }
  return {clips: [...clips.values()].sort((a, b) =>
    b.uploadedAt.localeCompare(a.uploadedAt)), unavailable};
}

async function loadCatalog(pageToken, fetchImpl, url, posts) {
  const target = reelLink(url);
  if (url !== undefined && !target) return {clips: [], unavailable: []};
  const platforms = target ? [target.platform] : Object.keys(edges);
  const results = await Promise.all(platforms.map((platform) =>
    readAccount(platform, target, pageToken, fetchImpl, posts)));
  const clips = results.flatMap((result) => result || []);
  clips.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  return {clips, unavailable: platforms.filter((_, i) => !results[i])};
}
