export function youtubeId(input) {
  return youtubeLinkId(input, false);
}

export function sermonLinkVideoId(input) {
  return youtubeLinkId(input, true);
}

function youtubeLinkId(input, allowShorts) {
  try {
    const url = new URL(input.trim());
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return "";
    const host = url.hostname.replace(/^(www|m|music)\./, "");
    const path = url.pathname.replace(/\/$/, "");
    let id;
    if (host === "youtu.be") id = path.slice(1);
    if (host === "youtube.com") {
      id = path === "/watch" ? url.searchParams.get("v") : path.match(/^\/embed\/([^/]+)$/)?.[1];
      if (allowShorts && !id) id = path.match(/^\/shorts\/([^/]+)$/)?.[1];
    }
    return /^[\w-]{11}$/.test(id || "") ? id : "";
  } catch {
    return "";
  }
}

export const key = clip => clip.platform + "_" + clip.mediaId;
export const watch = id => "https://www.youtube.com/watch?v=" + id;
export const caption = clip => clip.caption.split(/\s+(?:[—–-]\s*)?#/)[0].trim() || "Untitled Reel";

export function groupClips(clips) {
  // Never auto-pair ambiguous matches, even if one candidate was already used.
  const names = clips.map(c => c.caption.trim().toLowerCase().replace(/\s+/g, " "));
  const matches = clips.map((a, i) => clips.flatMap((b, j) =>
    a.platform !== b.platform && names[i] === names[j] && names[i].length >= 10 &&
    Math.abs(Date.parse(a.publishedAt) - Date.parse(b.publishedAt)) <= 600000 ? [j] : []));
  const seen = new Set();
  return clips.flatMap((a, i) => {
    if (seen.has(i)) return [];
    const [j] = matches[i];
    if (matches[i].length === 1 && matches[j].length === 1 && a.videoId === clips[j].videoId &&
      Boolean(a.pending) === Boolean(clips[j].pending) && (!a.pending || a.scheduledAt === clips[j].scheduledAt)) {
      seen.add(j);
      return [[a, clips[j]].sort((x, y) => x.platform.localeCompare(y.platform))];
    }
    return [[a]];
  });
}

export function sermonChoices(videos) {
  // The server checks historical choices along with the current feeds.
  const choices = new Map();
  for (const v of videos) {
    if (!/#cponline\b/i.test(v.title) && (v.short || !/#shorts?\b/i.test(v.title)) && !choices.has(v.videoId)) {
      choices.set(v.videoId, v);
    }
  }
  return [...choices.values()];
}
