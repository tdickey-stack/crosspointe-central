import {FieldValue} from "firebase-admin/firestore";
import {hasStudioAccess} from "./studio-core.js";

// Leave room to update the organization and projections in the same commit.
// A folder must always be small enough to revoke in a single transaction.
const MAX_SHARED_PROJECTS = 450;
const MAX_MEMBERS = 20;
const INVALID = "Saved Studio folders are invalid.";
const STALE = "This folder changed. Refresh and review its projects and members.";

function fail(status, message) {
  throw Object.assign(new Error(message), {status});
}

function validId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/u.test(id) &&
    !["__proto__", "constructor", "prototype", "__create__"].includes(id);
}

function validUid(uid) {
  return typeof uid === "string" && uid.length > 0 && uid.length <= 128 &&
    !uid.includes("/") && uid !== "." && uid !== "..";
}

function validEmail(email) {
  return typeof email === "string" && email.length <= 254 &&
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(email);
}

// Keep these fields in sync with src/studio/project-folders.js. Functions
// deploy separately and cannot import the browser bundle.
function folderFields({name, slug = ""}) {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 80) {
    fail(400, "Folder name must contain 1–80 characters.");
  }
  if (typeof slug !== "string") fail(400, "Folder slug must be text.");
  const normalized = slug.normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .replace(/&/gu, " AND ")
    .replace(/['’]/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  if (normalized.length > 48) fail(400, "Folder slug must be 48 characters or fewer.");
  return {name: name.trim(), slug: normalized};
}

function validateOrganization(data, uid) {
  if (data?.schemaVersion !== 1 ||
      !data.folders || Object.getPrototypeOf(data.folders) !== Object.prototype ||
      !data.assignments || Object.getPrototypeOf(data.assignments) !== Object.prototype) {
    fail(409, INVALID);
  }
  if (Object.keys(data.folders).length > 100 || Object.keys(data.assignments).length > 2000) {
    fail(400, "Studio folder storage limit reached.");
  }
  const shares = new Set();
  for (const [id, folder] of Object.entries(data.folders)) {
    if (!validId(id) || !folder || folderFields(folder).slug !== folder.slug) fail(409, INVALID);
    if (!Object.hasOwn(folder, "shareId") && !Object.hasOwn(folder, "members")) continue;
    const {shareId, members} = folder;
    if (!validId(shareId) || shares.has(shareId) ||
        !Array.isArray(members) || !members.length || members.length > MAX_MEMBERS ||
        members.some((m) => !validUid(m?.uid) || m.uid === uid ||
          !validEmail(m.email) || m.email !== m.email.toLowerCase()) ||
        new Set(members.map((m) => m.uid)).size !== members.length ||
        new Set(members.map((m) => m.email)).size !== members.length) {
      fail(409, INVALID);
    }
    shares.add(shareId);
  }
  if ((data.shared === true) !== (shares.size > 0)) fail(409, INVALID);
  for (const [projectId, id] of Object.entries(data.assignments)) {
    if (!validId(projectId) || !validId(id) || !Object.hasOwn(data.folders, id)) fail(409, INVALID);
  }
}

function requireFolder(data, id) {
  if (!validId(id) || !Object.hasOwn(data.folders, id)) fail(404, "This folder no longer exists.");
  return data.folders[id];
}

function projectIds(data, id) {
  return Object.keys(data.assignments).filter((projectId) => data.assignments[projectId] === id);
}

function assignedFolder(data, projectId) {
  if (Object.hasOwn(data.assignments, projectId)) return data.folders[data.assignments[projectId]];
}

function memberUids(folder) {
  return folder?.members?.map((member) => member.uid) || [];
}

function checkExpected(expected, actual) {
  const ids = new Set(actual);
  if (!Array.isArray(expected) || expected.length !== actual.length ||
      !expected.every((id) => ids.delete(id)) || ids.size) fail(409, STALE);
}

async function resolveMembers(db, tx, uid, emails, previous = []) {
  if (!Array.isArray(emails) || emails.length > MAX_MEMBERS) {
    fail(400, "Choose up to 20 Studio editors.");
  }
  const normalized = emails.map((email) => {
    const value = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!validEmail(value)) fail(400, "Enter a valid email for each Studio editor.");
    return value;
  });
  if (new Set(normalized).size !== normalized.length) fail(400, "Remove duplicate emails.");
  const users = db.collection("centralAdmin/root/users");
  return Promise.all(normalized.map(async (email) => {
    const {docs} = await tx.get(users.where("email", "==", email).limit(2));
    if (docs.length !== 1 || !validUid(docs[0].id) || !hasStudioAccess(docs[0].data(), true)) {
      fail(400, "Each email must match one active Studio editor.");
    }
    const memberUid = docs[0].id;
    if (memberUid === uid) fail(400, "You already own this folder.");
    // An email reassigned to another account must never silently transfer access.
    const prior = previous.find((member) => member.email === email);
    if (prior && prior.uid !== memberUid) fail(409, "An account changed. Remove that email before adding it again.");
    return {uid: memberUid, email};
  }));
}

