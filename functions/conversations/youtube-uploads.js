import {CREATIVE_YOUTUBE_CHANNEL_ID as channelId} from
  "../reporting/creative-youtube.js";

const apiUrl = "https://youtube.googleapis.com/youtube/v3/";
const pageSize = 50;
const uploadsPages = 3;
const shortTag = /#shorts?\b/i;
const serviceTag = /#cponline\b/i;
const snippet = "snippet(channelId,liveBroadcastContent,title,publishedAt)";
const status = "status(privacyStatus,uploadStatus,publishAt)";
const videoDetails = {
  part: "snippet,status,liveStreamingDetails",
  fields: `items(id,${snippet},${status},liveStreamingDetails)`,
};
const fileDetails = {
  part: "fileDetails",
  fields: "items(id,fileDetails(durationMs," +
    "videoStreams(widthPixels,heightPixels,rotation)))",
};

function videoIdIsValid(id) {
  return typeof id === "string" && /^[\w-]{11}$/.test(id);
}

function channelUpload(item) {
  // A completed broadcast reports 'none' too. Its broadcast metadata
  // distinguishes the replay from an ordinary upload.
  return item?.snippet?.channelId === channelId &&
    item.snippet.liveBroadcastContent === "none" &&
    !Object.hasOwn(item, "liveStreamingDetails");
}

function publicUpload(item) {
  return item.status?.privacyStatus === "public" &&
    item.status.uploadStatus === "processed";
}

function timestamp(value) {
  return typeof value === "string" ? Date.parse(value) : NaN;
}

function scheduledStamp(item, now) {
  const at = timestamp(item.status?.publishAt);
  if (item.status?.privacyStatus === "private" &&
      ["processed", "uploaded"].includes(item.status.uploadStatus) &&
      Number.isFinite(at) && at > now) {
    return {scheduledAt: new Date(at).toISOString()};
  }
  return null;
}

function publishedStamp(item) {
  const at = timestamp(item.snippet.publishedAt);
  return publicUpload(item) && Number.isFinite(at) ?
    {publishedAt: new Date(at).toISOString()} : null;
}

function likelyShort(item) {
  // YouTube does not expose a Shorts flag in videos.list. Source
  // dimensions and duration approximate the current Shorts criteria.
  const duration = Number(item.fileDetails?.durationMs);
  const stream = item.fileDetails?.videoStreams?.[0];
  const {widthPixels: width, heightPixels: height, rotation} = stream || {};
  const rotated = rotation === "clockwise" || rotation === "counterClockwise";
  return duration > 0 && duration <= 180000 &&
    width > 0 && height > 0 && rotation !== "other" &&
    (rotated ? height <= width : width <= height);
}

