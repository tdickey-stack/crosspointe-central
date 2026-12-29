import {
  canEditKeywords, getKeywordManagerPageAccess_,
} from "./keyword-access.js";
import {loadPosts, loadReels, loadUpcomingReels} from "./sermon-catalog.js";
import {reserve, upcomingRows} from "./sermon-upcoming.js";
import {readSermonReply, saveSermonReply} from "./sermon-intro.js";
import {routeCollection, routeKey, effectiveVideoId} from "./sermon-routes.js";
import {editPlan, listPlans, pendingFields} from "./sermon-plans.js";
import {pickerVideos, verifyVideo} from "./sermon-videos.js";
import {getPlanStats, recordProgress} from "./devotional-metrics.js";
import {listDevotionals, saveDevotional} from "./devotionals.js";
import {
  InputError, deleteWorkflow, listWorkflows, saveWorkflow, workflowMode,
} from "./keyword-workflows.js";

function permissions(user) {
  if (user?.active !== true ||
      getKeywordManagerPageAccess_(user.pageAccess) === "none") {
    throw new InputError(403, "You need Keyword Manager access.");
  }
  return canEditKeywords(user.pageAccess);
}

function keyOf(clip) {
  return routeKey(clip?.platform, clip?.mediaId);
}

function details({platform, mediaId, caption, url, publishedAt}) {
  return {platform, mediaId, caption: caption.slice(0, 500), url, publishedAt};
}

function current(clip, data, env, canEdit = true) {
  if (canEdit && data?.pending && data.active === false) {
    return {revision: data.revision, videoId: data.videoId, title: data.title,
      pending: true, scheduledAt: data.scheduledAt};
  }
  const videoId = effectiveVideoId(clip.platform, clip.mediaId, data, env);
  return {
    revision: data?.revision || 0, videoId,
    title: videoId && data?.title || "",
  };
}

// A configured pilot remains editable if its post ages out of Meta's feed.
function catalogItems(catalog, env) {
  const items = new Map(catalog.clips.map((c) => [keyOf(c), c]));
  for (const [platform, mediaId] of [
    ["facebook", env.SERMON_FACEBOOK_POST_ID],
    ["instagram", env.SERMON_INSTAGRAM_MEDIA_ID],
  ]) {
    const id = routeKey(platform, mediaId);
    if (!items.has(id) && effectiveVideoId(platform, mediaId, undefined, env)) {
      items.set(id, {platform, mediaId, caption: "Original SERMON test Reel",
        publishedAt: "", url: ""});
    }
  }
  return items;
}

async function historyPage(db, after) {
  const links = db.collection(routeCollection);
  let query = links.orderBy("updatedAt", "desc");
  if (after !== undefined) {
    if (typeof after !== "string" ||
        !/^(facebook_\d+_\d+|instagram_\d+)$/.test(after) ||
        after.length > 80) throw new InputError(400, "Invalid page.");
    const cursor = await links.doc(after).get();
    if (!cursor.exists) throw new InputError(409, "Refresh the list.");
    query = query.startAfter(cursor);
  }
  const {docs} = await query.limit(201).get();
  const history = new Map();
  for (const doc of docs.slice(0, 200)) {
    const data = doc.data();
    if (keyOf(data) === doc.id) history.set(doc.id, data);
  }
  return {history, next: docs.length > 200 ? docs[199].id : ""};
}

async function list({db, env, reels, videos, verify, canEdit, after}) {
  const first = after === undefined;
  const [catalog, feed, {history, next}] = await Promise.all([
    first ? reels() : {clips: [], unavailable: []},
    first ? videos().catch(() => null) : [],
    historyPage(db, after),
  ]);
  const items = first ? catalogItems(catalog, env) : new Map();
  const refs = [];
  for (const id of items.keys()) {
    if (!history.has(id)) refs.push(db.collection(routeCollection).doc(id));
  }
  if (refs.length) {
    for (const doc of await db.getAll(...refs)) history.set(doc.id, doc.data());
  }
  // A Reel can appear in the live feed before the next scheduler tick.
  // Keep it in Scheduled until its reserved link has been reconciled.
  for (const [id, data] of history) {
    if (data?.upcoming) history.delete(id);
  }
  const clips = Array.from(history, ([id, data]) => {
    const fresh = items.get(id);
    const item = fresh?.publishedAt ? fresh : data || fresh;
    const link = current(item, data, env, canEdit);
    const video = feed?.find((v) => v.videoId === link.videoId);
    return {...details(item), thumbnail: fresh?.thumbnail || "", ...link,
      ...(canEdit && data?.instagramMatch ?
        {instagramMatch: data.instagramMatch} : {}),
      title: link.title || video?.title || ""};
  });
  const missing = clips.filter((c) => c.videoId && !c.title &&
    c.videoId === env.SERMON_YOUTUBE_VIDEO_ID);
  if (missing.length) {
    const pilot = await verify(missing[0].videoId).catch(() => null);
    if (pilot) {
      missing.forEach((c) => {
        c.title = pilot.title;
      });
    }
  }
  clips.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const mode = env.SERMON_REPLY_MODE;
  return {clips, videos: feed || [], canEdit, next,
    mode: mode === "test" || mode === "live" ? mode : "off",
    unavailable: [...catalog.unavailable, ...(!feed ? ["youtube"] : [])]};
}