async function projectionChanges(db, tx, uid, before, data, affectedFolders) {
  const projections = db.collection("centralStudioSharedFolders");
  const changes = [];
  for (const id of affectedFolders) {
    const prior = before.folders[id];
    const folder = data.folders[id];
    if (!prior?.shareId && !folder?.shareId) continue;
    const ref = projections.doc(prior?.shareId || folder.shareId);
    if (prior?.shareId) {
      const snapshot = await tx.get(ref);
      if (snapshot.exists && snapshot.data().ownerUid !== uid) fail(409, INVALID);
      if (folder?.shareId && !snapshot.exists) fail(409, STALE);
    }
    if (!folder?.shareId) {
      changes.push({ref});
      continue;
    }
    const ids = projectIds(data, id);
    if (ids.length > MAX_SHARED_PROJECTS) fail(400, "Shared folders can contain up to 450 projects.");
    changes.push({
      ref,
      create: !prior?.shareId,
      value: {name: folder.name, slug: folder.slug, ownerUid: uid, memberUids: memberUids(folder), projectIds: ids},
    });
  }
  return changes;
}

async function writeProjectAccess(db, tx, uid, before, data, affectedProjects) {
  if (!affectedProjects.length) return;
  const refs = affectedProjects.map((id) => db.doc(`centralStudioProjects/${id}`));
  const projects = await tx.getAll(...refs, {fieldMask: ["ownerUid", "folderMemberUids"]});
  for (const project of projects) {
    const root = project.data();
    const source = assignedFolder(before, project.id);
    const destination = assignedFolder(data, project.id);
    const prior = memberUids(source);
    const recipients = memberUids(destination);
    const reducing = source?.shareId === destination?.shareId &&
      recipients.length < prior.length && recipients.every((id) => prior.includes(id));
    // Deleted or replaced projects must not block revocation. Never transfer
    // a stale folder assignment to a different owner's replacement project.
    if (root?.ownerUid !== uid) {
      if (recipients.length && !reducing) fail(403, "Only existing projects you own can go in a shared folder.");
      continue;
    }
    if (recipients.length && !reducing) checkExpected(root.folderMemberUids ?? [], prior);
    const allowed = reducing ? recipients.filter((id) =>
      Array.isArray(root.folderMemberUids) && root.folderMemberUids.includes(id)) : recipients;
    tx.update(project.ref, {folderMemberUids: allowed.length ? allowed : FieldValue.delete()});
  }
}

