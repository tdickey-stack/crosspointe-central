/* eslint-disable require-jsdoc */
import {validateCalendar} from "./calendar.js";

// Draft + publication each have a 400 KB cap. Keep the private history as
// one bounded JSON string alongside them, not an indexed copy of every row.
export const MAX_STEPS = 50;
export const MAX_BYTES = 160000;
export const historyBytes = (value) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

// Validated rows have fixed fields. Firestore may reorder map keys.
export function sameRow(a, b) {
  return a === b || Object.keys(a).every((key) => a[key] === b[key]);
}

function sameRows(a, b) {
  return a.length === b.length && a.every((row, i) => sameRow(row, b[i]));
}

function check(condition) {
  if (!condition) throw new Error("Invalid Domino draft history.");
}

function pair(value, first, second) {
  check(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === 2 &&
    Array.isArray(value[first]) && Array.isArray(value[second]));
}

// Each tuple replaces a range of the input, in ascending input order.
// Copy unchanged rows once even when many keys change groups.
function restore(rows, changes, limit) {
  const result = [];
  let cursor = 0;
  for (const change of changes) {
    check(Array.isArray(change) && change.length >= 2);
    const [at, count, ...insert] = change;
    check(Number.isInteger(at) && at >= cursor &&
      Number.isInteger(count) && count >= 0 &&
      at + count <= rows.length && (count || insert.length) &&
      result.length + at - cursor + insert.length <= limit);
    // A group transfer needs only the previous parent, even for long notes.
    if (insert.length === 1 && typeof insert[0] === "string") {
      check(count === 1 && rows[at].parentId);
      insert[0] = {...rows[at], parentId: insert[0]};
    }
    result.push(...rows.slice(cursor, at), ...insert);
    cursor = at + count;
  }
  return result.concat(rows.slice(cursor));
}

export function restoreStep(calendar, step) {
  pair(step, "entries", "schedule");
  check(step.entries.length || step.schedule.length);
  const restored = {
    year: calendar.year,
    entries: restore(calendar.entries, step.entries, 400),
    schedule: restore(calendar.schedule, step.schedule, 1200),
  };
  validateCalendar(restored, calendar.year);
  check(!sameRows(calendar.entries, restored.entries) ||
    !sameRows(calendar.schedule, restored.schedule));
  return restored;
}

export function validateHistory(calendar, history) {
  pair(history, "undo", "redo");
  check(history.undo.length + history.redo.length <= MAX_STEPS &&
    historyBytes(history) <= MAX_BYTES);
  for (const stack of [history.undo, history.redo]) {
    let snapshot = calendar;
    for (const step of stack) snapshot = restoreStep(snapshot, step);
  }
}
