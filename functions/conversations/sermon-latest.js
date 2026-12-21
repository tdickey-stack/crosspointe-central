import {latestVideo, playlist} from "./sermon-videos.js";

export const sermonLink = "https://central.crosspointe.tv/sermon";
const playlistUrl = "https://www.youtube.com/playlist?list=" + playlist;

export function watchUrl(video) {
  const id = video?.videoId;
  if (typeof id !== "string" || !/^[\w-]{11}$/.test(id)) return "";
  return "https://www.youtube.com/watch?v=" + id;
}

// Per warm instance, coalesce concurrent requests. Never cache a failure
// as a valid destination or trust URL parameters on the public link.
export function latestResolver(load = latestVideo, now = Date.now) {
  let current;
  let expires = 0;
  let running;
  return async () => {
    if (current && now() < expires) return current;
    if (running) return running;
    running = (async () => {
      const signal = AbortSignal.timeout(4000);
      const get = (url, init) => fetch(url, {...init, signal});
      const video = await load(get, now);
      if (!watchUrl(video)) throw new Error("Unverified video.");
      current = video;
      expires = now() + 180000;
      return current;
    })().finally(() => {
      running = null;
    });
    return running;
  };
}

export function createLatestRedirect(latest) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");
    res.set("X-Robots-Tag", "noindex");
    if (!["GET", "HEAD"].includes(req.method)) {
      return res.set("Allow", "GET, HEAD").status(405).end();
    }
    let url;
    try {
      url = watchUrl(await latest());
    } catch {
      // The playlist remains useful during an Atom or oEmbed outage.
    }
    return res.set("Location", url || playlistUrl).status(302).end();
  };
}
