import {publicationMatches, publishReservation} from "./sermon-upcoming.js";
import {InputError} from "./keyword-workflows.js";
import {effectiveVideoId, readRoutes, routeCollection, routeKey}
  from "./sermon-routes.js";

const collection = "centralSermonPlans";
const minute = 60000;
const tolerance = 10 * minute;
const retryWindow = 60 * minute;
const retention = 30 * 24 * 60 * minute;
const maxPlans = 100;
const normalize = (text) => text.trim().replace(/\s+/gu, " ");
const key = (clip) => routeKey(clip.platform, clip.mediaId);

function summary(doc) {
  const {platform, caption, scheduledAt, videoId, title} = doc.data();
  return {id: doc.id, platform, caption, scheduledAt, videoId, title};
}

export async function listPlans(db) {
  const result = await db.collection(collection).orderBy("scheduledAt")
      .limit(maxPlans).get();
  return result.docs.map(summary);
}

export async function editPlan({db, body, userRef, permissions, uid,
  verify, now}) {
  const plans = db.collection(collection);
  const cancel = body.action === "cancelPlan";
  let video;
  let caption;
  let time;
  if (cancel) {
    if (typeof body.id !== "string" || !/^[a-zA-Z0-9]{20}$/.test(body.id)) {
      throw new InputError(400, "Select a scheduled link.");
    }
  } else {
    const {platforms, scheduledAt} = body;
    caption = typeof body.caption === "string" ? body.caption.trim() : "";
    time = typeof scheduledAt === "string" ? Date.parse(scheduledAt) : NaN;
    if (!Array.isArray(platforms) || !platforms.length ||
        platforms.length > 2 || new Set(platforms).size !== platforms.length ||
        platforms.some((p) => !["facebook", "instagram"].includes(p)) ||
        normalize(caption).length < 10 || caption.length > 2200 ||
        !Number.isFinite(time) || time <= now() ||
        scheduledAt !== new Date(time).toISOString()) {
      throw new InputError(400,
          "Choose platforms, a future time and the exact Reel caption.");
    }
    video = await verify(body.videoId);
  }
  return db.runTransaction(async (tx) => {
    if (!permissions((await tx.get(userRef)).data())) {
      throw new InputError(403, "View only.");
    }
    if (cancel) {
      const ref = plans.doc(body.id);
      if (!(await tx.get(ref)).exists) {
        throw new InputError(409, "This link changed. Refresh and try again.");
      }
      tx.delete(ref);
      return {ok: true};
    }
    // Reject overlapping assignments, including simultaneous saves by editors.
    const existing = await tx.get(plans.limit(maxPlans));
    if (existing.size + body.platforms.length > maxPlans) {
      throw new InputError(409, "Review older scheduled links first.");
    }
    if (existing.docs.map(summary).some((p) =>
      body.platforms.includes(p.platform) &&
      normalize(p.caption) === normalize(caption) &&
      Math.abs(Date.parse(p.scheduledAt) - time) <= 2 * tolerance)) {
      throw new InputError(409,
          "A link already uses this caption near that time.");
    }
    return {plans: body.platforms.map((platform) => {
      const ref = plans.doc();
      const plan = {platform, caption, scheduledAt: body.scheduledAt,
        videoId: video.videoId, title: video.title};
      tx.create(ref, {...plan, createdBy: uid, createdAt: new Date(now()),
        videoScheduledAt: video.scheduledAt || ""});
      return {id: ref.id, ...plan};
    })};
  });
}

// Pending routes reserve the exact webhook ID. They must neither send a
// private URL nor fall through to the generic latest sermon.
export function pendingFields(video, now) {
  if (!video?.scheduledAt) return {};
  return {active: false, pending: true, scheduledAt: video.scheduledAt,
    nextCheckAt: Math.min(Date.parse(video.scheduledAt), now + 15 * minute)};
}

function matches(plan, clip) {
  return plan.platform === clip.platform &&
    normalize(plan.caption) === normalize(clip.caption) &&
    Math.abs(Date.parse(plan.scheduledAt) -
      Date.parse(clip.publishedAt)) <= tolerance;
}

async function bind(db, doc, clip, video, now, env) {
  const plan = doc.data();
  const ref = db.collection(routeCollection).doc(key(clip));
  await db.runTransaction(async (tx) => {
    const [fresh, route] = await tx.getAll(doc.ref, ref);
    // Plans are immutable. A cancellation or a manual decision wins.
    if (!fresh.exists || route.exists ||
        effectiveVideoId(clip.platform, clip.mediaId, undefined, env)) return;
    const {platform, mediaId, caption, url, publishedAt} = clip;
    const waiting = video ? {} : pendingFields({
      scheduledAt: plan.videoScheduledAt || new Date(now).toISOString(),
    }, now);
    tx.create(ref, {platform, mediaId, caption: caption.slice(0, 500),
      url, publishedAt, revision: 1, videoId: plan.videoId,
      title: video?.title || plan.title, active: Boolean(video), ...waiting,
      updatedBy: plan.createdBy, updatedAt: new Date(now)});
    tx.delete(doc.ref);
  });
}

async function activate(db, doc, video, now) {
  const expected = doc.data();
  await db.runTransaction(async (tx) => {
    const data = (await tx.get(doc.ref)).data();
    if (!data?.pending || data.active !== false || key(data) !== doc.id ||
        data.revision !== expected.revision ||
        data.videoId !== expected.videoId) return;
    if (!video) {
      // Slow down for distant, rescheduled or cancelled uploads.
      const delay = Math.abs(Date.parse(data.scheduledAt) - now) < 60 * minute ?
        2 * minute : 30 * minute;
      tx.update(doc.ref, {nextCheckAt: now + delay});
      return;
    }
    delete data.pending;
    delete data.scheduledAt;
    delete data.nextCheckAt;
    tx.set(doc.ref, {...data, title: video.title, active: true,
      updatedAt: new Date(now), revision: data.revision + 1});
  });
}