async function checkedVideo(id, verify) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
    throw new InputError(400, "Choose a YouTube video.");
  }
  const video = await verify(id);
  if (!video || video.videoId !== id) {
    throw new InputError(400,
        "Choose a public or scheduled CrossPointe upload without livestreams.");
  }
  return video;
}

async function save({db, body, uid, userRef, env, reels, verify, now,
  upcoming}) {
  const {items, videoId} = body;
  if (!Array.isArray(items) || !items.length || items.length > 50 ||
      items.some((item) => !keyOf(item) ||
        !Number.isSafeInteger(item.revision) || item.revision < 0) ||
      new Set(items.map(keyOf)).size !== items.length) {
    throw new InputError(400, "Choose between 1 and 50 different Reels.");
  }
  const [video, catalog] = await Promise.all([
    videoId === "" ? null : checkedVideo(videoId, verify),
    upcoming ? (videoId ? upcoming(items.map((i) => i.mediaId)) :
      {clips: []}) :
      items.some((i) => i.revision === 0) ? reels() : {clips: []},
  ]);
  if (upcoming) {
    return reserve({db, items, video, catalog, userRef, permissions,
      env, uid, now});
  }
  const clips = catalogItems(catalog, env);
  const refs = items.map((i) => db.collection(routeCollection).doc(keyOf(i)));
  return db.runTransaction(async (tx) => {
    const [user, ...docs] = await tx.getAll(userRef, ...refs);
    if (!permissions(user.data())) throw new InputError(403, "View only.");
    const updates = docs.map((doc, index) => {
      const item = items[index];
      const stored = doc.data();
      const clip = stored || clips.get(doc.id);
      if (!clip || stored?.upcoming || keyOf(clip) !== doc.id) {
        throw new InputError(409, "Couldn’t verify a Reel. Refresh and retry.");
      }
      const before = current(clip, stored, env);
      if (before.revision !== item.revision ||
          before.videoId !== item.videoId) {
        throw new InputError(409, "Links have changed. Refresh and try again.");
      }
      const update = {...details(clip), active: Boolean(video),
        videoId, title: video?.title || "", revision: item.revision + 1,
        ...pendingFields(video, now())};
      tx.set(doc.ref, {...update, updatedAt: new Date(now()), updatedBy: uid});
      return {...details(clip), active: update.active,
        ...current(clip, update, env)};
    });
    return {updates};
  });
}

