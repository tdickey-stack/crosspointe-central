export function youtubeId(input) {
  try {
    const url = new URL(input.trim());
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return "";
    const host = url.hostname.replace(/^(www|m|music)\./, "");
    const path = url.pathname.replace(/\/$/, "");
    let id;
    if (host === "youtu.be") id = path.slice(1);
    if (host === "youtube.com") {
      id = path === "/watch" ? url.searchParams.get("v") : path.match(/^\/(?:live|embed)\/([^/]+)$/)?.[1];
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
    if (matches[i].length === 1 && matches[j].length === 1 && a.videoId === clips[j].videoId) {
      seen.add(j);
      return [[a, clips[j]].sort((x, y) => x.platform.localeCompare(y.platform))];
    }
    return [[a]];
  });
}

export function sermonChoices(videos, clips) {
  const choices = new Map(videos.map(v => [v.videoId, v]));
  for (const {videoId, title} of clips) {
    if (videoId && title && !choices.has(videoId)) choices.set(videoId, {videoId, title});
  }
  return [...choices.values()].sort((a,b) => Number(/^#cponline/i.test(a.title)) - Number(/^#cponline/i.test(b.title)));
}
