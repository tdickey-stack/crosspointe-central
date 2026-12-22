const chicago = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function serviceWindow(now, grace) {
  if (!Number.isFinite(now.getTime())) return false;
  const parts = Object.fromEntries(chicago.formatToParts(now)
      .map(({type, value}) => [type, value]));
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  return parts.weekday === "Sun" && [540, 630].some((start) =>
    minute >= start - 15 && minute <= start + 15 + grace);
}

export function inSundayWindow(now) {
  // Continue checking for 15 minutes after the last eligible start.
  return serviceWindow(now, 15);
}

function matches(item, now, channelId, titles) {
  const {snippet, status} = item ?? {};
  if (status?.privacyStatus !== "public" || status.lifeCycleStatus !== "live" ||
      snippet?.channelId !== channelId || typeof snippet.title !== "string" ||
      !titles.includes(snippet.title.trim()) || snippet.actualEndTime ||
      typeof snippet.actualStartTime !== "string") return false;

  // Sundays within fifteen minutes necessarily share a local date.
  const started = new Date(snippet.actualStartTime);
  const age = now - started;
  return age >= 0 && age <= 15 * 60_000 && serviceWindow(started, 0);
}

async function youtube(fetchImpl, accessToken, path, image) {
  const operation = image ? "thumbnail upload" : "broadcast lookup";
  let response;
  try {
    response = await fetchImpl("https://youtube.googleapis.com" + path, {
      method: image ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(image && {"Content-Type": "image/jpeg"}),
      },
      body: image,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) {
      if (!image) return await response.json();
      // A successful HTTP response confirms the upload. No metadata is needed.
      await response.body?.cancel().catch(() => {});
      return;
    }
  } catch {
    // Avoid surfacing request headers, response bodies or raw transport errors.
    throw new Error(`YouTube ${operation} failed`);
  }
  throw new Error(`YouTube ${operation} failed (HTTP ${response.status})`);
}

export async function activeBroadcasts(accessToken, fetchImpl = fetch) {
  const list = await youtube(fetchImpl, accessToken,
      "/youtube/v3/liveBroadcasts?part=id,snippet,status" +
      "&broadcastStatus=active&broadcastType=all&maxResults=50");
  if (!Array.isArray(list?.items)) {
    throw new Error("Invalid YouTube broadcast list");
  }
  return list;
}

export async function uploadThumbnail(accessToken, videoId, image,
    fetchImpl = fetch) {
  const id = encodeURIComponent(videoId);
  await youtube(fetchImpl, accessToken,
      `/upload/youtube/v3/thumbnails/set?videoId=${id}` +
      "&uploadType=media", image);
}

export async function runThumbnailJob({
  now, channelId, titles, accessToken, image, claim, finish, fetchImpl = fetch,
}) {
  if (!inSundayWindow(now)) return "outside-window";
  if (!channelId?.trim() || !Array.isArray(titles) || !titles.length ||
      titles.some((value) => !value?.trim()) || !accessToken?.trim() ||
      !Buffer.isBuffer(image) || !image.length) {
    throw new Error("Incomplete thumbnail configuration");
  }

  const list = await activeBroadcasts(accessToken, fetchImpl);
  // Never select a broadcast from an incomplete result set.
  if (list.nextPageToken) return "ambiguous";
  const candidates = list.items.filter((item) =>
    matches(item, now, channelId, titles.map((value) => value.trim())));
  if (!candidates.length) return "no-match";
  if (candidates.length !== 1) return "ambiguous";

  const videoId = candidates[0].id;
  if (typeof videoId !== "string" || !/^[A-Za-z0-9_-]+$/.test(videoId)) {
    throw new Error("Invalid YouTube broadcast ID");
  }
  if (!await claim(videoId)) return "already-claimed";

  let success = false;
  try {
    await uploadThumbnail(accessToken, videoId, image, fetchImpl);
    success = true;
    return "uploaded";
  } finally {
    await finish(videoId, success);
  }
}
