import {FieldValue} from "firebase-admin/firestore";
import {hashShareToken, hasStudioAccess, membershipId} from "./studio-core.js";

function fail(status, message) {
  throw Object.assign(new Error(message), {status});
}

export function studioProjectId(value) {
  const id = typeof value === "string" ? value.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(id)) {
    fail(400, "Choose a valid Studio project.");
  }
  return id;
}

// Keep the existing discovery key. Check both components before rewriting a
// record because Studio IDs and Firebase UIDs may themselves contain "_".
function checkMembership(snapshot, uid, projectId) {
  const existing = snapshot.data();
  if (existing && (existing.memberUid !== uid || existing.projectId !== projectId)) {
    fail(409, "This Studio membership needs review.");
  }
}

function directMembers(project) {
  const members = project?.directMemberUids ?? [];
  if (!Array.isArray(members) || members.some((uid) =>
    typeof uid !== "string" || !uid || uid.length > 128 || uid.includes("/"))) {
    fail(409, "This Studio project’s sharing settings need review.");
  }
  return members;
}

// Memberships power project discovery. Storage can only read the project and
// the current account, so update its direct grants in the same transaction.
// Never touch content revisions, edit times, or folder grants here.
export async function acceptStudioShare(db, uid, token) {
  const shareRef = db.collection("centralStudioShares").doc(hashShareToken(token));
  return db.runTransaction(async (tx) => {
    const share = (await tx.get(shareRef)).data();
    if (!share) fail(404, "This Studio share link is invalid.");
    if (share.revoked === true || share.permission !== "edit" ||
      !(share.expiresAt?.toMillis?.() > Date.now())) {
      fail(410, "This Studio share link has expired.");
    }
    const projectId = studioProjectId(share.projectId);
    const projectRef = db.collection("centralStudioProjects").doc(projectId);
    const memberRef = db.collection("centralStudioMemberships").doc(membershipId(uid, projectId));
    const [project, account, membership] = await tx.getAll(
      projectRef, db.collection("centralAdmin/root/users").doc(uid), memberRef,
    );
    if (!hasStudioAccess(account.data(), true)) {
      fail(403, "This account does not have the required Studio access.");
    }
    const root = project.data();
    if (!root || !root.ownerUid || root.ownerUid !== share.ownerUid) {
      fail(404, "The shared Studio project no longer exists.");
    }
    if (root.ownerUid === uid) return {projectId};
    checkMembership(membership, uid, projectId);
    const members = directMembers(root);
    if (!members.includes(uid)) {
      tx.update(projectRef, {directMemberUids: FieldValue.arrayUnion(uid)});
    }
    if (membership.get("permission") !== "edit" || membership.get("ownerUid") !== root.ownerUid) {
      tx.set(memberRef, {
        projectId,
        ownerUid: root.ownerUid,
        memberUid: uid,
        permission: "edit",
        createdAt: FieldValue.serverTimestamp(),
      });
    }
    return {projectId};
  });
}

export async function leaveStudioProject(db, uid, id) {
  const projectId = studioProjectId(id);
  const projectRef = db.collection("centralStudioProjects").doc(projectId);
  const memberRef = db.collection("centralStudioMemberships").doc(membershipId(uid, projectId));
  return db.runTransaction(async (tx) => {
    const [project, membership] = await tx.getAll(projectRef, memberRef);
    checkMembership(membership, uid, projectId);
    const members = directMembers(project.data());
    if (members.includes(uid)) {
      const remaining = members.filter((member) => member !== uid);
      tx.update(projectRef, {
        directMemberUids: remaining.length ? remaining : FieldValue.delete(),
      });
    }
    if (membership.exists) tx.delete(memberRef);
    return {projectId};
  });
}
