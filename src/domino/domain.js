import { addDays, daysBetween, generateSchedule, createId } from '../annual-planner/domain.js';
import { easterSunday, firstAdvent } from '../annual-planner/seed-data.js';
import { validateCalendar } from '../../functions/domino/calendar.js';

export const sorted = (rows) => [...rows].sort((a, b) => (a.start || 'z').localeCompare(b.start || 'z'));
export const dominoes = (calendar) => sorted(calendar.entries.filter((e) => e.kind === 'domino'));
export const blank = (year) => ({ year, entries: [], schedule: [] });
export const newEntry = (kind, parentId = '') => ({
  id: createId('date'),
  title: '',
  kind,
  parentId,
  start: '',
  end: '',
  notes: '',
});

// The workspace contains one shared draft per year. A direct year link
// takes precedence over the editor's last draft on this device.
export function openingYear(records, currentYear, { requested, lastDraft, canEdit = false } = {}) {
  const linked = records[requested];
  if (linked?.published || (canEdit && linked?.draft)) return requested;
  if (canEdit && records[lastDraft]?.draft) return lastDraft;

  const years = Object.values(records).sort((a, b) => a.year - b.year);
  const drafts = canEdit ? years.filter((r) => r.draft) : [];
  const choices = drafts.length ? drafts : years.filter((r) => r.published);
  return (choices.find((r) => r.year >= currentYear) || choices.at(-1))?.year;
}

export function focusFor(calendar, today) {
  const all = dominoes(calendar);
  const next = all.find((e) => e.start >= today);
  return {
    next,
    days: next ? daysBetween(today, next.start) : null,
    final: all.at(-1),
    ongoing: all.filter((e) => e.start < today && today <= e.end),
  };
}

// New entries and promotions use the same interval for preview and save.
export function keysForNewDomino(calendar, item) {
  if (item.kind !== 'domino' || !item.start) return [];
  const original = calendar.entries.find((e) => e.id === item.id);
  if (original && !['key', 'admin'].includes(original.kind)) return [];
  const prior = dominoes(calendar)
    .filter((d) => d.start < item.start)
    .at(-1);
  return sorted(
    calendar.entries.filter(
      (e) =>
        e.id !== item.id &&
        (e.kind === 'key' || e.kind === 'admin') &&
        (!prior || e.start > prior.start) &&
        e.start < item.start,
    ),
  );
}

export function groupForDate(parents, start) {
  return parents.find((d) => d.start >= start) || parents.at(-1);
}

// Use the same destinations in the dialog and the saved calendar.
export function rescheduleMoves(calendar, item, parentOverride = '') {
  if (!item.start) return [];
  const original = calendar.entries.find((e) => e.id === item.id);
  if (!original || original.start === item.start) return [];
  const before = dominoes(calendar);
  if (['key', 'admin'].includes(original.kind) && ['key', 'admin'].includes(item.kind)) {
    const from = before.find((d) => d.id === original.parentId);
    const to = parentOverride
      ? before.find((d) => d.id === parentOverride)
      : groupForDate(before, item.start);
    return to && to.id !== original.parentId ? [{ entry: item, from, to }] : [];
  }
  if (original.kind !== 'domino' || item.kind !== 'domino') return [];

  // Crossing another Domino can also change which group owns earlier keys.
  const after = sorted(
    calendar.entries.filter((e) => e.kind === 'domino').map((d) => (d.id === item.id ? item : d)),
  );
  const parents = new Map(before.map((d) => [d.id, d]));
  const moves = [];
  for (const entry of sorted(calendar.entries)) {
    if (!['key', 'admin'].includes(entry.kind) || entry.start === item.start) continue;
    const to = groupForDate(after, entry.start);
    if (entry.parentId === to.id) continue;
    // A different existing parent means someone grouped this key manually.
    // A key tied with the old start may now lead up to the moved Domino.
    const wasTied = entry.start === original.start && to.id === item.id;
    if (!wasTied && groupForDate(before, entry.start).id !== entry.parentId) continue;
    moves.push({ entry, from: parents.get(entry.parentId), to });
  }
  return moves;
}

// Both deletion and demotion follow the calendar order. For the last
// Domino, the editor must choose where any supporting entries go.
export function nextDominoId(calendar, item) {
  if (!item.start) return '';
  return dominoes(calendar).find((d) => d.id !== item.id && d.start > item.start)?.id || '';
}

