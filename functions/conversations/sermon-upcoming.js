import {InputError} from "./keyword-workflows.js";
import {effectiveVideoId, routeCollection, routeKey} from "./sermon-routes.js";

const key = (clip) => routeKey(clip.platform, clip.mediaId);
const tolerance = 10 * 60000;
const normalize = (text) => text.trim().toLowerCase().replace(/\s+/gu, " ");

// Scheduled entries reserve the actual Page post ID but are never live routes.
// They do not have updatedAt until publication, keeping them out of history.
function row(clip, stored, missing = false) {
  const {platform, mediaId, caption, url, uploadedAt, scheduledAt} = clip;
  return {platform, mediaId, caption, url, uploadedAt, scheduledAt,
    publishedAt: "", thumbnail: clip.thumbnail || "", missing,
    revision: stored?.revision || 0, videoId: stored?.videoId || "",
    title: stored?.title || "", pending: Boolean(stored?.videoScheduledAt),
    videoScheduledAt: stored?.videoScheduledAt || ""};
}

export async function upcomingRows(db, load, env) {
  const links = db.collection(routeCollection);
  const [{clips, unavailable}, reservations] = await Promise.all([
    load(), links.where("upcoming", "==", true).get(),
  ]);
  const saved = new Map(reservations.docs.map((d) => [d.id, d.data()]));
  const fresh = new Map(clips.map((c) => [key(c), c]));
  // A delayed /videos response must not offer an already-published route.
  const refs = [...fresh.keys()].filter((id) => !saved.has(id))
      .map((id) => links.doc(id));
  if (refs.length) {
    for (const doc of await db.getAll(...refs)) {
      if (doc.exists && !doc.data().upcoming) fresh.delete(doc.id);
      else if (doc.exists) saved.set(doc.id, doc.data());
    }
  }
  const rows = [];
  for (const [id, clip] of fresh) {
    if (!effectiveVideoId("facebook", clip.mediaId, undefined, env)) {
      rows.push(row(clip, saved.get(id)));
    }
    saved.delete(id);
  }
  // Keep missing reservations available to unlink during a Meta outage.
  for (const clip of saved.values()) rows.push(row(clip, clip, true));
  return {upcomingClips: rows, upcomingUnavailable: !!unavailable.length};
}

export async function reserve({db, items, video, catalog, userRef,
  permissions, env, uid, now}) {
  const fresh = new Map(catalog.clips.map((c) => [key(c), c]));
  const links = db.collection(routeCollection);
  const refs = items.map((i) => links.doc(key(i)));
  return db.runTransaction(async (tx) => {
    const [user, ...docs] = await tx.getAll(userRef, ...refs);
    if (!permissions(user.data())) throw new InputError(403, "View only.");
    const updates = docs.map((doc, i) => {
      const before = doc.data();
      const item = items[i];
      const clip = fresh.get(doc.id);
      if (item.platform !== "facebook" || (before && !before.upcoming) ||
          effectiveVideoId("facebook", item.mediaId, undefined, env) ||
          (before?.revision || 0) !== item.revision ||
          (before?.videoId || "") !== item.videoId ||
          (before && key(before) !== doc.id)) {
        throw new InputError(409, "Links have changed. Refresh and try again.");
      }
      if (!video) {
        if (!before) throw new InputError(409, "Refresh the Reel list.");
        tx.delete(doc.ref);
        return row(before, null);
      }
      if (!clip || (before && before.url !== clip.url)) {
        throw new InputError(409, "Refresh to check this Reel on Facebook.");
      }
      const {platform, mediaId, url, caption, scheduledAt, uploadedAt} = clip;
      const data = {platform, mediaId, url, caption, scheduledAt, uploadedAt,
        upcoming: true, autoInstagram: true, active: false,
        videoId: video.videoId, title: video.title,
        videoScheduledAt: video.scheduledAt || "", updatedBy: uid,
        reservedAt: now(), revision: item.revision + 1};
      tx.set(doc.ref, data);
      return row(clip, data);
    });
    return {updates};
  });
}

function closeInTime(a, b) {
  return Math.abs(Date.parse(a.publishedAt) -
    Date.parse(b.publishedAt)) <= tolerance;
}

function paired(a, b) {
  const text = normalize(a.caption);
  return text.length >= 10 && text === normalize(b.caption) &&
    closeInTime(a, b);
}

