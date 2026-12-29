/* eslint-disable require-jsdoc */
import {nameVersion, readVersion, saveDraft} from "./versions.js";
import {validateHistory} from "./history.js";
import {validateCalendar} from "./calendar.js";

const READ = ["propose", "edit", "approve", "admin"];
const PUBLISH = ["edit", "approve", "admin"];

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function projection(year, data) {
  return {
    year,
    revision: data.revision || 0,
    published: data.published || null,
    draft: data.draft || null,
    ...(data.draft && data.namedVersions ?
      {namedVersions: data.namedVersions} : {}),
    ...(data.draft && data.versions ? {versions: data.versions} : {}),
    ...(data.draft && data.activity ?
      {activity: JSON.parse(data.activity)} : {}),
    ...(data.draft && data.history ?
      {history: JSON.parse(data.history)} : {}),
  };
}

function access(profile, permissionFor) {
  if (!profile || profile.active !== true) return "none";
  return permissionFor(profile.pageAccess || {});
}

export function createDominoHandler({
  firestore, verifyToken, permissionFor, serverTimestamp,
}) {
  const years = firestore.collection("centralDominoYears");
  return async (request, response) => {
    response.set("Cache-Control", "no-store");
    response.set("X-Content-Type-Options", "nosniff");
    if (request.method !== "GET" && request.method !== "POST") {
      response.set("Allow", "GET, POST");
      return response.status(405).json({error: "Method not allowed."});
    }
    try {
      if (request.method === "GET") {
        const snapshot = await years.get();
        const published = snapshot.docs.map((doc) => ({
          year: Number(doc.id), published: doc.data().published,
        })).filter((item) => Number.isInteger(item.year) && item.published);
        published.sort((a, b) => a.year - b.year);
        return response.status(200).json({years: published});
      }
      const header = request.get("Authorization") || "";
      const match = /^Bearer\s+(\S+)$/i.exec(header);
      if (!match) fail(401, "Sign in to Central and try again.");
      let actor;
      try {
        actor = await verifyToken(match[1]);
      } catch (_) {
        fail(401, "Sign in to Central and try again.");
      }
      if (!actor || typeof actor.uid !== "string" || !actor.uid) {
        fail(401, "Sign in to Central and try again.");
      }
      const userRef = firestore.doc(`centralAdmin/root/users/${actor.uid}`);
      const body = request.body || {};
      if (body.action === "workspace") {
        const user = await userRef.get();
        const permission = access(user.exists && user.data(), permissionFor);
        if (!READ.includes(permission)) {
          fail(403, "Planner access is required.");
        }
        const snapshot = await years.get();
        const records = snapshot.docs
            .map((doc) => projection(Number(doc.id), doc.data()))
            .filter((record) => Number.isInteger(record.year));
        records.sort((a, b) => a.year - b.year);
        return response.status(200).json({
          canPublish: PUBLISH.includes(permission), years: records,
        });
      }
      const actions = ["save", "restore", "version", "nameVersion",
        "publish", "discard"];
      if (!actions.includes(body.action) ||
          !Number.isInteger(body.year) ||
          body.year < 2027 || body.year > 2199 ||
          !Number.isSafeInteger(body.revision) || body.revision < 0) {
        fail(400, "Invalid calendar request.");
      }
      if (body.action === "publish" || body.action === "save") {
        try {
          validateCalendar(body.calendar, body.year, body.action === "publish");
          if (body.action === "save" && body.history !== undefined) {
            validateHistory(body.calendar, body.history);
          }
        } catch (error) {
          fail(400, error.message || "Invalid calendar.");
        }
      }
      const yearRef = years.doc(String(body.year));
      const archiveRef = firestore.doc(
          `centralDominoYears/${body.year}/history/versions`);
      const namedRef = (id) => firestore.doc(
          `centralDominoYears/${body.year}/namedVersions/${id}`);
      const result = await firestore.runTransaction(async (transaction) => {
        const user = await transaction.get(userRef);
        const permission = access(user.exists && user.data(), permissionFor);
        if (!READ.includes(permission) ||
            (body.action === "publish" && !PUBLISH.includes(permission))) {
          fail(403, "Your Planner access does not allow this action.");
        }
        const current = await transaction.get(yearRef);
        const data = current.exists ? current.data() : {};
        const revision = data.revision || 0;
        if (revision !== body.revision) {
          fail(409, "This calendar changed. Refresh and try again.");
        }
        const next = {
          revision: revision + 1,
          published: body.action === "publish" ?
            body.calendar : data.published || null,
          draft: null,
          updatedAt: serverTimestamp(),
          updatedByUid: actor.uid,
        };
        if (["save", "restore", "version", "nameVersion"]
            .includes(body.action)) {
          const previous = projection(body.year, data);
          let archive = [];
          if (previous.versions) {
            const saved = await transaction.get(archiveRef);
            if (!saved.exists || saved.data().revision !== revision) {
              fail(409, "Draft versions changed. Reload and try again.");
            }
            archive = JSON.parse(saved.data().steps);
          }
          if (body.action === "nameVersion") {
            const named = nameVersion(previous, archive, body);
            const ref = namedRef(body.targetRevision);
            if (named.calendar) {
              transaction.set(ref, {snapshot: JSON.stringify(named.calendar)});
            } else if (body.name === null) {
              transaction.delete(ref);
            }
            const updated = {...data};
            if (named.namedVersions.length) {
              updated.namedVersions = named.namedVersions;
            } else {
              delete updated.namedVersions;
            }
            transaction.set(yearRef, updated);
            return {record: projection(body.year, updated)};
          }
          let pinned;
          if (body.action !== "save" && (previous.namedVersions || [])
              .some((item) => item.revision === body.targetRevision)) {
            const stored = await transaction.get(namedRef(body.targetRevision));
            if (!stored.exists) fail(400, "Named version unavailable.");
            pinned = JSON.parse(stored.data().snapshot);
          }
          if (body.action === "version") {
            return {calendar: readVersion(previous, archive, body, pinned)};
          }
          const profile = user.data();
          const name = [profile.displayName, profile.name, actor.name,
            actor.email, profile.email, actor.uid].find((value) =>
            typeof value === "string" && value.trim());
          const saved = saveDraft(previous, archive, body,
              name.trim().slice(0, 150), pinned);
          if (previous.namedVersions) {
            next.namedVersions = previous.namedVersions;
          }
          next.draft = saved.record.draft;
          next.activity = JSON.stringify(saved.record.activity);
          if (saved.record.history) {
            next.history = JSON.stringify(saved.record.history);
          }
          if (saved.archive.length) {
            next.versions = saved.record.versions;
            transaction.set(archiveRef, {revision: next.revision,
              steps: JSON.stringify(saved.archive)});
          }
        } else {
          transaction.delete(archiveRef);
          for (const item of data.namedVersions || []) {
            transaction.delete(namedRef(item.revision));
          }
        }
        transaction.set(yearRef, next);
        return {record: projection(body.year, next)};
      });
      return response.status(200).json(result);
    } catch (error) {
      const status = error && error.status || 500;
      return response.status(status).json({error: status === 500 ?
        "Calendar is temporarily unavailable." : error.message});
    }
  };
}
