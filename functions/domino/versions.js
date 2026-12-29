/* eslint-disable require-jsdoc */
import {validateCalendar} from "./calendar.js";
import {recordSave} from "./activity.js";
import {applyEdit, editSnapshot, step} from "./edits.js";
import {historyBytes, MAX_STEPS, restoreStep} from "./history.js";

// A save may contain several edits, or an Undo followed by a new branch.
// Track the exact delta between committed drafts independently of Undo.
export function archiveDraft(previous, draft, archive) {
  if (!previous.draft) return [];
  const reverse = step(draft, previous.draft);
  const changed = reverse.entries.length || reverse.schedule.length;
  const versions = [{revision: previous.revision,
    reverse: changed ? reverse : null}, ...archive];
  // Stay below a single Firestore document and retain a contiguous chain.
  let bytes = 2;
  let count = 0;
  for (const item of versions) {
    bytes += historyBytes(item) + 1;
    if (count >= MAX_STEPS - 1 || bytes > 900000) break;
    count++;
  }
  return versions.slice(0, count);
}

function invalid() {
  throw Object.assign(new Error("This version is no longer available."), {
    status: 400,
  });
}

// Keep enough room to delete all saved snapshots in the same transaction
// that clears the draft. Each calendar can be up to 400 KB.
export const MAX_NAMED = 20;
export const MAX_NAME = 80;

function nameError(message, status = 400) {
  throw Object.assign(new Error(message), {status});
}

// Names are metadata. They neither advance the draft revision nor create
// Undo entries. Compare the previous name to protect concurrent renames.
export function nameVersion(previous, archive, body) {
  const {targetRevision: revision, expectedName = null} = body;
  const list = previous.namedVersions || [];
  if (!previous.draft || !Number.isSafeInteger(revision) ||
      revision < 1 || revision > previous.revision) invalid();
  const current = list.find((item) => item.revision === revision);
  if ((current ? current.name : null) !== expectedName) {
    nameError("This name changed. Reopen History and try again.", 409);
  }
  const others = list.filter((item) => item.revision !== revision);
  if (body.name === null) {
    if (!current) invalid();
    return {namedVersions: others};
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > MAX_NAME || Array.from(name).some((c) =>
    c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) {
    nameError("Enter a version name of 1 to 80 characters on one line.");
  }
  if (others.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
    nameError("Another version already has that name.");
  }
  if (others.length >= MAX_NAMED) {
    nameError("Each draft holds 20 names. Remove one to add another.");
  }
  const metadata = current || (previous.activity || [])
      .find((item) => item.revision === revision);
  const named = {revision, name};
  if (metadata && metadata.actor) named.actor = metadata.actor;
  if (metadata && metadata.at) named.at = metadata.at;
  const namedVersions = [...others, named].sort((a, b) =>
    b.revision - a.revision);
  if (current) return {namedVersions};
  const calendar = revision === previous.revision ? previous.draft :
    readVersion(previous, archive, {targetRevision: revision});
  return {namedVersions, calendar};
}

export function readVersion(previous, archive, target, namedCalendar) {
  let calendar = previous.draft;
  if (!calendar) invalid();
  const {targetRevision, undoSteps} = target;
  // Older summaries have no guaranteed correspondence to a saved revision.
  // Expose exact surviving undo points separately, never guess by timestamp.
  if (undoSteps !== undefined && targetRevision === undefined) {
    const undo = previous.history && previous.history.undo;
    if (!undo || !Number.isInteger(undoSteps) ||
        undoSteps < 1 || undoSteps > undo.length) invalid();
    for (const change of undo.slice(0, undoSteps)) {
      calendar = restoreStep(calendar, change);
    }
    return calendar;
  }
  if (undoSteps !== undefined || !Number.isSafeInteger(targetRevision) ||
      targetRevision < 1 || targetRevision >= previous.revision) invalid();
  if (namedCalendar && (previous.namedVersions || [])
      .some((item) => item.revision === targetRevision)) {
    validateCalendar(namedCalendar, previous.year);
    return namedCalendar;
  }
  let head = previous.revision;
  for (const item of archive) {
    if (item.revision !== --head) invalid();
    if (item.reverse) calendar = restoreStep(calendar, item.reverse);
    if (item.revision === targetRevision) return calendar;
  }
  invalid();
}

// Called only after the caller's revision matches the workspace.
export function saveDraft(previous, archive, body, actor, namedCalendar) {
  let draft = body.calendar;
  let history = body.history;
  let restored;
  if (body.action === "restore") {
    draft = readVersion(previous, archive, body, namedCalendar);
    const original = editSnapshot(previous.draft, previous.history);
    const next = applyEdit(original, draft);
    if (next === original) {
      throw Object.assign(new Error("This version already matches the draft."),
          {status: 400});
    }
    history = next.history;
    restored = body.targetRevision ?
      "Restored draft version " + body.targetRevision :
      "Restored the draft from " + body.undoSteps +
        (body.undoSteps === 1 ? " edit back" : " edits back");
    const named = (previous.namedVersions || [])
        .find((item) => item.revision === body.targetRevision);
    if (named) restored += " · “" + named.name + "”";
  }
  const revision = (previous.revision || 0) + 1;
  const activity = recordSave(previous, draft, actor, revision, restored);
  const versions = archiveDraft(previous, draft, archive);
  const record = {year: body.year, revision, draft, activity,
    published: previous.published || null};
  if (previous.namedVersions) record.namedVersions = previous.namedVersions;
  if (history) record.history = history;
  if (versions.length) record.versions = versions.map((v) => v.revision);
  return {record, archive: versions};
}