export function createSermonLinksApi({
  db, verifyToken, pageToken, env = process.env,
  catalog = loadReels, postCatalog = loadPosts, videos = pickerVideos,
  upcomingCatalog = loadUpcomingReels, uploadArtwork,
  verify: check = verifyVideo, latest, listAutomations, uploads, now = Date.now,
}) {
  const verify = async (id) => {
    const video = await check(id);
    if (!video || !uploads) return video;
    return (await uploads([video]))[0] || null;
  };
  // Only explicit Reel links can target a scheduled video or a Short.
  // Custom keyword and SMS destinations still require a public sermon.
  const destination = uploads?.lookup || verify;
  const reels = () => catalog({pageToken: pageToken()});
  const upcomingReels = (requestedIds) =>
    upcomingCatalog({pageToken: pageToken(), requestedIds});
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      if (req.path === "/api/devotional-progress") {
        if (req.method !== "POST") throw new InputError(405, "Use POST.");
        const allowed = ["https://central.crosspointe.tv",
          "https://crosspointe-central.web.app", "https://crosspointe-central.firebaseapp.com"];
        const origin = req.headers.origin;
        if (!allowed.includes(origin) && !(env.FUNCTIONS_EMULATOR === "true" &&
            /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))) {
          throw new InputError(403, "Use Central to update progress.");
        }
        if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"])) {
          throw new InputError(415, "Use JSON.");
        }
        if (req.rawBody?.length > 8192 ||
            Number(req.headers["content-length"]) > 8192) {
          throw new InputError(413, "Progress update too large.");
        }
        return res.json(await recordProgress({db, body: req.body, now}));
      }
      if (req.path === "/api/devotionals") {
        if (req.method !== "GET") throw new InputError(405, "Use GET.");
        return res.json(await listDevotionals(db, false, now));
      }
      if (req.method !== "POST") throw new InputError(405, "Use POST.");
      const token = /^Bearer (\S+)$/.exec(req.headers.authorization)?.[1];
      const auth = token && await verifyToken(token).catch(() => null);
      if (!auth?.uid || auth.approvalsGuest) {
        throw new InputError(401, "Sign in with your Central account.");
      }
      const {uid} = auth;
      const userRef = db.collection("centralAdmin/root/users").doc(uid);
      const canEdit = permissions((await userRef.get()).data());
      const body = req.body;
      if (body?.action === "list") {
        const scheduled = canEdit && body.after === undefined &&
          typeof uploads?.scheduled === "function";
        const [result, sermon, upcoming, plans, meta] = await Promise.all([
          list({db, env, reels, videos, verify, canEdit, after: body.after}),
          latest && body.after === undefined ?
            latest().catch(() => null) : null,
          scheduled ? uploads.scheduled().catch(() => null) : [],
          scheduled ? listPlans(db) : [],
          scheduled ? upcomingRows(db, upcomingReels, env).catch(() =>
            ({upcomingUnavailable: true, upcomingClips: []})) : {},
        ]);
        // History remains intact, but previously linked services must
        // never re-enter the editor as choices through the history list.
        if (uploads) {
          const choices = new Map(result.videos.map((v) => [v.videoId, v]));
          if (sermon) choices.set(sermon.videoId, sermon);
          for (const {videoId, title, pending} of result.clips) {
            if (pending) continue;
            if (videoId && title && !choices.has(videoId)) {
              choices.set(videoId, {videoId, title});
            }
          }
          try {
            result.videos = await uploads([...choices.values()]);
          } catch {
            result.videos = [];
            if (!result.unavailable.includes("youtube")) {
              result.unavailable.push("youtube");
            }
          }
        }
        const show = !uploads || result.videos.some((v) =>
          v.videoId === sermon?.videoId);
        return res.json({...result, ...meta,
          scheduledVideos: upcoming || [], plans,
          scheduledUnavailable: upcoming === null, latest: show ? sermon : null,
          fallback: env.SOCIAL_SERMON_FALLBACK === "true",
          direct: env.SOCIAL_SERMON_DMS === "true"});
      }
      // Fetch Meta captions on demand for rankings and the READ post picker.
      if (body?.action === "postLabels") {
        const {clips} = await postCatalog({pageToken: pageToken()});
        return res.json({clips: clips.map(details)});
      }
      if (body?.action === "listDevotionals") {
        return res.json({...await listDevotionals(db, true, now),
          canEdit, mode: workflowMode(env)});
      }
      if (body?.action === "devotionalStats") {
        return res.json(await getPlanStats({db, id: body.id, now}));
      }
      if (body?.action === "listWorkflows") {
        const [result, sermonReply] = await Promise.all([
          listWorkflows({db, canEdit, env}),
          readSermonReply(db).catch(() => null),
        ]);
        return res.json({...result, sermonReply});
      }
      if (!canEdit) {
        throw new InputError(403, "You need Keyword Manager edit access.");
      }
      if (body?.action === "uploadDevotionalArtwork") {
        try {
          const {imageUrl} = await uploadArtwork({uid, dataUrl: body.dataUrl});
          return res.json({imageUrl});
        } catch (error) {
          if (error?.code === "invalid-payload") {
            throw new InputError(400, error.message);
          }
          throw new InputError(503, "Couldn’t store the cover. Try again.");
        }
      }
      if (body?.action === "saveDevotional") {
        return res.json(await saveDevotional({
          db, body, uid, userRef, permissions, now,
          loadPosts: () => postCatalog({pageToken: pageToken()}),
        }));
      }
      if (body?.action === "saveSermonReply") {
        return res.json(await saveSermonReply({
          db, body, uid, userRef, permissions,
        }));
      }
      if (body?.action === "deleteWorkflow") {
        return res.json(await deleteWorkflow({
          db, body, uid, userRef, permissions, env,
        }));
      }
      if (body?.action === "saveWorkflow") {
        return res.json(await saveWorkflow({
          db, input: body.workflow, uid, userRef, permissions, verify,
          listAutomations, env,
        }));
      }
      if (body?.action === "plan" || body?.action === "cancelPlan") {
        return res.json(await editPlan({db, body, uid, userRef, permissions,
          verify: (id) => checkedVideo(id, destination), now}));
      }
      if (body?.action === "verify") {
        return res.json(await checkedVideo(body.videoId, destination));
      }
      if (body?.action === "save" || body?.action === "saveUpcoming") {
        return res.json(await save({
          db, body, uid, userRef, env, reels, verify: destination, now,
          upcoming: body.action === "saveUpcoming" ? upcomingReels : null,
        }));
      }
      throw new InputError(400, "Unknown action.");
    } catch (err) {
      if (err instanceof InputError) {
        return res.status(err.status).json({error: err.message});
      }
      return res.status(503).json({
        error: "Couldn’t reach the video or link service. Try again.",
      });
    }
  };
}
