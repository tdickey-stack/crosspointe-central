/* eslint-disable require-jsdoc, max-len */
import {SEED} from "./seed.js";
import {historyBytes, restoreStep, sameRow} from "./history.js";

const kinds = {domino: "Domino date", key: "key date", admin: "admin key date", note: "admin note"};
const day = new Intl.DateTimeFormat("en-US", {month: "short", day: "numeric", year: "numeric", timeZone: "UTC"});
const byId = (rows) => new Map(rows.map((row) => [row.id, row]));
const label = (row) => "“" + row.title + "”";
const range = (row) => row.start ? day.format(new Date(row.start)) +
  (row.end ? " – " + day.format(new Date(row.end)) : "") : "undated";

export function describe(before, after, showNotes = false) {
  const edits = [];
  const moves = [];
  const oldGroups = byId(before.entries);
  const groups = byId(after.entries);
  for (const field of ["entries", "schedule"]) {
    const previous = byId(before[field]);
    for (const row of after[field]) {
      const old = previous.get(row.id);
      previous.delete(row.id);
      const name = label(row);
      const kind = kinds[row.kind] || "planning item";
      const destination = row.parentId ? " under " + groups.get(row.parentId).title : "";
      if (!old) {
        edits.push("Added " + kind + " " + name + destination + (row.start ? " · " + range(row) : ""));
        continue;
      }
      if (sameRow(old, row)) continue;
      if (old.kind !== row.kind) {
        if (row.kind === "domino") edits.push("Promoted " + name + " to a Domino date");
        else if (old.kind === "domino") edits.push("Demoted " + name + " to " + kind + destination);
        else edits.push("Changed " + name + " from " + kinds[old.kind] + " to " + kind);
      }
      const subject = field === "schedule" ? "planning item " + name : name;
      if (old.title !== row.title) edits.push("Renamed " + label(old) + " to " + subject);
      if (old.start !== row.start || old.end !== row.end) {
        edits.push("Rescheduled " + subject + " from " + range(old) + " to " + range(row));
      }
      if (old.notes !== row.notes) {
        const action = !row.notes ? "Removed" : old.notes ? "Updated" : "Added";
        const notes = showNotes && row.notes ? " · “" + row.notes + "”" : "";
        edits.push(action + " notes for " + name + notes);
      }
      if (old.event !== row.event) edits.push("Changed the event for " + subject + " from “" + old.event + "” to “" + row.event + "”");
      if (old.entryId !== row.entryId) edits.push("Changed the calendar link for " + subject);
      if (old.parentId && row.parentId && old.parentId !== row.parentId) {
        moves.push("Moved " + name + " from " + oldGroups.get(old.parentId).title + " to " + groups.get(row.parentId).title);
      }
    }
    for (const row of previous.values()) {
      edits.push("Removed " + (kinds[row.kind] || "planning item") + " " + label(row) + (row.start ? " · " + range(row) : ""));
    }
  }
  if (!edits.length && !moves.length && ["entries", "schedule"].some((field) =>
    before[field].some((row, i) => row.id !== after[field][i].id))) {
    edits.push("Reordered calendar or planning items");
  }
  return edits.concat(moves);
}

// Leave room for the publication, draft and Undo data in the same year
// document. Keep the most recent complete saves and bound very large batches.
const MAX_LOG_BYTES = 48000;
function limited(changes) {
  const result = [];
  let bytes = 0;
  for (const text of changes) {
    bytes += historyBytes(text);
    if (bytes > 8000) {
      result.push("Plus " + (changes.length - result.length) + " more changes");
      break;
    }
    result.push(text);
  }
  return result;
}

function recent(items) {
  const result = [];
  let bytes = 2;
  for (const item of items) {
    bytes += historyBytes(item) + 1;
    if (result.length >= 50 || bytes > MAX_LOG_BYTES) break;
    result.push(item);
  }
  return result;
}

export function draftActivity(record) {
  if (!record || !record.draft) return [];
  if (record.activity) return record.activity;
  // Pre-tracking drafts have reversible changes but no per-edit attribution.
  return recent(undoPoints(record));
}

// The log's byte budget is independent of the available Undo steps.
export function undoPoints(record) {
  if (!record || !record.draft) return [];
  let current = record.draft;
  const older = [];
  for (const step of record.history && record.history.undo || []) {
    const previous = restoreStep(current, step);
    older.push({changes: limited(describe(previous, current))});
    current = previous;
  }
  return older;
}

function matchesStep(record, calendar, direction) {
  const stack = record.history && record.history[direction];
  if (!record.draft || !stack || !stack.length) return false;
  const candidate = restoreStep(record.draft, stack[0]);
  return ["entries", "schedule"].every((key) =>
    candidate[key].length === calendar[key].length &&
    candidate[key].every((row, i) => sameRow(row, calendar[key][i])));
}

export function recordSave(previous, calendar, actor, revision, restored) {
  const baseline = previous.draft || previous.published ||
    (calendar.year === SEED.year ? SEED : null);
  const changes = describe(baseline || {entries: [], schedule: []}, calendar);
  if (!baseline) changes.unshift("Created the " + calendar.year + " draft");
  if (restored) {
    changes.unshift(restored);
  } else if (!changes.length) {
    changes.push("Saved the draft without changing calendar entries");
  } else {
    // A repeated edit can leave both paths pointing at the same calendar.
    const undo = matchesStep(previous, calendar, "undo");
    const redo = matchesStep(previous, calendar, "redo");
    if (undo !== redo) {
      changes.unshift(undo ? "Reverted to the previous version" : "Restored an undone edit");
    }
  }
  const entry = {revision, actor, at: new Date().toISOString(), changes: limited(changes)};
  return recent([entry, ...draftActivity(previous)]);
}
