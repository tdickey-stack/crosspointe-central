import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';
import React from 'react';

const bundle = buildSync({ entryPoints: ['src/reporting/GridDashboard.jsx'], bundle: true,
  format: 'cjs', platform: 'node', external: ['react'], loader: { '.css': 'empty' }, write: false });
const modules = ['A', 'B'].map(label => ({ id: 'metric:' + label, label, w: 2, h: 2, render: size => size }));

// Run the same handlers as the rendered controls. The synthetic grid surface
// only supplies browser measurements and pointer capture.
function editor(onSave, stacked = false, gridTemplateRows = '138px 138px 138px') {
  let cursor = 0;
  const state = [];
  const react = {
    ...React, useId: () => 'help', useMemo: (fn) => fn(),
    useRef(initial) {
      const index = cursor++;
      return state[index] ??= { current: initial };
    },
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index], (update) => { state[index] = typeof update === 'function' ? update(state[index]) : update; }];
    },
  };
  const renderedModule = { exports: {} };
  const computedStyle = () => ({ columnGap: '12px', rowGap: '12px', gridTemplateRows,
    getPropertyValue: key => key === '--grid-row' ? '138px' : String(Number(stacked)) });
  new Function('require', 'module', 'exports', 'getComputedStyle', 'requestAnimationFrame', 'window', bundle.outputFiles[0].text)(
    () => react, renderedModule, renderedModule.exports, computedStyle, (fn) => fn(), { scrollY: 0 });
  const root = () => {
    cursor = 0;
    return renderedModule.exports.default({ modules, label: 'Worship', boardConfig: { revision: 8, items: [] }, onSave });
  };
  function find(predicate, node = root()) {
    if (!React.isValidElement(node)) return;
    if (predicate(node)) return node;
    for (const child of React.Children.toArray(node.props.children)) {
      const match = find(predicate, child);
      if (match) return match;
    }
  }
  return {
    button: name => find(n => n.type === 'button' && (n.props['aria-label'] === name ||
      React.Children.toArray(n.props.children).filter(child => typeof child === 'string').join('') === name)).props,
    inspector: () => find(n => n.props.className === 'grid-inspector').props,
    cell: id => find(n => n.props['data-module'] === 'metric:' + id).props,
    select: label => find(n => n.type === 'label' && n.props.children[0] === label).props.children[1].props,
    grid: () => find(n => n.props.className === 'grid-surface').props,
  };
}

test('size controls and keyboard handles save the numeric footprint with the original board revision', async () => {
  const writes = [];
  const ui = editor((write) => writes.push(write));
  ui.button('Edit layout').onClick();
  ui.button('Position & size').onClick();
  for (const [label, number] of [['Width', 3], ['Height', 4]]) {
    const select = ui.select(label);
    const option = React.Children.toArray(select.children).find(n => n.props.value === number);
    assert.ok(option, label + ' option must provide an explicit numeric value');
    select.onChange({ target: { value: String(option.props.value) } });
  }
  const event = key => ({ key, preventDefault() {}, currentTarget: { focus() {} } });
  ui.button('Move A').onKeyDown(event('ArrowDown'));
  ui.button('Resize A').onKeyDown(event('ArrowLeft'));
  await ui.button('Save layout').onClick();
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0], { action: 'boardLayout', label: 'Worship', expectedRevision: 8,
    items: [{ id: 'metric:B', x: 3, y: 0, w: 2, h: 2 }, { id: 'metric:A', x: 0, y: 1, w: 2, h: 4 }] });
});

