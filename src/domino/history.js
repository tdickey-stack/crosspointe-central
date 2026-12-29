import { restoreStep } from '../../functions/domino/history.js';
import { bounded, editSnapshot, step } from '../../functions/domino/edits.js';
export { applyEdit, editSnapshot } from '../../functions/domino/edits.js';

export function travelHistory(snapshot, redo) {
  const { calendar, history } = snapshot;
  const source = redo ? history.redo : history.undo;
  if (!source.length) return snapshot;
  const restored = restoreStep(calendar, source[0]);
  const reverse = step(restored, calendar);
  const remaining = source.slice(1);
  const opposite = [reverse, ...(redo ? history.undo : history.redo)];
  return editSnapshot(restored, redo ? bounded(opposite, remaining) : bounded(remaining, opposite));
}
