import assert from 'node:assert/strict';
import test from 'node:test';
import { adjustGrid, COLUMNS, MAX_HEIGHT, MAX_ROW, moduleSize, readingOrder, reorderGrid, resolveGrid } from '../src/reporting/grid-layout.mjs';

const tile = (id, x, y, w = 2, h = 2) => ({ id, x, y, w, h });
function check(layout) {
  assert.deepEqual(layout, [...layout].sort(readingOrder));
  const occupied = new Set();
  for (const row of layout) {
    assert.ok([row.x, row.y, row.w, row.h].every(Number.isInteger));
    assert.ok(row.x >= 0 && row.y >= 0 && row.y <= MAX_ROW);
    assert.ok(row.w >= 1 && row.x + row.w <= COLUMNS && row.h >= 1 && row.h <= MAX_HEIGHT);
    for (let y = row.y; y < row.y + row.h; y++) {
      for (let x = row.x; x < row.x + row.w; x++) {
        const cell = x + ',' + y;
        assert.ok(!occupied.has(cell), row.id + ' overlaps cell ' + cell);
        occupied.add(cell);
      }
    }
  }
}

test('restores saved slots, omits inaccessible modules, and fills remaining gaps with newly featured metrics', () => {
  const modules = [tile('a', 0, 0), tile('b', 0, 0), tile('c', 0, 0)];
  const stored = [tile('restricted', 0, 0), tile('c', 4, 0), tile('b', 0, 5), tile('c', 0, 4)];
  const rows = resolveGrid(modules, stored);
  assert.deepEqual(rows, [tile('a', 0, 0), tile('c', 4, 0), tile('b', 0, 5)]);
  assert.deepEqual(resolveGrid(modules, rows), rows);
});

test('moving or resizing displaces only intersecting tiles and preserves the requested position', () => {
  const layout = [tile('a', 0, 0), tile('b', 2, 0), tile('c', 4, 0), tile('d', 0, 4, 6)];
  const moved = adjustGrid(layout, 'a', { x: 2 });
  assert.deepEqual(moved, [tile('b', 0, 0), tile('a', 2, 0), ...layout.slice(2)]);
  const resized = adjustGrid(moved, 'a', { w: 4 });
  check(resized);
  assert.deepEqual(resized.find(({id}) => id === 'a'), tile('a', 2, 0, 4));
  assert.deepEqual(resized.find(({id}) => id === 'd'), layout[3]);
  assert.deepEqual(layout[0], tile('a', 0, 0));
});

test('move and resize stay on-grid at every edge and each allowed footprint has a presentation', () => {
  const layout = [tile('a', 0, 0)];
  assert.deepEqual(adjustGrid(layout, 'a', { w: NaN }), layout);
  const wide = adjustGrid(layout, 'a', { x: 100, y: 99999, w: 100, h: 100 });
  assert.deepEqual(wide, [tile('a', 0, MAX_ROW, COLUMNS, MAX_HEIGHT)]);
  const tiny = adjustGrid(wide, 'a', { x: -1, y: -1, w: -1, h: -1 });
  assert.deepEqual(tiny, [tile('a', 0, 0, 1, 1)]);
  assert.equal(moduleSize(tiny[0]), 'compact');
  assert.equal(moduleSize(layout[0]), 'standard');
  assert.equal(moduleSize(wide[0]), 'expanded');
});

test('phone reordering keeps module sizes and visually follows the requested order, including last-row collisions', () => {
  for (const position of [0, MAX_ROW]) {
    const rows = [tile('a', 0, position, 1, 2), tile('b', 1, position, 4, 2), tile('c', 5, position, 1, 1)];
    const moved = reorderGrid(rows, 'c', 0);
    check(moved);
    assert.deepEqual(moved.map(({ id }) => id), ['c', 'a', 'b']);
    for (const row of moved) {
      const original = rows.find(({ id }) => id === row.id);
      assert.deepEqual([row.w, row.h], [original.w, original.h]);
    }
    assert.deepEqual(reorderGrid(rows, 'a', -1), rows);
  }
});

test('mixed drag, resize, and reorder operations stay collision-free over repeated saves', () => {
  const modules = Array.from({ length: 16 }, (_, n) => tile('metric:' + n, 0, 0, n % COLUMNS + 1, n % MAX_HEIGHT + 1));
  let rows = resolveGrid(modules);
  for (let i = 0; i < 100; i++) {
    const id = modules[i % modules.length].id;
    rows = i % 3 ? adjustGrid(rows, id, { x: i % 5, y: i % 9, w: (i % 6) + 1 }) :
      reorderGrid(rows, id, i % rows.length);
    check(rows);
    assert.deepEqual(resolveGrid(modules, rows), rows);
  }
});
