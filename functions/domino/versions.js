/* eslint-disable require-jsdoc */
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

export function readVersion(previous, archive, target) {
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
  let head = previous.revision;
  for (const item of archive) {
    if (item.revision !== --head) invalid();
    if (item.reverse) calendar = restoreStep(calendar, item.reverse);
    if (item.revision === targetRevision) return calendar;
  }
  invalid();
}

// Called only after the caller's revision matches the workspace.
export function saveDraft(previous, archive, body, actor) {
  let draft = body.calendar;
  let history = body.history;
  let restored;
  if (body.action === "restore") {
    draft = readVersion(previous, archive, body);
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
  }
  const revision = (previous.revision || 0) + 1;
  const activity = recordSave(previous, draft, actor, revision, restored);
  const versions = archiveDraft(previous, draft, archive);
  const record = {year: body.year, revision, draft, activity,
    published: previous.published || null};
  if (history) record.history = history;
  if (versions.length) record.versions = versions.map((v) => v.revision);
  return {record, archive: versions};
}
