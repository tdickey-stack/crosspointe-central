import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import sharp from "sharp";
import {CREATIVE_YOUTUBE_CHANNEL_ID as channelId}
  from "../reporting/creative-youtube.js";
import {accessGuidance} from "./oauth.js";
import {inSundayWindow, runThumbnailJob} from "./worker.js";

const path = "centralAdmin/root/livestreamSettings/youtube";
const defaultImage = () => readFile(new URL("./default.jpg", import.meta.url));

class SettingsError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function normalizeImage(value) {
  const badImage = new SettingsError(400,
      "Choose a 16:9 JPG or PNG up to 2 MB, at least 1280 × 720.");
  if (typeof value !== "string" || value.length > 2800000 ||
      !/^data:image\/(jpeg|png);base64,/.test(value)) throw badImage;
  const bytes = Buffer.from(value.slice(value.indexOf(",") + 1), "base64");
  if (bytes.length > 2097152) throw badImage;
  try {
    const source = sharp(bytes, {limitInputPixels: 24000000});
    const info = await source.metadata();
    if (!["jpeg", "png"].includes(info.format) || info.width < 1280 ||
        info.width * 9 !== info.height * 16 || info.orientation >= 5 ||
        info.pages > 1) throw badImage;
    const resized = source.autoOrient().resize({width: 1920,
      withoutEnlargement: true});
    for (const quality of [90, 75, 55]) {
      const image = await resized.jpeg({quality}).toBuffer();
      if (image.length <= 850000) return image;
    }
  } catch {
    throw badImage;
  }
  throw badImage;
}

async function present(settings) {
  const bytes = settings.image || await defaultImage();
  return {
    revision: settings.revision || "",
    enabled: settings.enabled === true,
    titles: settings.titles || [],
    original: settings.image ?
      "data:image/jpeg;base64," + (await defaultImage()).toString("base64") :
      null,
    preview: "data:image/jpeg;base64," + bytes.toString("base64"),
  };
}

async function checkAccess(authorize) {
  try {
    await authorize(channelId);
    return null;
  } catch (error) {
    return accessGuidance(error);
  }
}

async function save(db, body, uid, authorize) {
  if (typeof body?.revision !== "string" || typeof body.enabled !== "boolean" ||
      !Array.isArray(body.titles) || body.titles.length > 2 ||
      body.titles.some((title) => typeof title !== "string" ||
        !title.trim() || title.length > 100 || /[\r\n]/.test(title)) ||
      (body.enabled && !body.titles.length)) {
    throw new SettingsError(400, "Enter the exact Sunday livestream title.");
  }

  const changes = {
    titles: [...new Set(body.titles.map((title) => title.trim()))],
    enabled: body.enabled, updatedBy: uid, updatedAt: new Date(),
    revision: randomUUID(),
  };
  if (body.image !== undefined) {
    changes.image = body.image === null ? null :
      await normalizeImage(body.image);
  }
  const warning = changes.enabled ? await checkAccess(authorize) : null;
  if (warning) changes.enabled = false;
  return db.runTransaction(async (tx) => {
    const ref = db.doc(path);
    const current = (await tx.get(ref)).data() || {};
    if ((current.revision || "") !== body.revision) {
      throw new SettingsError(409, "Settings changed. Reload before saving.");
    }
    tx.set(ref, changes, {merge: true});
    return {settings: {...current, ...changes}, warning};
  });
}

export function createThumbnailAdmin({db, actorFor, authorize}) {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const actor = await actorFor(req);
      const levels = ["view", "propose", "edit", "approve", "admin"];
      if (!levels.includes(actor.permission) ||
          (req.method === "POST" && actor.permission !== "admin")) {
        return res.status(403).json({error: "Settings access required."});
      }
      let settings;
      let warning;
      if (req.method === "GET") {
        settings = (await db.doc(path).get()).data() || {};
      } else if (req.method === "POST" && actor.live) {
        if (req.body?.action === "check") {
          const error = await checkAccess(authorize);
          return error ? res.status(409).json({error}) :
            res.json({verified: true});
        }
        ({settings, warning} = await save(db, req.body, actor.uid, authorize));
      } else {
        return res.status(req.method === "POST" ? 403 : 405)
            .json({error: "Use Central Admin on the live site to save."});
      }
      return res.json({...await present(settings), live: actor.live,
        ...(warning && {warning})});
    } catch (error) {
      if (error instanceof SettingsError) {
        return res.status(error.status).json({error: error.message});
      }
      if ([401, 403].includes(error.status)) {
        return res.status(error.status).json({error: "Admin access required."});
      }
      return res.status(500).json({error: "Livestream settings unavailable."});
    }
  };
}

export async function applyThumbnail({db, authorize, now = new Date(),
  fetchImpl}) {
  if (!inSundayWindow(now)) return "outside-window";
  const ref = db.doc(path);
  const settings = (await ref.get()).data();
  if (settings?.enabled !== true) return "disabled";
  const lease = randomUUID();
  const video = (id) => ref.collection("uploads").doc(id);
  return runThumbnailJob({
    now, channelId, titles: settings.titles, fetchImpl,
    accessToken: await authorize(),
    image: settings.image || await defaultImage(),
    claim: (id) => db.runTransaction(async (tx) => {
      const config = (await tx.get(ref)).data();
      if (!config?.enabled || config.revision !== settings.revision) {
        return false;
      }
      const state = (await tx.get(video(id))).data() || {};
      if (state.done || state.until > Date.now() || state.attempts >= 3) {
        return false;
      }
      tx.set(video(id), {lease, until: Date.now() + 120000,
        attempts: (state.attempts || 0) + 1});
      return true;
    }),
    finish: (id, done) => db.runTransaction(async (tx) => {
      if ((await tx.get(video(id))).data()?.lease === lease) {
        tx.update(video(id), {done, until: 0, updatedAt: new Date()});
      }
    }),
  });
}
