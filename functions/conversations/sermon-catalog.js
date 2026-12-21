import {accounts} from "./sermon-reply.js";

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
