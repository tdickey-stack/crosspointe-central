import {readFileSync} from "node:fs";
import {
  createPresenceLimiter, requestEnvironment,
} from "./livestream-presence/handler.js";

const chapters = JSON.parse(readFileSync(
    new URL("./bible-chapters.json", import.meta.url), "utf8",
));
// Restrict server access independently of the version selector.
// API.Bible editions and NET remain external links pending rights review.
const versions = new Set(["ESV"]);

export function createBibleHandler({load, emulator = false,
  allow = createPresenceLimiter({sessionLimit: 90, totalLimit: 480})}) {
  const pending = new Map();
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    res.set("X-Robots-Tag", "noindex, noarchive, nosnippet");
    res.set("X-Content-Type-Options", "nosniff");
    const fail = (status, error, code) =>
      res.status(status).json({error, code});
    if (req.method !== "GET") {
      res.set("Allow", "GET");
      return fail(405, "Method not allowed.");
    }
    if (!requestEnvironment(req, emulator)) return fail(403, "Invalid origin.");
    const {version, book, chapter} = req.query;
    if (!versions.has(version) || typeof book !== "string" ||
        !Object.hasOwn(chapters, book) || typeof chapter !== "string" ||
        !/^[1-9]\d{0,2}$/.test(chapter) || +chapter > chapters[book]) {
      return fail(400, "Choose a valid Bible chapter.");
    }
    try {
      // Share simultaneous Sunday requests without storing completed chapters.
      const id = [version, book, chapter].join(".");
      if (!pending.has(id)) {
        // A shared church Wi-Fi address may represent hundreds of readers.
        if (!allow(req.ip)) {
          res.set("Retry-After", "60");
          return fail(429, "Please wait a minute and try again.");
        }
        pending.set(id, Promise.resolve()
            .then(() => load({version, book, chapter: Number(chapter)}))
            .finally(() => pending.delete(id)));
      }
      const {verses, copyright} = await pending.get(id);
      return res.status(200).json({verses, copyright});
    } catch (err) {
      // Never expose raw provider errors, headers, or response bodies.
      if (err?.code === "ESV_DISPLAY_LIMIT") {
        return fail(422, "This chapter exceeds the ESV display limit.",
            err.code);
      }
      if (err?.code === "VERSION_UNAVAILABLE") {
        return fail(503, "This version is unavailable. Try another version.",
            err.code);
      }
      if (err?.code === "PROVIDER_LIMIT") {
        return fail(429, "Reading limit reached. Try another version.",
            err.code);
      }
      return fail(502, "Could not load the chapter. Try again shortly.");
    }
  };
}