// Work only from the verified, published church catalog. Compare the full
// caption in both directions, including Reels with existing manual links.
export function publicationMatches({docs, clips, unavailable, time, incoming,
  uncertain, manual}) {
  const actions = [];
  const live = clips.filter((c) => key(c) && Date.parse(c.publishedAt) <= time);
  const facebook = live.filter((c) => c.platform === "facebook");
  const instagram = live.filter((c) => c.platform === "instagram");
  const wanted = incoming && new Set(incoming.map(key));
  for (const doc of docs) {
    const data = doc.data();
    if (data.platform !== "facebook" || key(data) !== doc.id) continue;
    const fb = facebook.find((c) => key(c) === doc.id && c.url === data.url);
    const expired = !data.upcoming &&
      time - Date.parse(data.publishedAt) > 60 * 60000;
    if (!fb || unavailable.includes("facebook")) {
      if (wanted?.has(doc.id) && data.upcoming) {
        throw new Error("Waiting for the Facebook Reel to appear.");
      }
      if (expired && !incoming) actions.push({doc, review: true});
      // Instagram sometimes appears first. Avoid sending the latest sermon
      // on a plausible pair until the specific Facebook Reel is visible.
      for (const ig of instagram) {
        const expected = data.upcoming ? data.scheduledAt : data.publishedAt;
        if (Date.parse(ig.publishedAt) >= data.reservedAt - tolerance &&
            (closeInTime(ig, {publishedAt: expected}) ||
             (normalize(data.caption).length >= 10 &&
              normalize(data.caption) === normalize(ig.caption)))) {
          uncertain.add(key(ig));
        }
      }
      continue;
    }
    const found = instagram.filter((ig) => paired(fb, ig));
    // A mismatched caption near publication can be an edited cross-post.
    // Don't fall back to another sermon while the pair is unresolved.
    for (const c of instagram) {
      if (closeInTime(fb, c) || (normalize(fb.caption).length >= 10 &&
          normalize(fb.caption) === normalize(c.caption) &&
          Math.abs(Date.parse(fb.publishedAt) -
            Date.parse(c.publishedAt)) <= 60 * 60000)) uncertain.add(key(c));
    }
    if (wanted && !wanted.has(doc.id) &&
        !found.some((c) => wanted.has(key(c)))) continue;
    const ig = !unavailable.includes("instagram") && found.length === 1 &&
      facebook.filter((other) => paired(other, found[0])).length === 1 &&
      !manual.has(key(found[0])) ? found[0] : null;
    if (data.upcoming || ig || expired) {
      actions.push({doc, fb, ig, review: !ig && expired});
    }
  }
  return actions;
}

export async function publishReservation({db, action, video, time, env,
  pendingFields}) {
  const {doc, fb, ig, review} = action;
  const ref = ig && db.collection(routeCollection).doc(key(ig));
  await db.runTransaction(async (tx) => {
    const current = await tx.get(doc.ref);
    // A replacement, cancellation or manual edit wins a concurrent race.
    if (!current.exists || !current.updateTime.isEqual(doc.updateTime)) return;
    const data = current.data();
    const target = ref && await tx.get(ref);
    const blocked = ig && (target.exists ||
      effectiveVideoId("instagram", ig.mediaId, undefined, env));
    const match = ig && !blocked;
    const waiting = video ? {} : pendingFields({
      scheduledAt: data.videoScheduledAt ||
        (data.pending && data.scheduledAt) || new Date(time).toISOString(),
    }, time);
    const published = (clip, revision) => ({
      platform: clip.platform, mediaId: clip.mediaId, url: clip.url,
      publishedAt: clip.publishedAt, caption: clip.caption.slice(0, 500),
      active: !!video, videoId: data.videoId, title: video?.title || data.title,
      revision, updatedAt: new Date(time), updatedBy: data.updatedBy,
      ...waiting,
    });
    if (match) tx.create(ref, published(ig, 1));
    const status = {autoInstagram: !ig && !review,
      instagramMatch: match ? "" : review || blocked ? "review" : "waiting"};
    if (data.upcoming) {
      tx.set(doc.ref, {...published(fb, data.revision + 1), ...status,
        reservedAt: data.reservedAt});
    } else {
      tx.update(doc.ref, status);
    }
  });
}