export function changeEntry(calendar, item, { remove = false, moveTo = '', parentOverride = '' } = {}) {
  const previous = calendar.entries.find((e) => e.id === item.id);
  if (!remove && !previous && ['key', 'admin'].includes(item.kind)) {
    const parentId = parentOverride || groupForDate(dominoes(calendar), item.start)?.id;
    if (!parentId) throw new Error('Add a Domino date before adding key dates.');
    item = { ...item, parentId };
  }
  if (!remove && !item.parentId && previous?.kind === 'domino' && ['key', 'admin'].includes(item.kind)) {
    const parentId = nextDominoId(calendar, item);
    if (!parentId) throw new Error('Choose a Domino date to receive this entry and its supporting items.');
    item = { ...item, parentId };
  }
  const moving = new Map();
  if (!remove) {
    for (const key of keysForNewDomino(calendar, item)) moving.set(key.id, item.id);
    for (const { entry, to } of rescheduleMoves(calendar, item, parentOverride)) moving.set(entry.id, to.id);
  }
  const destination =
    remove && previous?.kind === 'domino' ? moveTo || nextDominoId(calendar, previous) : item.parentId;
  const entries = calendar.entries
    .filter((e) => !remove || e.id !== item.id)
    .map((e) => {
      if (e.id === item.id) return moving.has(item.id) ? { ...item, parentId: moving.get(item.id) } : item;
      if (moving.has(e.id)) return { ...e, parentId: moving.get(e.id) };
      if (e.parentId === item.id && (remove || item.kind !== 'domino')) {
        return { ...e, parentId: destination };
      }
      return e;
    });
  if (!remove && !previous) entries.push(item);
  const schedule = calendar.schedule.flatMap((row) => {
    if (row.entryId !== item.id) return [row];
    if (remove || item.kind === 'note') return [];
    return [
      {
        ...row,
        start: item.start,
        end: item.end,
        event: row.event === previous.title ? item.title : row.event,
        title: row.title === previous.title ? item.title : row.title,
      },
    ];
  });
  const result = { ...calendar, entries, schedule };
  validateCalendar(result, calendar.year);
  return result;
}

// Keep the month even if the nearest matching weekday crosses its boundary.
function shift(date, delta, weekdays) {
  const year = Number(date.slice(0, 4)) + delta;
  const month = Number(date.slice(5, 7));
  const day = Math.min(Number(date.slice(8)), new Date(Date.UTC(year, month, 0)).getUTCDate());
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (weekdays) {
    const offset = ((new Date(date).getUTCDay() - candidate.getUTCDay() + 10) % 7) - 3;
    candidate.setUTCDate(day + offset);
    if (candidate.getUTCMonth() !== month - 1) {
      candidate.setUTCDate(candidate.getUTCDate() + (offset < 0 ? 7 : -7));
    }
  }
  return candidate.toISOString().slice(0, 10);
}

export function copyCalendar(source, year, weekdays = true) {
  const delta = year - source.year;
  const entries = source.entries.map((e) => {
    if (!e.start) return { ...e };
    const advent = /^christmas( season)?$/i.test(e.title) && e.start === firstAdvent(source.year);
    const easter = /^easter( sunday| weekend)?$/i.test(e.title) && e.start === easterSunday(source.year);
    const month = e.start.endsWith('-01') && e.end && addDays(e.end, 1).endsWith('-01');
    const start = advent
      ? firstAdvent(year)
      : easter
        ? easterSunday(year)
        : shift(e.start, delta, weekdays && !month);
    let end = '';
    if (e.end) {
      if (month) end = addDays(shift(addDays(e.end, 1), delta, false), -1);
      else if (advent && e.end.endsWith('-12-25')) end = year + '-12-25';
      else end = addDays(start, daysBetween(e.start, e.end));
    }
    return { ...e, start, end };
  });
  // Old planning meetings are not commitments for the new year.
  return { year, entries, schedule: [] };
}

export function annualCandidates(events, year) {
  return sorted(
    events.flatMap((event) => {
      const rows = generateSchedule(event);
      const anchor =
        rows.find((row) => row.kind === 'active') || rows.find((row) => row.kind === 'milestone');
      if (!anchor?.startDate.startsWith(year + '-')) return [];
      return [
        {
          id: event.id,
          title: event.name,
          start: anchor.startDate,
          rows,
          anchor,
          kind: event.level === 1 ? 'domino' : 'key',
          level: event.level,
        },
      ];
    }),
  );
}

export function fromAnnual(year, choices, includeSchedule) {
  const calendar = blank(year);
  for (const choice of choices.filter((c) => c.kind !== 'omit')) {
    const { title, start, kind, rows, anchor } = choice;
    // Keep internal Annual Planner record identifiers out of the public calendar.
    const entry = newEntry(kind);
    calendar.entries.push({ ...entry, title, start, end: anchor.endDate === start ? '' : anchor.endDate });
    if (includeSchedule) {
      for (const row of rows) {
        calendar.schedule.push({
          id: createId('row'),
          event: title,
          title: row.name,
          start: row.startDate,
          end: row.endDate === row.startDate ? '' : row.endDate,
          entryId: row.id === anchor.id ? entry.id : '',
        });
      }
    }
  }
  const parents = dominoes(calendar);
  if (!parents.length) throw new Error('Choose at least one Domino date.');
  for (const item of calendar.entries) {
    if (item.kind === 'key') item.parentId = groupForDate(parents, item.start).id;
  }
  validateCalendar(calendar, year);
  return calendar;
}