test('cancelling a pointer gesture restores its starting positions and cancelling the editor discards changes', async () => {
  const writes = [];
  const ui = editor(write => writes.push(write));
  ui.button('Edit layout').onClick();
  ui.button('Position & size').onClick();
  const grid = ui.grid();
  grid.ref.current = { getBoundingClientRect: () => ({ width: 588 }), setPointerCapture() {},
    querySelectorAll: () => [0, 1].map(n => ({ getBoundingClientRect: () => ({ top: 150 * n, height: 138 }) })) };
  const start = { pageX: 0, pageY: 0, pointerId: 7, isPrimary: true, button: 0 };
  ui.button('Move A').onPointerDown(start);
  grid.onPointerMove({ ...start, pageX: 185, pageY: 142 });
  assert.equal(ui.select('Column').value, 3);
  grid.onPointerCancel(start);
  assert.equal(ui.select('Column').value, 1);
  ui.select('Width').onChange({ target: { value: '5' } });
  ui.button('Cancel').onClick();
  ui.button('Edit layout').onClick();
  ui.button('Position & size').onClick();
  assert.equal(ui.select('Width').value, 2);
  assert.equal(writes.length, 0);
});

test('stacked move grip reorders vertically using the same reading order submitted to the server', async () => {
  const writes = [];
  const ui = editor(write => writes.push(write), true);
  ui.button('Edit layout').onClick();
  ui.button('Move A').onKeyDown({ key: 'ArrowDown', preventDefault() {}, currentTarget: { focus() {} } });
  await ui.button('Save layout').onClick();
  assert.deepEqual(writes[0].items.map(row => row.id), ['metric:B', 'metric:A']);
});

test('a transient failure keeps the draft available for retry and a conflict closes the stale revision', async () => {
  let status = 503;
  const ui = editor(() => { throw Object.assign(new Error('Update failed'), { status }); });
  ui.button('Edit layout').onClick();
  ui.button('Position & size').onClick();
  ui.select('Height').onChange({ target: { value: '4' } });
  await ui.button('Save layout').onClick();
  assert.equal(ui.select('Height').value, 4);
  status = 409;
  await ui.button('Save layout').onClick();
  ui.button('Edit layout').onClick();
  ui.button('Position & size').onClick();
  assert.equal(ui.select('Height').value, 2);
});

test('the precision inspector opens on demand and follows a touch selection without starting a drag', () => {
  const ui = editor(() => {}, true);
  ui.button('Edit layout').onClick();
  assert.equal(ui.inspector().hidden, true);
  ui.cell('B').onPointerDown({ isPrimary: true, button: 0, pointerType: 'touch' });
  assert.equal(ui.cell('B')['data-selected'], true);
  assert.equal(ui.grid()['data-dragging'], undefined);
  ui.button('Position & size').onClick();
  assert.equal(ui.inspector().hidden, false);
  assert.equal(ui.select('Module').value, 'metric:B');
  ui.button('Position & size').onClick();
  assert.equal(ui.inspector().hidden, true);
});

test('dragging the module body snaps against the rendered height of an expanded report', () => {
  const ui = editor(() => {}, false, '300px 138px 138px');
  ui.button('Edit layout').onClick();
  ui.button('Position & size').onClick();
  const grid = ui.grid();
  grid.ref.current = { getBoundingClientRect: () => ({ width: 588 }), querySelectorAll: () => [], setPointerCapture() {} };
  const start = { isPrimary: true, button: 0, pointerId: 1, pointerType: 'mouse', pageX: 0, pageY: 0 };
  ui.cell('A').onPointerDown({ ...start, target: { closest: () => true } });
  assert.equal(ui.grid()['data-dragging'], undefined, 'interactive content remains operable');
  ui.cell('A').onPointerDown({ ...start, target: { closest: () => null } });
  assert.equal(ui.grid()['data-dragging'], 'move');
  grid.onPointerMove({ ...start, pageY: 100 });
  assert.equal(ui.cell('A').style['--cell-y'], 1);
  grid.onPointerMove({ ...start, pageY: 161 });
  assert.equal(ui.cell('A').style['--cell-y'], 2);
  grid.onPointerUp(start);
  assert.equal(ui.grid()['data-dragging'], undefined);
});
