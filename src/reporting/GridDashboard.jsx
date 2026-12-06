import React, { useId, useMemo, useRef, useState } from 'react';
import { adjustGrid, COLUMNS, MAX_HEIGHT, MAX_ROW, moduleSize, reorderGrid, resolveGrid } from './grid-layout.mjs';
import './grid-dashboard.css';

const sizes = Array.from({ length: COLUMNS }, (_, i) => i + 1);
const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function step(item, mode, dx, dy) {
  return mode === 'move' ? { x: item.x + dx, y: item.y + dy } :
    { w: Math.min(COLUMNS - item.x, item.w + dx), h: item.h + dy };
}

function Grip({ resize = false }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
    {resize ? <path d="M4 12l8-8m-3 8 3-3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      : [3, 8, 13].map(y => <g key={y} fill="currentColor"><circle cx="5.5" cy={y} r="1.4" /><circle cx="10.5" cy={y} r="1.4" /></g>)}
  </svg>;
}

function EditorIcon({ settings = false }) {
  return <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true" stroke="currentColor" strokeWidth="1.5">
    {settings ? <g strokeLinecap="round"><path d="M3 6h5m4 0h5M3 14h9m4 0h1" /><circle cx="10" cy="6" r="2" /><circle cx="14" cy="14" r="2" /></g>
      : <><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><path d="M9 4v12M9 10h8" /></>}
  </svg>;
}

// Expanded reports can make a track taller than the nominal row. Snap against
// the rendered row boundaries captured at pickup, including the resize edge.
function rowOffset(stops, anchor, distance, nominalPitch) {
  if (!stops?.length || anchor >= stops.length) return Math.round(distance / nominalPitch);
  const target = stops[anchor] + distance;
  if (target < 0) return Math.round(target / nominalPitch) - anchor;
  const last = stops.length - 1;
  if (target >= stops[last]) return last - anchor + Math.round((target - stops[last]) / nominalPitch);
  const right = stops.findIndex((stop) => stop >= target);
  const nearest = right > 0 && target - stops[right - 1] < stops[right] - target ? right - 1 : right;
  return nearest - anchor;
}

function GridGuides({ items }) {
  // Draw vacancies close to modules, including a landing row below each group.
  // Large intentional gaps keep their dotted canvas without thousands of nodes.
  const rows = new Map([[0, 0]]);
  for (const { x, y, w, h } of items) {
    const mask = ((1 << w) - 1) << x;
    for (let row = Math.max(0, y - 1); row <= y + h; row++) {
      const occupied = row >= y && row < y + h ? mask : 0;
      rows.set(row, (rows.get(row) ?? 0) | occupied);
    }
  }
  return <div className="grid-guides" aria-hidden="true">{Array.from(rows, ([row, occupied]) =>
    sizes.map((column) => !(occupied & (1 << (column - 1))) && <i key={row + '-' + column}
      className="grid-vacancy" style={{ gridColumn: column, gridRow: row + 1 }} />))}</div>;
}

export default function GridDashboard({ modules, label, boardConfig, onSave }) {
  const grid = useRef(null);
  const editButton = useRef(null);
  const settingsButton = useRef(null);
  const gesture = useRef(null);
  const helpId = useId();
  const settingsId = useId();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dragMode, setDragMode] = useState(null);
  const [draft, setDraft] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  const saved = useMemo(() => resolveGrid(modules, boardConfig?.items), [modules, boardConfig?.items]);
  const editing = !!draft && !!onSave;
  const items = editing ? resolveGrid(modules, draft.items) : saved;
  const byId = new Map(modules.map((module) => [module.id, module]));
  const active = items.find((item) => item.id === activeId) ?? items[0];
  const activeIndex = items.indexOf(active);
  const isStacked = () => getComputedStyle(grid.current).getPropertyValue('--grid-stacked').trim() === '1';

  function update(next) {
    setDraft((current) => current && { ...current, items: next });
    setError(null);
  }
  function adjust(item, change) {
    update(adjustGrid(items, item.id, change));
  }
  function begin() {
    setDraft({ revision: boardConfig?.revision ?? 0, items: saved });
    setActiveId(saved[0]?.id);
    setSettingsOpen(false);
    requestAnimationFrame(() => settingsButton.current?.focus({ preventScroll: true }));
    setError(null);
    setMessage(null);
  }
  function close() {
    gesture.current = null;
    setDragMode(null);
    setDraft(null);
    requestAnimationFrame(() => editButton.current?.focus());
  }
  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSave({ action: 'boardLayout', label, expectedRevision: draft.revision, items });
      close();
      setMessage('Layout saved.');
    } catch (err) {
      if (err.status === 409) close();
      setError(err.message || 'Could not save the layout.');
    } finally {
      setBusy(false);
    }
  }
  function startDrag(event, item, mode) {
    if (busy || gesture.current || !event.isPrimary || event.button !== 0) return;
    const box = grid.current.getBoundingClientRect();
    const css = getComputedStyle(grid.current);
    const gap = parseFloat(css.columnGap);
    const rowGap = parseFloat(css.rowGap);
    const stops = [0];
    for (const track of css.gridTemplateRows?.split(/\s+/) ?? []) {
      const height = parseFloat(track);
      if (Number.isFinite(height)) stops.push(stops.at(-1) + height + rowGap);
    }
    // Snapshot positions at pointer-down so displaced modules cannot change the
    // target mid-drag. Page coordinates also track scrolling during a drag.
    gesture.current = { mode, item, items, pointer: event.pointerId, x: event.pageX, y: event.pageY,
      cellW: (box.width + gap) / COLUMNS, cellH: parseFloat(css.getPropertyValue('--grid-row')) + rowGap,
      stops: stops.length > 1 ? stops : null, anchor: mode === 'move' ? item.y : item.y + item.h,
      stacked: isStacked(), centers: Array.from(grid.current.querySelectorAll(':scope > .grid-cell'), (node) => {
        const bounds = node.getBoundingClientRect();
        return bounds.top + window.scrollY + bounds.height / 2;
      }) };
    setActiveId(item.id);
    setDragMode(mode);
    grid.current.setPointerCapture(event.pointerId);
  }
  function moveDrag(event) {
    const g = gesture.current;
    if (!g || g.pointer !== event.pointerId) return;
    const dx = Math.round((event.pageX - g.x) / g.cellW);
    const dy = rowOffset(g.stops, g.anchor, event.pageY - g.y, g.cellH);
    if (g.stacked && g.mode === 'move') {
      const origin = g.items.findIndex((item) => item.id === g.item.id);
      const center = g.centers[origin] + event.pageY - g.y;
      let index = origin;
      while (index > 0 && center < g.centers[index - 1]) index--;
      while (index < g.items.length - 1 && center > g.centers[index + 1]) index++;
      if (index === g.lastIndex) return;
      g.lastIndex = index;
      update(reorderGrid(g.items, g.item.id, index));
    } else {
      if (dx === g.lastDx && dy === g.lastDy) return;
      g.lastDx = dx;
      g.lastDy = dy;
      update(adjustGrid(g.items, g.item.id, step(g.item, g.mode, dx, dy)));
    }
  }
  function finishDrag(event, cancel) {
    if (gesture.current?.pointer !== event.pointerId) return;
    if (cancel) update(gesture.current.items);
    gesture.current = null;
    setDragMode(null);
  }
  function handleProps(item, mode) {
    return { type: 'button', disabled: busy, 'aria-label': (mode === 'move' ? 'Move ' : 'Resize ') + byId.get(item.id).label,
      'aria-describedby': helpId, onFocus: () => setActiveId(item.id),
      onPointerDown: (e) => startDrag(e, item, mode),
      onKeyDown: (e) => {
        if (!arrows[e.key]) return;
        e.preventDefault();
        const [dx, dy] = arrows[e.key];
        const handle = e.currentTarget;
        if (mode === 'move' && isStacked()) {
          update(reorderGrid(items, item.id, items.indexOf(item) + dy));
        } else adjust(item, step(item, mode, dx, dy));
        requestAnimationFrame(() => handle.focus({ preventScroll: true }));
      } };
  }
  return <section className="grid-dashboard" aria-label={label + ' player layout'}>
    {onSave && <div className="grid-toolbar">
      {editing ? <>
        <div className="grid-edit-title">
          <div className="grid-editor-name"><span className="grid-editor-icon"><EditorIcon /></span>
            <div><h2>Edit layout</h2><p>Drag to move. Resize from the lower corner.</p></div>
          </div>
          <div className="grid-actions">
            <button type="button" className="grid-settings-toggle" ref={settingsButton} aria-expanded={settingsOpen} aria-controls={settingsId}
              onClick={() => setSettingsOpen(!settingsOpen)}><EditorIcon settings />Position &amp; size</button>
            <button type="button" className="grid-cancel" disabled={busy} onClick={() => { close(); setError(null); }}>Cancel</button>
            <button type="button" className="reporting-primary grid-save" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save layout'}</button>
          </div>
        </div>
        <p id={helpId} className="scoreboard-sr-only">Use the arrow keys on a move or resize handle, or open Position &amp; size for exact values.</p>
        <div className="grid-inspector" id={settingsId} hidden={!settingsOpen}>
          <fieldset disabled={busy} className="grid-fields">
            <legend className="scoreboard-sr-only">Module position and size</legend>
            <label className="grid-module-select">Module<select value={active.id} onChange={(e) => setActiveId(e.target.value)}>
              {items.map(({ id }) => <option value={id} key={id}>{byId.get(id).label}</option>)}
            </select></label>
            <label className="grid-position">Column<select value={active.x + 1} onChange={(e) => adjust(active, { x: +e.target.value - 1 })}>
              {sizes.slice(0, COLUMNS - active.w + 1).map((n) => <option key={n}>{n}</option>)}
            </select></label>
            <label className="grid-position">Row<input aria-label="Row" type="number" min="1" max={MAX_ROW + 1} value={active.y + 1}
              onChange={(e) => { if (e.target.value && e.target.validity.valid) adjust(active, { y: e.target.valueAsNumber - 1 }); }} /></label>
            <label>Width<select value={active.w} onChange={(e) => adjust(active, { w: +e.target.value })}>
              {sizes.map((n) => <option value={n} key={n}>{n} {n === 1 ? 'column' : 'columns'}</option>)}
            </select></label>
            <label>Height<select value={active.h} onChange={(e) => adjust(active, { h: +e.target.value })}>
              {sizes.slice(0, MAX_HEIGHT).map((n) => <option value={n} key={n}>{n} {n === 1 ? 'row' : 'rows'}</option>)}
            </select></label>
            <div className="grid-stack-order">
              <button type="button" disabled={!activeIndex} onClick={() => update(reorderGrid(items, active.id, activeIndex - 1))}>Move up</button>
              <button type="button" disabled={activeIndex === items.length - 1} onClick={() => update(reorderGrid(items, active.id, activeIndex + 1))}>Move down</button>
            </div>
          </fieldset>
          <p className="grid-stack-help">Modules stack on this screen. Width sets their span on larger screens.</p>
        </div>
        <span className="scoreboard-sr-only" aria-live="polite">{byId.get(active.id).label}, column {active.x + 1}, row {active.y + 1}, {active.w} columns wide, {active.h} rows tall.</span>
      </> : <div className="grid-actions"><button type="button" ref={editButton} onClick={begin}>Edit layout</button></div>}
      {message && <p role="status">{message}</p>}
      {error && <p className="rp-error" role="alert">{error}</p>}
    </div>}
    <div className="grid-stage" data-editing={editing || undefined}>
      <div className="grid-surface" data-editing={editing || undefined} data-dragging={dragMode || undefined} ref={grid} onPointerMove={moveDrag}
        onPointerUp={(e) => finishDrag(e, false)} onPointerCancel={(e) => finishDrag(e, true)} onLostPointerCapture={(e) => finishDrag(e, true)}>
        {editing && <GridGuides items={items} />}
        {items.map((item) => {
          const module = byId.get(item.id);
          const size = moduleSize(item);
          return <div key={item.id} className="grid-cell" data-module={item.id} data-size={size}
            data-selected={editing && active.id === item.id || undefined}
            onFocus={editing ? () => setActiveId(item.id) : undefined}
            onPointerDown={editing && !busy ? (e) => {
              if (gesture.current || !e.isPrimary || e.button !== 0) return;
              setActiveId(item.id);
              // Touch users can scroll the card and move it by its grip. Preserve
              // chart inspection and disclosure controls during mouse editing.
              if (e.pointerType === 'mouse' && !e.target.closest('button,a,input,select,textarea,summary,[tabindex]')) {
                startDrag(e, item, 'move');
              }
            } : undefined}
            style={{ '--cell-x': item.x + 1, '--cell-y': item.y + 1, '--cell-w': item.w, '--cell-h': item.h }}>
            {editing && <button className="grid-move" {...handleProps(item, 'move')}><Grip /><span aria-hidden="true">{item.w} × {item.h}</span></button>}
            <div className="grid-content">{module.render(size)}</div>
            {editing && <button className="grid-resize" {...handleProps(item, 'resize')}><Grip resize /></button>}
          </div>;
        })}
      </div>
    </div>
  </section>;
}