export function createPlanSync({db, reels, uploads, env = process.env,
  now = Date.now}) {
  // The scheduler handles quiet periods. A first comment can arrive before
  // the next tick, so the receiver can also resolve just the affected routes.
  return async function sync(candidates, routes) {
    const time = now();
    if (!candidates) {
      const stale = await db.collection(collection)
          .where("scheduledAt", "<", new Date(time - retention).toISOString())
          .limit(maxPlans).get();
      if (stale.size) {
        const batch = db.batch();
        for (const doc of stale.docs) batch.delete(doc.ref);
        await batch.commit();
      }
    }
    // A batch can contain several comments on one clip.
    const distinct = candidates &&
      [...new Map(candidates.map((c) => [key(c), c])).values()];
    const incoming = distinct?.filter((c) => {
      const data = routes.get(key(c));
      return data?.upcoming || data?.pending || (!data &&
        !effectiveVideoId(c.platform, c.mediaId, data, env));
    });
    if (incoming && !incoming.length) return routes;
    const links = db.collection(routeCollection);
    const pending = incoming ?
      incoming.filter((c) => routes.get(key(c))?.pending)
          .map((c) => ({id: key(c), ref: links.doc(key(c)),
            data: () => routes.get(key(c))})) :
      (await links.where("nextCheckAt", "<=", time).limit(100).get()).docs;
    const needsMatch = !incoming || incoming.some((c) => !routes.has(key(c)));
    const plans = needsMatch ? (await db.collection(collection)
        .where("scheduledAt", ">=", new Date(time - retryWindow).toISOString())
        .where("scheduledAt", "<=", new Date(time + tolerance).toISOString())
        .limit(maxPlans).get()).docs.filter((doc) => !incoming ||
          incoming.some((c) => c.platform === doc.data().platform)) : [];
    const needsAuto = !incoming || incoming.some((c) =>
      routes.get(key(c))?.upcoming ||
      (c.platform === "instagram" && !routes.has(key(c))));
    const auto = needsAuto ? (await links.where("autoInstagram", "==", true)
        .get()).docs : [];
    const pairs = [];
    let publications = [];
    const uncertain = new Set();
    if (plans.length || auto.length) {
      const {clips, unavailable} = await reels();
      for (const doc of plans) {
        const plan = doc.data();
        if (unavailable.includes(plan.platform)) continue;
        const found = clips.filter((c) => matches(plan, c) &&
          key(c) && Date.parse(c.publishedAt) <= time);
        if (found.length === 1 && plans.filter((other) =>
          matches(other.data(), found[0])).length === 1 &&
          (!incoming || incoming.some((c) => key(c) === key(found[0])))) {
          pairs.push([doc, found[0]]);
        }
        // Withhold the generic fallback for ambiguous or edited Reels.
        // An explicit route, including an intentional unlink, wins below.
        for (const clip of clips) {
          if (clip.platform === plan.platform &&
              (normalize(plan.caption) === normalize(clip.caption) ||
               Math.abs(Date.parse(plan.scheduledAt) -
                 Date.parse(clip.publishedAt)) <= tolerance)) {
            uncertain.add(key(clip));
          }
        }
      }
      if (auto.length) {
        if (incoming?.some((c) => c.platform === "instagram" &&
            !routes.has(key(c)) && unavailable.includes("instagram"))) {
          throw new Error("Instagram is unavailable for matching.");
        }
        publications = publicationMatches({docs: auto, clips, unavailable,
          time, incoming, uncertain,
          manual: new Set(pairs.map(([, clip]) => key(clip)))});
      }
      if (incoming?.some((c) => !routes.has(key(c)) &&
          plans.some((d) => d.data().platform === c.platform &&
            time - Date.parse(d.data().scheduledAt) <= 2 * tolerance) &&
          (unavailable.includes(c.platform) ||
            !clips.some((clip) => key(clip) === key(c))))) {
        throw new Error("Waiting for Meta to confirm the new Reel.");
      }
    }
    const checks = publications.filter(({doc, ig}) => doc.data().upcoming ||
      ig).map(({doc}) => doc);
    const toCheck = [...pending, ...checks, ...pairs.map(([doc]) => doc)];
    const ids = [...new Set(toCheck.map((d) => d.data().videoId))];
    if (ids.length || publications.length) {
      const videos = ids.length ? await uploads.published(ids) : [];
      const byId = new Map(videos.map((v) => [v.videoId, v]));
      const video = (doc) => byId.get(doc.data().videoId);
      for (const [doc, clip] of pairs) {
        await bind(db, doc, clip, video(doc), time, env);
      }
      for (const action of publications) {
        await publishReservation({db, action, video: video(action.doc),
          time, env, pendingFields});
      }
      for (const doc of pending) {
        await activate(db, doc, video(doc), time);
      }
    }
    if (!incoming) return;
    // A concurrent tick may have consumed the plan since the initial read.
    const fresh = await readRoutes(db, incoming);
    for (const clip of incoming) {
      const id = key(clip);
      if (fresh.has(id)) routes.set(id, fresh.get(id));
      else if (uncertain.has(id)) routes.set(id, {active: false});
    }
    return routes;
  };
}
