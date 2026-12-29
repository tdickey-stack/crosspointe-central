/* eslint-disable require-jsdoc, max-len */
import {historyBytes, MAX_BYTES, MAX_STEPS, sameRow} from "./history.js";

// Unchanged rows are anchors. Storing only the gaps handles inserts,
// deletions and regrouping without repeating the entire planning schedule.
function diff(rows, target) {
  const positions = new Map(target.map((row, i) => [row.id, i]));
  const changes = [];
  let from = 0;
  let to = 0;
  function gap(end, next) {
    if (from < end || to < next) changes.push([from, end - from, ...target.slice(to, next)]);
    from = end + 1;
    to = next + 1;
  }
  rows.forEach((row, index) => {
    const next = positions.get(row.id);
    if (next === undefined || next < to) return;
    const prior = target[next];
    if (sameRow(row, prior)) {
      gap(index, next);
    } else if (row.parentId && prior.parentId && sameRow({...row, parentId: prior.parentId}, prior)) {
      gap(index, next);
      changes.push([index, 1, prior.parentId]);
    }
  });
  gap(rows.length, target.length);
  return changes;
}

export function step(from, to) {
  return {
    entries: diff(from.entries, to.entries),
    schedule: diff(from.schedule, to.schedule),
  };
}

// The next action is always first on its stack. Trim only the far ends
// so any retained step can still be applied to its correct predecessor.
export function bounded(undo, redo) {
  const history = {undo, redo};
  while (undo.length + redo.length > MAX_STEPS || historyBytes(history) > MAX_BYTES) {
    (undo.length >= redo.length ? undo : redo).pop();
  }
  return history;
}

export function editSnapshot(calendar, history = {undo: [], redo: []}) {
  return {calendar, history};
}

export function applyEdit(previous, calendar) {
  if (!previous) return editSnapshot(calendar);
  const reverse = step(calendar, previous.calendar);
  if (!reverse.entries.length && !reverse.schedule.length) return previous;
  return editSnapshot(calendar, bounded([reverse, ...previous.history.undo], []));
}
