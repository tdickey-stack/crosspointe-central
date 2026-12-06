export const COLUMNS = 6;
export const MAX_HEIGHT = 4;
export const MAX_ROW = 4095;

const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
export const readingOrder = (a, b) => a.y - b.y || a.x - b.x;

export function moduleSize({ w, h }) {
  if (w === 1 || h === 1) return 'compact';
  return w >= 4 || (w >= 3 && h >= 3) || h === 4 ? 'expanded' : 'standard';
}

function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function bounded(item) {
  const w = clamp(item.w, 1, COLUMNS);
  return { id: item.id, w, h: clamp(item.h, 1, MAX_HEIGHT),
    x: clamp(item.x, 0, COLUMNS - w), y: clamp(item.y, 0, MAX_ROW) };
}

// Try the requested position first. Park displaced items nearby and preserve all
// unaffected positions, including empty space deliberately left on a board.
function available(item, placed, earliest = null) {
  const fits = (candidate) => (!earliest || readingOrder(candidate, earliest) > 0) &&
    placed.every((other) => !overlaps(candidate, other));
  if (fits(item)) return item;
  for (let offset = 0; offset <= MAX_ROW; offset++) {
    const y = (item.y + offset) % (MAX_ROW + 1);
    if (earliest && y < earliest.y) continue;
    for (let x = 0; x <= COLUMNS - item.w; x++) {
      const candidate = { ...item, x, y };
      if (fits(candidate)) return candidate;
    }
  }
  if (earliest) return null;
  throw new Error('The scoreboard grid is full.');
}

export function resolveGrid(modules, saved = []) {
  const defaults = new Map(modules.map((module) => [module.id, module]));
  const placed = [];
  for (const row of saved) {
    if (!defaults.has(row.id) || ![row.x, row.y, row.w, row.h].every(Number.isInteger)) continue;
    placed.push(available(bounded(row), placed));
    defaults.delete(row.id);
  }
  for (const { id, w, h } of defaults.values()) {
    placed.push(available(bounded({ id, x: 0, y: 0, w, h }), placed));
  }
  return placed.sort(readingOrder);
}

export function adjustGrid(layout, id, changes) {
  const original = layout.find((row) => row.id === id);
  if (!original) return layout;
  const next = { ...original, ...changes };
  if (![next.x, next.y, next.w, next.h].every(Number.isInteger)) return layout;
  const target = bounded(next);
  const others = layout.filter((row) => row.id !== id);
  const placed = [target, ...others.filter((row) => !overlaps(row, target))];
  for (const row of others.filter((row) => overlaps(row, target))) {
    placed.push(available(row, placed));
  }
  return placed.sort(readingOrder);
}

// On a stacked screen a vertical drag changes reading order. Keep the existing
// desktop layout until an item actually crosses one of its neighbors.
export function reorderGrid(layout, id, targetIndex) {
  const rows = [...layout].sort(readingOrder);
  const source = rows.findIndex((row) => row.id === id);
  const target = clamp(targetIndex, 0, rows.length - 1);
  if (source < 0 || source === target) return layout;
  // Reuse the existing positions in the new sequence. An item only moves
  // beyond its assigned slot when its dimensions would overlap another item.
  const slots = rows.map(({ x, y }) => ({ x, y }));
  rows.splice(target, 0, rows.splice(source, 1)[0]);
  const placed = [];
  for (const [index, row] of rows.entries()) {
    const item = bounded({ ...row, ...slots[index] });
    const slot = available(item, placed, placed.at(-1));
    if (!slot) {
      // A board at the very last grid row can run out of forward slots. Move
      // the reordered items onto consecutive rows rather than exceeding it.
      let y = 0;
      return rows.map((entry) => {
        const result = { ...entry, x: 0, y };
        y += entry.h;
        return result;
      });
    }
    placed.push(slot);
  }
  return placed;
}
