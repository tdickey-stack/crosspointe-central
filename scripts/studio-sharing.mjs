#!/usr/bin/env node
// Explicit one-time rollout check. Only inspect sharing metadata. Never print
// identities, project IDs, creative content, or link tokens.
import {createRequire} from "node:module";
import {pathToFileURL} from "node:url";
import {membershipId} from "../studio-functions/studio-core.js";

const projectId = "crosspointe-central";
const require = createRequire(import.meta.url);
const fromStudio = createRequire(new URL("../studio-functions/package.json", import.meta.url));

function validUid(uid) {
  return typeof uid === "string" && uid.length > 0 && uid.length <= 128 &&
    !uid.includes("/") && uid !== "." && uid !== "..";
}

// Use one consistent snapshot. In apply mode any concurrent change to the
// inputs requires Firestore to retry before writing the matching project list.
export function checkStudioSharing(db, {apply = false} = {}) {
  return db.runTransaction(async (tx) => {
    const grants = await tx.get(db.collection("centralStudioMemberships")
      .select("projectId", "ownerUid", "memberUid", "permission"));
    const projects = await tx.get(db.collection("centralStudioProjects")
      .select("ownerUid", "directMemberUids"));
    const byProject = new Map(projects.docs.map((doc) => [doc.id, {
      ref: doc.ref, root: doc.data(), expected: new Set(),
    }]));
    let conflicts = 0;
    for (const doc of grants.docs) {
      const {projectId: id, ownerUid, memberUid, permission} = doc.data();
      const project = byProject.get(id);
      if (!project || !validUid(memberUid) || !validUid(ownerUid) ||
        ownerUid === memberUid || project.root.ownerUid !== ownerUid ||
        typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(id) ||
        doc.id !== membershipId(memberUid, id) || permission !== "edit") {
        conflicts++;
        continue;
      }
      project.expected.add(memberUid);
    }
    const changes = [];
    let missing = 0;
    for (const {ref, root, expected} of byProject.values()) {
      const {directMemberUids: current = []} = root;
      if (!Array.isArray(current) || new Set(current).size !== current.length ||
        current.some((uid) => !expected.has(uid))) {
        conflicts++;
        continue;
      }
      if (expected.size > current.length) {
        missing += expected.size - current.length;
        changes.push({ref, members: [...expected].sort()});
      }
    }
    // Refuse the entire repair if any grant is ambiguous. Never remove a
    // collaborator or change folder access, creative revisions or timestamps.
    if (apply && !conflicts) {
      for (const {ref, members} of changes) tx.update(ref, {directMemberUids: members});
    }
    return {
      projects: projects.size, memberships: grants.size, missing, conflicts,
      updatedProjects: apply && !conflicts ? changes.length : 0,
      ready: !missing && !conflicts,
    };
  }, {readOnly: !apply});
}

async function connect() {
  const {Firestore} = fromStudio("@google-cloud/firestore");
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    if (!/^(localhost|127\.0\.0\.1|\[::1\]):\d+$/u.test(process.env.FIRESTORE_EMULATOR_HOST)) {
      throw new Error("Expected a local emulator.");
    }
    return new Firestore({projectId: "crosspointe-central-studio-rules"});
  }
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) return new Firestore({projectId});

  // Use the installed Firebase CLI session without persisting credentials.
  const {requireAuth} = require("firebase-tools/lib/requireAuth");
  const {getGlobalDefaultAccount} = require("firebase-tools/lib/auth");
  const {getAccessToken} = require("firebase-tools/lib/apiv2");
  const {GoogleAuth, OAuth2Client} = fromStudio("google-auth-library");
  const account = getGlobalDefaultAccount();
  if (!account) return new Firestore({projectId});
  if (require("firebase-tools/lib/api").googleOrigin() !== "https://www.googleapis.com") {
    throw new Error("Unexpected OAuth endpoint.");
  }
  await requireAuth({project: projectId, ...account});
  const authClient = new OAuth2Client();
  authClient.getRequestHeaders = async () => ({Authorization: "Bearer " + await getAccessToken()});
  return new Firestore({projectId, auth: new GoogleAuth({projectId, authClient})});
}

async function main(args) {
  const apply = args.length === 1 && args[0] === "--apply";
  if (args.length && !apply) {
    console.error("Usage: node scripts/studio-sharing.mjs [--apply]");
    process.exitCode = 2;
    return;
  }
  const db = await connect();
  try {
    console.log("Studio sharing", db.projectId, apply ? "backfill" : "read-only check");
    const result = await checkStudioSharing(db, {apply});
    console.log(result);
    const final = result.updatedProjects ? await checkStudioSharing(db) : result;
    if (final !== result) console.log("Verification", final);
    if (!final.ready) {
      console.error("Hold the Storage rules release. Review unmatched Studio grants.");
      process.exitCode = 1;
    }
  } finally {
    await db.terminate();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error("Studio sharing check failed. Hold the Storage rules release.", error.code ?? "");
    process.exitCode = 1;
  });
}