// Use the reporting grant on the server. Return only the video fields needed
// by the editor and publication checks.
export function uploadFilter({credentials, fetchImpl = fetch, now = Date.now}) {
  let pending;
  let expires = 0;
  async function json(url, options) {
    const response = await fetchImpl(url, {...options, redirect: "error",
      signal: AbortSignal.timeout(6000)});
    if (!response.ok) throw new Error("YouTube check unavailable.");
    return response.json();
  }

  async function refresh() {
    const {clientId, clientSecret, refreshToken} = credentials();
    if (![clientId, clientSecret, refreshToken].every((v) => v?.trim())) {
      throw new Error("Missing YouTube configuration.");
    }
    const result = await json("https://oauth2.googleapis.com/token", {
      method: "POST", body: new URLSearchParams({
        client_id: clientId.trim(), client_secret: clientSecret.trim(),
        refresh_token: refreshToken.trim(), grant_type: "refresh_token",
      }),
    });
    if (!result?.access_token) throw new Error("YouTube authorization failed.");
    expires = now() + Math.max(0, (result.expires_in || 0) - 90) * 1000;
    return result.access_token;
  }

  function accessToken() {
    if (!pending || now() >= expires) {
      expires = Infinity;
      pending = refresh().catch((error) => {
        pending = null;
        throw error;
      });
    }
    return pending;
  }

  async function list(resource, params) {
    const grant = accessToken();
    const token = await grant;
    const url = new URL(resource, apiUrl);
    url.search = new URLSearchParams(params);
    try {
      const result = await json(url.href, {
        method: "GET", headers: {Authorization: "Bearer " + token},
      });
      if (!Array.isArray(result?.items)) {
        throw new Error("Missing YouTube metadata.");
      }
      return result;
    } catch (error) {
      if (pending === grant) pending = null;
      throw error;
    }
  }

  async function byId(ids, details) {
    const uniqueIds = [...new Set(ids.filter(videoIdIsValid))];
    const videos = [];
    for (let start = 0; start < uniqueIds.length; start += pageSize) {
      const batch = uniqueIds.slice(start, start + pageSize);
      const {items} = await list("videos", {id: batch.join(","), ...details});
      videos.push(...items.filter((item) => batch.includes(item?.id)));
    }
    return videos;
  }

  async function choices(ids, stamp) {
    const result = [];
    for (const item of await byId(ids, videoDetails)) {
      const title = item.snippet?.title;
      if (!channelUpload(item) || typeof title !== "string" ||
          !title.trim() || serviceTag.test(title)) continue;
      const time = stamp(item);
      if (time) {
        result.push({videoId: item.id, title: title.trim(), ...time,
          short: shortTag.test(title)});
      }
    }
    return result;
  }

  async function inferShorts(videos) {
    // Request owner-only file data for verified CrossPointe uploads.
    const ids = videos.filter((video) => !video.short)
        .map((video) => video.videoId);
    const files = await byId(ids, fileDetails).catch(() => []);
    const shorts = new Set(files.filter(likelyShort).map((video) => video.id));
    return videos.map((video) => ({...video,
      short: video.short || shorts.has(video.videoId)}));
  }

  async function scheduled() {
    const {items: channels} = await list("channels", {
      mine: "true", part: "contentDetails",
      fields: "items(id,contentDetails(relatedPlaylists(uploads)))",
    });
    const owned = channels.find((item) => item?.id === channelId);
    const playlistId = owned?.contentDetails?.relatedPlaylists?.uploads;
    if (!playlistId) {
      throw new Error("CrossPointe YouTube uploads unavailable.");
    }

    const ids = [];
    let pageToken;
    // Bound scans to the most recent 150 uploads.
    for (let page = 0; page < uploadsPages; page++) {
      const {items, nextPageToken} = await list("playlistItems", {
        part: "contentDetails", playlistId, maxResults: pageSize,
        fields: "nextPageToken,items(contentDetails(videoId))",
        ...(pageToken ? {pageToken} : {}),
      });
      ids.push(...items.map((item) => item?.contentDetails?.videoId));
      if (!nextPageToken) break;
      pageToken = nextPageToken;
    }
    const videos = await choices(ids, (item) => scheduledStamp(item, now()));
    return (await inferShorts(videos)).sort((a, b) =>
      a.scheduledAt.localeCompare(b.scheduledAt));
  }

  async function lookup(videoId) {
    const videos = await choices([videoId], (item) =>
      scheduledStamp(item, now()) || publishedStamp(item));
    const [video] = await inferShorts(videos);
    return video || null;
  }

  async function published(ids) {
    return choices(ids, publishedStamp);
  }

  async function filter(videos) {
    const ids = videos.map((video) => video.videoId);
    const items = await byId(ids, videoDetails);
    const allowed = new Set(items.filter((item) =>
      channelUpload(item) && publicUpload(item)).map((item) => item.id));
    return videos.filter((video) => allowed.has(video.videoId) &&
      !serviceTag.test(video.title) && !shortTag.test(video.title));
  }

  return Object.assign(filter, {scheduled, lookup, published});
}
