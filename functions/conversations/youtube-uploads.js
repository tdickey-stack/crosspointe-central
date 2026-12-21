import {CREATIVE_YOUTUBE_CHANNEL_ID as channelId} from
  "../reporting/creative-youtube.js";

// Bound only to the authenticated editor. Keep the existing read-only
// reporting grant and never return OAuth or private video data to browsers.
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

  return async (videos) => {
    const ids = [...new Set(videos.map((v) => v.videoId)
        .filter((id) => typeof id === "string" && /^[\w-]{11}$/.test(id)))];
    if (!ids.length) return [];
    if (!pending || now() >= expires) {
      expires = Infinity;
      pending = refresh().catch((error) => {
        pending = null;
        throw error;
      });
    }
    const token = await pending;
    const allowed = new Set();
    try {
      for (let i = 0; i < ids.length; i += 50) {
        const batch = ids.slice(i, i + 50);
        const url = new URL("https://youtube.googleapis.com/youtube/v3/videos");
        url.search = new URLSearchParams({id: batch.join(","),
          part: "snippet,status,liveStreamingDetails",
          fields: "items(id,snippet(channelId,liveBroadcastContent)," +
            "status(privacyStatus,uploadStatus),liveStreamingDetails)"});
        const {items} = await json(url.href, {
          method: "GET", headers: {Authorization: "Bearer " + token},
        });
        if (!Array.isArray(items)) throw new Error("Missing YouTube metadata.");
        for (const item of items) {
          // A completed broadcast reports 'none' too. Its broadcast
          // metadata distinguishes the replay from an ordinary upload.
          if (batch.includes(item.id) &&
              item.snippet?.channelId === channelId &&
              item.snippet.liveBroadcastContent === "none" &&
              !Object.hasOwn(item, "liveStreamingDetails") &&
              item.status?.privacyStatus === "public" &&
              item.status.uploadStatus === "processed") allowed.add(item.id);
        }
      }
    } catch (error) {
      pending = null;
      throw error;
    }
    return videos.filter((video) => allowed.has(video.videoId) &&
      !/#(?:cponline|shorts?)\b/i.test(video.title));
  };
}
