import {DomUtils, parseDocument} from "htmlparser2";
import {CREATIVE_YOUTUBE_CHANNEL_ID as channelId} from
  "../reporting/creative-youtube.js";

const youtube = "https://www.youtube.com";
const feedUrl = youtube + "/feeds/videos.xml?channel_id=" + channelId;
const authors = new Set([
  youtube + "/@CrossPointeChurchOK", youtube + "/channel/" + channelId,
]);
const videoPattern = /^[\w-]{11}$/;

function get(url, fetchImpl) {
  return fetchImpl(url, {
    method: "GET", redirect: "error", signal: AbortSignal.timeout(6000),
  });
}

function field(parent, tag) {
  const node = parent.children.find((child) => child.name === tag);
  return node ? DomUtils.textContent(node).trim() : "";
}

function excluded(title) {
  return /#(?:cponline|shorts?)\b/i.test(title);
}

export const playlist = "PLOKt-ynwCa9pEVdFFzdAXuXGru6urJoPF";
const sermonFeed = youtube + "/feeds/videos.xml?playlist_id=" + playlist;

export function loadVideos(fetchImpl = fetch) {
  return loadFeed(fetchImpl, false);
}

// Include recent full messages even when Shorts and services fill most
// of the channel feed. Only the curated playlist defines the default.
export async function pickerVideos(fetchImpl = fetch) {
  const results = await Promise.allSettled([
    loadVideos(fetchImpl), loadFeed(fetchImpl, true),
  ]);
  if (results.every((r) => r.status === "rejected")) {
    throw new Error("YouTube feeds unavailable.");
  }
  const videos = new Map();
  for (const result of results) {
    for (const video of result.value || []) {
      if (Date.parse(video.publishedAt) <= Date.now()) {
        videos.set(video.videoId, video);
      }
    }
  }
  return [...videos.values()].sort((a, b) =>
    b.publishedAt.localeCompare(a.publishedAt));
}

async function loadFeed(fetchImpl, curated) {
  const response = await get(curated ? sermonFeed : feedUrl, fetchImpl);
  if (!response.ok) throw new Error("YouTube feed unavailable.");
  const doc = parseDocument(await response.text(), {xmlMode: true});
  const feed = doc.children.find((child) => child.name === "feed");
  if (!feed) throw new Error("Invalid YouTube feed.");
  const owner = field(feed, "yt:channelId");
  // Some Atom feeds omit the UC prefix in the feed-level channel ID.
  if (owner && owner !== channelId && owner !== channelId.slice(2)) {
    throw new Error("Unexpected YouTube channel.");
  }
  if (curated && (field(feed, "yt:playlistId") !== playlist ||
      owner !== channelId)) throw new Error("Unexpected sermon playlist.");
  const videos = new Map();
  for (const entry of feed.children) {
    if (entry.name !== "entry") continue;
    const channel = field(entry, "yt:channelId");
    if (channel ? channel !== channelId : !owner) continue;
    if (entry.children.some((child) => child.name === "link" &&
        /\/(shorts|live)\//.test(child.attribs.href))) continue;
    const videoId = field(entry, "yt:videoId");
    if (curated && (channel !== channelId || !entry.children.some((child) =>
      child.name === "link" && child.attribs.rel === "alternate" &&
      child.attribs.href === youtube + "/watch?v=" + videoId))) continue;
    const title = field(entry, "title");
    const date = Date.parse(field(entry, "published"));
    if (!videoPattern.test(videoId) || !title || excluded(title) ||
        !Number.isFinite(date)) {
      continue;
    }
    const publishedAt = new Date(date).toISOString();
    videos.set(videoId, {videoId, title, publishedAt});
  }
  return [...videos.values()].sort((a, b) =>
    b.publishedAt.localeCompare(a.publishedAt));
}

// Recheck ownership independently at save time, including older uploads
// outside the public Atom feed. Never follow a URL supplied by an editor.
export async function verifyVideo(videoId, fetchImpl = fetch) {
  if (typeof videoId !== "string" || !videoPattern.test(videoId)) return null;
  const endpoint = new URL(youtube + "/oembed");
  endpoint.searchParams.set("url", youtube + "/watch?v=" + videoId);
  endpoint.searchParams.set("format", "json");
  const response = await get(endpoint.href, fetchImpl);
  if ([400, 401, 403, 404, 410].includes(response.status)) return null;
  if (!response.ok) throw new Error("YouTube verification unavailable.");
  const video = await response.json();
  if (typeof video?.author_url !== "string" ||
      typeof video.title !== "string" || !video.title.trim()) {
    throw new Error("Invalid YouTube verification response.");
  }
  if (!authors.has(video.author_url) || excluded(video.title)) return null;
  if (video.html) {
    const doc = parseDocument(video.html);
    const [iframe] = DomUtils.getElementsByTagName("iframe", doc.children);
    const src = iframe?.attribs.src;
    if (!src || !URL.canParse(src)) return null;
    const embed = new URL(src);
    if (embed.origin !== youtube ||
        embed.pathname !== "/embed/" + videoId) return null;
  }
  return {videoId, title: video.title.trim()};
}

// Only the church's curated playlist supplies a default. The main channel
// also contains announcements, full services and short clips.
export async function latestVideo(fetchImpl = fetch, now = Date.now) {
  const feed = await loadFeed(fetchImpl, true);
  const video = feed.find((item) => Date.parse(item.publishedAt) <= now());
  if (!video) throw new Error("No published sermon available.");
  const checked = await verifyVideo(video.videoId, fetchImpl);
  if (!checked) {
    throw new Error("Could not verify this sermon.");
  }
  return {...video, title: checked.title};
}