export async function changeStudioFolder(db, uid, body) {
  if (!validUid(uid)) fail(403, "Sign in to organize Studio projects.");
  const organization = db.collection("centralStudioOrganization").doc(uid);
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(organization);
    const before = snapshot.exists ? snapshot.data() : {schemaVersion: 1, folders: {}, assignments: {}};
    validateOrganization(before, uid);
    const data = {schemaVersion: 1, folders: {...before.folders}, assignments: {...before.assignments}};
    const {action, projectId} = body || {};
    const affectedFolders = new Set();
    let affectedProjects = [];
    let createdFolderId;
    if (action === "create" || action === "move") {
      let id = body.folderId;
      if (action === "create") {
        id = db.collection("centralStudioOrganization").doc().id;
        if (Object.hasOwn(data.folders, id)) fail(409, STALE);
        data.folders[id] = folderFields(body);
        createdFolderId = id;
      } else {
        const destination = id === "" ? null : requireFolder(data, id);
        if (body.expectedShareId !== (destination?.shareId || "")) fail(409, STALE);
        if (destination?.shareId) {
          checkExpected(body.expectedMemberUids, memberUids(destination));
          await resolveMembers(db, tx, uid, destination.members.map((m) => m.email), destination.members);
        }
      }
      if (action === "move" || projectId !== undefined) {
        if (!validId(projectId)) fail(400, "Choose a valid Studio project.");
        const source = Object.hasOwn(data.assignments, projectId) ? data.assignments[projectId] : "";
        if (source) affectedFolders.add(source);
        if (id) affectedFolders.add(id);
        if (data.folders[source]?.shareId || data.folders[id]?.shareId) affectedProjects = [projectId];
        if (id) data.assignments[projectId] = id;
        else delete data.assignments[projectId];
      }
    } else if (["share", "update", "remove"].includes(action)) {
      const {id} = body;
      const folder = requireFolder(data, id);
      affectedFolders.add(id);
      if (action === "update") {
        data.folders[id] = {...folder, ...folderFields(body)};
      } else if (action === "remove") {
        const ids = projectIds(data, id);
        if (folder.shareId) affectedProjects = ids;
        for (const key of ids) delete data.assignments[key];
        delete data.folders[id];
      } else {
        if (body.expectedShareId !== (folder.shareId || "")) fail(409, STALE);
        checkExpected(body.expectedMemberUids, memberUids(folder));
        affectedProjects = projectIds(data, id);
        checkExpected(body.expectedProjectIds, affectedProjects);
        // The owner may explicitly unfile stale references during sharing.
        // A project missing from an outdated client but still owned must
        // trigger a fresh review rather than be silently unfiled or granted.
        const excluded = body.excludedProjectIds ?? [];
        if (!Array.isArray(excluded) || excluded.some((key) => !affectedProjects.includes(key))) fail(409, STALE);
        if (excluded.length) {
          const refs = [...new Set(excluded)].map((key) => db.doc(`centralStudioProjects/${key}`));
          const unavailable = await tx.getAll(...refs, {fieldMask: ["ownerUid"]});
          for (const item of unavailable) {
            if (item.data()?.ownerUid === uid) fail(409, STALE);
            delete data.assignments[item.id];
          }
          affectedProjects = projectIds(data, id);
        }
        const members = await resolveMembers(db, tx, uid, body.emails, folder.members);
        if (members.length) {
          const shareId = folder.shareId || db.collection("centralStudioSharedFolders").doc().id;
          data.folders[id] = {...folderFields(folder), shareId, members};
        } else {
          data.folders[id] = folderFields(folder);
          if (!folder.shareId) affectedProjects = [];
        }
      }
    } else {
      fail(400, "Choose a valid folder action.");
    }
    for (const [id, folder] of Object.entries(data.folders)) {
      if (folder.shareId) data.shared = true;
      else data.folders[id] = folderFields(folder);
    }
    validateOrganization(data, uid);
    const changes = await projectionChanges(db, tx, uid, before, data, affectedFolders);
    await writeProjectAccess(db, tx, uid, before, data, affectedProjects);
    for (const {ref, value, create} of changes) {
      if (!value) tx.delete(ref);
      else if (create) tx.create(ref, value);
      else tx.set(ref, value);
    }
    tx.set(organization, data);
    return createdFolderId ? {data, createdFolderId} : {data};
  });
}
