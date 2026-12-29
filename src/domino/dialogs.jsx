import { useEffect, useMemo, useRef, useState } from 'react';
import { annualEvents, preview, request } from './store.js';
import {
  annualCandidates,
  blank,
  copyCalendar,
  dominoes,
  fromAnnual,
  changeEntry,
  groupForDate,
  newEntry,
  keysForNewDomino,
  rescheduleMoves,
  nextDominoId,
  sorted,
} from './domain.js';
import { describe, draftActivity, undoPoints } from '../../functions/domino/activity.js';
import { MAX_NAME, MAX_NAMED } from '../../functions/domino/versions.js';
import { validateCalendar } from '../../functions/domino/calendar.js';

export function Dialog({ title, close, children, locked = false }) {
  const ref = useRef();
  useEffect(() => {
    const node = ref.current;
    node.showModal();
    node.querySelector('[data-focus]')?.focus();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="modal-title"
      onCancel={locked ? (event) => event.preventDefault() : close}
    >
      <div className="dialog-top">
        <h2 id="modal-title">{title}</h2>
        <button className="icon close" disabled={locked} aria-label="Close" onClick={close}>
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}

const saveTime = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  timeZone: 'America/Chicago',
});

function editsBack(count) {
  return count === 1 ? '1 edit back' : count + ' edits back';
}

function savedVersions(record) {
  if (!record?.draft) return [];
  const entries = draftActivity(record);
  // A named snapshot can outlast both the activity log and the rolling archive.
  const named = new Map(record.namedVersions?.map((item) => [item.revision, item]));
  const revisions = new Set([record.revision, ...(record.versions || []), ...named.keys()]);
  const rows = entries.map((entry) => {
    revisions.delete(entry.revision);
    return { ...entry, versionName: named.get(entry.revision)?.name };
  });
  for (const revision of revisions) {
    if (!revision) continue;
    const saved = named.get(revision);
    rows.push({
      revision,
      actor: saved?.actor,
      at: saved?.at,
      versionName: saved?.name,
      changes: ['Saved draft'],
    });
  }
  return rows.sort((a, b) => (b.revision || 0) - (a.revision || 0));
}

export function HistoryDialog({ year, user, record, pending, failed, close, restored, onNames }) {
  const [selected, setSelected] = useState(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('saved');
  const showUndo = tab === 'undo';
  const showNamed = tab === 'named';
  const [naming, setNaming] = useState(null);
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [latest, setLatest] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  // Read the latest saved activity without advancing the open editor's
  // revision. Its pending changes must still go through conflict detection.
  useEffect(() => {
    let active = true;
    request(user, { action: 'workspace' })
      .then((workspace) => {
        if (!active) return;
        if (!workspace) setUnavailable(true);
        else setLatest(workspace.years.find((item) => item.year === year));
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [year, user]);
  const newer = latest?.revision > (record?.revision || 0);
  const source = latest && latest.revision >= (record?.revision || 0) ? latest : record;
  const entries = useMemo(() => {
    if (!showUndo) {
      const versions = savedVersions(source);
      return showNamed ? versions.filter((entry) => entry.versionName) : versions;
    }
    return undoPoints(source).map((entry, i) => ({
      ...entry,
      undoSteps: i + 1,
    }));
  }, [source, showUndo, showNamed]);
  const blocked = pending || failed || unavailable || newer || working || latest === null;

  async function review(entry) {
    const target = entry.undoSteps ? { undoSteps: entry.undoSteps } : { targetRevision: entry.revision };
    setWorking(true);
    setError('');
    try {
      const { calendar } = await request(user, {
        action: 'version',
        year,
        revision: record.revision,
        ...target,
      });
      const changes = describe(record.draft, calendar, true);
      setSelected({ entry, target, calendar, changes });
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }

  async function restore() {
    if (blocked) return;
    setWorking(true);
    setError('');
    try {
      const result = await request(user, {
        action: 'restore',
        year,
        revision: record.revision,
        ...selected.target,
      });
      restored(result.record);
    } catch (e) {
      setError(e.message);
      setWorking(false);
    }
  }

  async function saveName(value) {
    if (blocked) return;
    if (
      value === null &&
      naming.revision !== source.revision &&
      !source.versions?.includes(naming.revision) &&
      !confirm('Removing this name will permanently remove this saved version. Continue?')
    )
      return;
    setWorking(true);
    setError('');
    try {
      const result = await request(user, {
        action: 'nameVersion',
        year,
        revision: record.revision,
        targetRevision: naming.revision,
        expectedName: naming.versionName || null,
        name: value,
      });
      setLatest(result.record);
      onNames(result.record.namedVersions);
      setTab(value ? 'named' : 'saved');
      setQuery('');
      setNaming(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }

  if (naming) {
    const back = () => {
      setNaming(null);
      setError('');
    };
    return (
      <Dialog
        key="name"
        title={naming.versionName ? 'Rename version' : 'Name version'}
        close={back}
        locked={working}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            saveName(name.trim());
          }}
        >
          <div className="moving">
            <strong>
              {year} · Version {naming.revision}
            </strong>
            {naming.at && (
              <small>
                {naming.actor} · {saveTime.format(new Date(naming.at))} CT
              </small>
            )}
          </div>
          <label>
            Version name
            <input
              data-focus=""
              required
              maxLength={MAX_NAME}
              placeholder="e.g. Staff review"
              value={name}
              disabled={working}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <div className="group-hint">
            Keep up to {MAX_NAMED} named versions for your team. Each stays available until you remove its
            name, publish or discard the draft.
          </div>
          {error && <p role="alert">{error}</p>}
          <div className="actions">
            {naming.versionName && (
              <button type="button" className="link danger" disabled={blocked} onClick={() => saveName(null)}>
                Remove name
              </button>
            )}
            <button type="button" disabled={working} onClick={back}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={blocked || !name.trim() || name.trim() === naming.versionName}
            >
              Save name
            </button>
          </div>
        </form>
      </Dialog>
    );
  }

  if (selected) {
    const { entry, calendar, changes } = selected;
    const count = dominoes(calendar).length;
    const supporting = calendar.entries.length - count;
    return (
      <Dialog key="restore" title="Restore draft" close={close} locked={working}>
        <div className="activity restore">
          <p>
            {year} · {entry.undoSteps ? editsBack(entry.undoSteps) : 'Version ' + entry.revision}
            {entry.at && ' · ' + entry.actor + ' · ' + saveTime.format(new Date(entry.at)) + ' CT'}
          </p>
          {entry.versionName && <strong className="version-name">{entry.versionName}</strong>}
          <div className="version-counts">
            <span>
              <b>{count}</b> Domino {count === 1 ? 'date' : 'dates'}
            </span>
            <span>
              <b>{supporting}</b> supporting {supporting === 1 ? 'item' : 'items'}
            </span>
            <span>
              <b>{calendar.schedule.length}</b> planning {calendar.schedule.length === 1 ? 'item' : 'items'}
            </span>
          </div>
          {changes.length ? (
            <>
              <strong>Changes to your current draft</strong>
              <ul className="version-changes">
                {changes.map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ul>
              <p>
                This saves the entire version as a new shared draft. Your current version stays in History.
                Published dates stay the same.
              </p>
            </>
          ) : (
            <p>This version already matches the current draft.</p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="actions">
            <button
              disabled={working}
              onClick={() => {
                setError('');
                setSelected(null);
              }}
            >
              Back to history
            </button>
            {changes.length > 0 && (
              <button className="primary" disabled={blocked} onClick={restore}>
                {working ? 'Restoring…' : 'Restore version'}
              </button>
            )}
          </div>
        </div>
      </Dialog>
    );
  }
  const search = query.trim().toLowerCase();
  const matches = entries.filter(
    ({ actor, changes, revision, undoSteps, versionName }) =>
      !search ||
      [
        versionName,
        actor,
        revision && 'Version ' + revision,
        undoSteps && editsBack(undoSteps),
        ...changes,
      ].some((text) => text?.toLowerCase().includes(search)),
  );
  return (
    <Dialog key="history" title="Draft history" close={close}>
      <div className="activity">
        <p>{year} · Newest first · Central time</p>
        {source?.draft && (
          <div className="version-tabs" role="group" aria-label="History type">
            {[
              ['saved', 'Saved versions'],
              ['named', 'Named'],
              ['undo', 'Undo points'],
            ].map(
              ([key, label]) =>
                (key !== 'undo' || !!source.history?.undo?.length) && (
                  <button
                    key={key}
                    aria-pressed={tab === key}
                    onClick={() => {
                      setTab(key);
                      setQuery('');
                      setError('');
                    }}
                  >
                    {label}
                  </button>
                ),
            )}
          </div>
        )}
        {showUndo && <p>Choose the point just before an edit. A single save can include several edits.</p>}
        {error && <p role="alert">{error}</p>}
        {entries.length > 0 && (
          <input
            type="search"
            aria-label="Search draft history"
            placeholder={showUndo ? 'Search earlier edits' : 'Search by name, editor or change'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        {unavailable && (
          <p role="alert">Couldn’t check for newer saves. Showing the history already loaded.</p>
        )}
        {newer && !pending && (
          <p role="status">
            {latest.draft
              ? 'These saves are newer than the open calendar. Reload to see the latest draft.'
              : 'This draft has been published or discarded. Reload to update the calendar.'}
          </p>
        )}
        {pending && (
          <p role={failed ? 'alert' : 'status'}>
            {failed ? 'Unsaved changes are missing from this list.' : 'Saving your latest changes…'}
          </p>
        )}
        {!matches.length && !pending && !(newer && !latest.draft) && (
          <p className="empty">
            {entries.length
              ? 'No matching changes.'
              : showNamed
                ? 'Choose Name on a saved version to keep it here.'
                : 'Saved changes will appear here.'}
          </p>
        )}
        <ol className="activity-log" aria-label="Saved changes" key={search}>
          {matches.map((entry, index) => {
            const { revision, actor, at, changes, undoSteps } = entry;
            const current = revision && revision === source?.revision;
            const available =
              !current && (undoSteps || entry.versionName || source?.versions?.includes(revision));
            const [first, ...more] = changes;
            const initials = actor
              ?.split(/\s+/)
              .slice(0, 2)
              .map((part) => part[0])
              .join('')
              .toUpperCase();
            return (
              <li key={revision ?? 'earlier-' + index}>
                <div className="activity-who">
                  <span aria-hidden="true">{undoSteps || initials || '–'}</span>
                  <strong>{undoSteps ? editsBack(undoSteps) : actor || 'Earlier edit'}</strong>
                  {undoSteps ? (
                    <small>Before this edit</small>
                  ) : at ? (
                    <time dateTime={at}>{saveTime.format(new Date(at))}</time>
                  ) : (
                    <small>Editor and time unavailable</small>
                  )}
                </div>
                <div className="activity-change">
                  {entry.versionName && <strong className="version-name">{entry.versionName}</strong>}
                  {first}
                  {more.length > 0 && (
                    <details open={!!search && more.some((line) => line.toLowerCase().includes(search))}>
                      <summary>
                        {more.length} more {more.length === 1 ? 'change' : 'changes'}
                      </summary>
                      <ul>
                        {more.map((text, n) => (
                          <li key={n}>{text}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <div className="version-options">
                    {revision && (
                      <small>
                        Version {revision}
                        {current ? ' · Current' : ''}
                      </small>
                    )}
                    {revision && (available || current) && (
                      <button
                        disabled={blocked}
                        aria-label={(entry.versionName ? 'Rename' : 'Name') + ' version ' + revision}
                        onClick={() => {
                          setName(entry.versionName || '');
                          setNaming(entry);
                          setError('');
                        }}
                      >
                        {entry.versionName ? 'Rename' : 'Name'}
                      </button>
                    )}
                    {available ? (
                      <button
                        disabled={blocked}
                        onClick={() => review(entry)}
                        aria-label={'Preview ' + (undoSteps ? editsBack(undoSteps) : 'version ' + revision)}
                      >
                        Preview
                      </button>
                    ) : (
                      !current && <small>Summary only</small>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </Dialog>
  );
}

function weekday(date) {
  return new Date(date).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

function Range({ value, set, year, domino = false }) {
  return (
    <div className="range">
      <label>
        Start date {value.start && <small aria-hidden="true">{weekday(value.start)}</small>}
        <input
          required
          type="date"
          min={(domino ? year : year - 1) + '-01-01'}
          max={(domino ? year : year + 1) + '-12-31'}
          value={value.start}
          onChange={(e) => set({ start: e.target.value })}
        />
      </label>
      <label>
        End date <small aria-hidden={!!value.end}>{value.end ? weekday(value.end) : 'Optional'}</small>
        <input
          type="date"
          min={value.start || year - 1 + '-01-01'}
          max={year + 1 + '-12-31'}
          value={value.end}
          onChange={(e) => set({ end: e.target.value })}
        />
      </label>
    </div>
  );
}

export function EditDialog({ calendar, initial, promote, demote, planning, added, close, apply }) {
  const [value, update] = useState(() => {
    if (promote) return { ...initial, kind: 'domino', parentId: '' };
    if (demote) return { ...initial, kind: 'key' };
    return initial;
  });
  const [moveTo, setMove] = useState(() =>
    initial.kind === 'domino' ? nextDominoId(calendar, initial) : '',
  );
  const [error, setError] = useState('');
  const [parentOverride, setParentOverride] = useState('');
  const existing = (planning ? calendar.schedule : calendar.entries).find((e) => e.id === initial.id);
  const set = (patch) => {
    const changesGroupRule =
      patch.kind && [value.kind, patch.kind].some((kind) => kind === 'note' || kind === 'domino');
    if (patch.start !== undefined || changesGroupRule) setParentOverride('');
    update({ ...value, ...patch });
  };
  const parents = dominoes(calendar).filter((e) => e.id !== value.id);
  const supporting = planning ? [] : calendar.entries.filter((e) => e.parentId === value.id);
  const children = supporting.length;
  const linkedEntry = planning && calendar.entries.find((e) => e.id === initial.entryId);
  const linked = !planning && calendar.schedule.some((row) => row.entryId === value.id);
  const isDomino = value.kind === 'domino';
  const demoting = initial.kind === 'domino' && ['key', 'admin'].includes(value.kind);
  const edited = linkedEntry ? { ...linkedEntry, start: value.start, end: value.end } : value;
  const moves = rescheduleMoves(calendar, edited, parentOverride);
  const keyMove = moves.find((move) => move.entry.id === edited.id);
  const newKey = !existing && !planning && ['key', 'admin'].includes(value.kind);
  const suggestion = newKey && value.start ? groupForDate(parents, value.start) : null;
  const parentId =
    parentOverride ||
    keyMove?.to.id ||
    suggestion?.id ||
    (newKey ? '' : value.parentId) ||
    (demoting ? nextDominoId(calendar, value) : '');
  const target = parents.find((d) => d.id === parentId);
  const removalTarget = parents.find((d) => d.id === (isDomino ? moveTo : parentId));
  const moving = moves.length
    ? moves.map((m) => m.entry)
    : demoting
      ? sorted([...supporting, value])
      : keysForNewDomino(calendar, value);
  const duplicate =
    !planning &&
    value.kind !== 'note' &&
    value.start &&
    calendar.entries.some(
      (entry) =>
        entry.id !== value.id &&
        entry.start === value.start &&
        entry.title.trim().toLowerCase() === value.title.trim().toLowerCase(),
    );
  function finish(remove, another = false) {
    setError('');
    try {
      let next;
      if (planning) {
        const schedule = calendar.schedule.filter((r) => r.id !== value.id);
        if (!remove) {
          const index = existing ? calendar.schedule.indexOf(existing) : schedule.length;
          schedule.splice(index, 0, { ...value, title: value.title.trim(), event: value.event.trim() });
        }
        next = { ...calendar, schedule };
        if (linkedEntry && !remove) {
          next = changeEntry(next, edited);
        }
      } else {
        const entry = {
          ...value,
          title: value.title.trim(),
          notes: value.notes.trim(),
          parentId: isDomino ? '' : parentId,
          ...(value.kind === 'note' ? { start: '', end: '' } : {}),
        };
        next = changeEntry(calendar, remove ? initial : entry, {
          remove,
          parentOverride,
          moveTo: removalTarget?.id,
        });
      }
      validateCalendar(next, calendar.year);
      if (remove) {
        const linkedRow = linked ? ' and its linked schedule row' : '';
        const transfer =
          children && removalTarget
            ? '\n\n' +
              children +
              (children === 1 ? ' supporting item' : ' supporting items') +
              ' will move to “' +
              removalTarget.title +
              '” (' +
              removalTarget.start +
              ').'
            : '';
        if (!confirm('Remove “' + initial.title + '”' + linkedRow + ' from the draft?' + transfer)) return;
      }
      apply(
        next,
        another
          ? {
              initial: newEntry(value.kind),
              added: 'Added “' + value.title.trim() + '” under ' + target.title + '.',
            }
          : null,
      );
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <Dialog
      title={
        demote
          ? 'Demote to key date'
          : promote
            ? 'Promote to Domino date'
            : (existing ? 'Edit ' : 'Add ') + (planning ? 'planning item' : 'calendar entry')
      }
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          finish(false);
        }}
      >
        {added && <p role="status">{added}</p>}
        {!demote && (
          <>
            {planning ? (
              <label>
                Event
                <input
                  required
                  maxLength="200"
                  value={value.event}
                  onChange={(e) => set({ event: e.target.value })}
                />
              </label>
            ) : (
              <label>
                Entry type
                <select value={value.kind} onChange={(e) => set({ kind: e.target.value })}>
                  <option value="domino">Domino date</option>
                  <option value="key" disabled={!parents.length}>
                    Key date
                  </option>
                  <option value="admin" disabled={!parents.length}>
                    Admin key date
                  </option>
                  <option value="note" disabled={!parents.length || linked}>
                    Admin note
                  </option>
                </select>
              </label>
            )}
            <label>
              {planning ? 'Scheduled item' : 'Title'}
              <input
                required
                maxLength="200"
                data-focus={!existing && !planning ? '' : undefined}
                value={value.title}
                onChange={(e) => set({ title: e.target.value })}
              />
            </label>
            {value.kind !== 'note' && (
              <Range
                value={value}
                set={set}
                year={calendar.year}
                domino={isDomino || linkedEntry?.kind === 'domino'}
              />
            )}
          </>
        )}
        {!planning && !isDomino && (
          <label>
            {demote
              ? 'Move “' + initial.title + '” to'
              : children
                ? 'Move this entry and its supporting items to'
                : 'Group under'}
            <select
              required
              disabled={newKey && !value.start}
              value={parentId}
              onChange={(e) => setParentOverride(e.target.value)}
            >
              <option disabled value="">
                {newKey ? 'Set the date above first' : 'Choose a Domino date'}
              </option>
              {parents.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title} · {e.start}
                </option>
              ))}
            </select>
          </label>
        )}
        {suggestion && (
          <div className="group-hint" role="status">
            {parentId !== suggestion.id ? (
              <button type="button" className="link" onClick={() => setParentOverride('')}>
                Use suggested group · {suggestion.title}
              </button>
            ) : value.start > suggestion.start ? (
              'This date falls after the final Domino, so it goes under ' + suggestion.title + '.'
            ) : (
              'Selected by start date. You can choose another group.'
            )}
          </div>
        )}
        {duplicate && (
          <p className="duplicate" role="status">
            An entry with this title and start date already exists. Check before adding a duplicate.
          </p>
        )}
        {demoting && !parentId && <p>There’s no later Domino date. Choose where to move this group.</p>}
        {!planning && !demote && (
          <label>
            Notes <small>Optional</small>
            <textarea
              maxLength="1000"
              rows="2"
              value={value.notes}
              onChange={(e) => set({ notes: e.target.value })}
            />
          </label>
        )}
        {moving.length > 0 && (
          <section className="moving" aria-live="polite">
            <strong>
              {moves.length ? (
                <>
                  {moves.length} key {moves.length === 1 ? 'date changes groups' : 'dates change groups'}
                </>
              ) : demoting ? (
                target ? (
                  'Moving to ' + target.title
                ) : (
                  'Moving together'
                )
              ) : (
                <>
                  {moving.length} key {moving.length === 1 ? 'date' : 'dates'} will move under{' '}
                  {value.title.trim() || 'this Domino'}
                </>
              )}
            </strong>
            <ul>
              {moving.map((entry, index) => (
                <li key={entry.id}>
                  {entry.start ? (
                    <time dateTime={entry.start}>
                      {new Date(entry.start).toLocaleDateString('en-US', {
                        timeZone: 'UTC',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </time>
                  ) : (
                    <span>{entry.kind === 'note' ? 'Note' : 'Date'}</span>
                  )}
                  <span>
                    {entry.title}
                    {moves.length > 0 && (
                      <small>
                        {moves[index].from.title} → {moves[index].to.title.trim() || 'This Domino'}
                      </small>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {linkedEntry && (
          <p>
            Changing these dates will also move “{linkedEntry.title}” on the calendar. Removing this schedule
            row leaves the calendar entry in place.
          </p>
        )}
        {linked && !demote && (
          <p>The linked schedule date will move with this entry. Check other planning dates separately.</p>
        )}
        {isDomino && children > 0 && parents.length > 0 && (
          <label>
            If deleting, move {children} supporting {children === 1 ? 'item' : 'items'} to
            <select value={moveTo} onChange={(e) => setMove(e.target.value)}>
              <option disabled value="">
                Choose a Domino date
              </option>
              {parents.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title} · {e.start}
                </option>
              ))}
            </select>
          </label>
        )}
        {isDomino && children > 0 && !parents.length && (
          <p>
            Before removing the last Domino date, remove its supporting items or add another Domino date to
            move them to.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          {existing && !promote && !demote && (
            <button
              type="button"
              className="danger"
              disabled={children > 0 && !removalTarget}
              onClick={() => finish(true)}
            >
              Remove
            </button>
          )}
          <button type="button" onClick={close}>
            Cancel
          </button>
          {newKey && (
            <button
              type="button"
              onClick={(e) => {
                if (e.currentTarget.form.reportValidity()) finish(false, true);
              }}
            >
              Add another
            </button>
          )}
          <button className="primary">
            {demote ? 'Demote date' : promote && isDomino ? 'Promote date' : 'Apply changes'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function Maker({ source, taken, user, close, create }) {
  const [year, setYear] = useState(source.year + 1);
  const [method, setMethod] = useState('copy');
  const [weekdays, setWeekdays] = useState(true);
  const [schedule, setSchedule] = useState(false);
  const [choices, setChoices] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const duplicate = taken.includes(year);
  async function make(event) {
    event.preventDefault();
    setError('');
    try {
      if (method === 'annual' && !choices) {
        setBusy(true);
        const list = annualCandidates(await annualEvents(user, year), year);
        if (!list.length)
          throw Error('No active events found for ' + year + '. Try another year or starting point.');
        setChoices(list);
        return;
      }
      const draft =
        method === 'copy'
          ? copyCalendar(source, year, weekdays)
          : method === 'annual'
            ? fromAnnual(year, choices, schedule)
            : blank(year);
      validateCalendar(draft, year);
      create(draft);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title="Domino Calendar maker" close={close}>
      <form onSubmit={make}>
        <label>
          Calendar year
          <input
            type="number"
            required
            min="2027"
            max="2199"
            value={year || ''}
            disabled={busy}
            onChange={(e) => {
              setYear(Number(e.target.value));
              setChoices(null);
              setError('');
            }}
          />
        </label>
        {duplicate && <p role="alert">That year already exists. Open it from the year menu to edit.</p>}
        <label>
          Starting point
          <select
            disabled={busy}
            value={method}
            onChange={(e) => {
              setMethod(e.target.value);
              setError('');
            }}
          >
            <option value="copy">Copy the {source.year} calendar</option>
            <option value="annual">Choose events from Annual Planner{preview ? ' (preview)' : ''}</option>
            <option value="blank">Start with a blank calendar</option>
          </select>
        </label>
        {method === 'copy' && (
          <>
            <label>
              How to suggest dates
              <select value={String(weekdays)} onChange={(e) => setWeekdays(e.target.value === 'true')}>
                <option value="true">Closest matching weekday in the same month</option>
                <option value="false">Same month and day</option>
              </select>
            </label>
            <p>
              Copy dates and notes. Easter Sunday and the first Sunday of Advent adjust automatically.
              Planning meetings and schedule rows stay in {source.year}.
            </p>
          </>
        )}
        {method === 'annual' && (
          <>
            <p>
              Use the first active date or milestone for each event. Level 1 events start as Domino dates. Key
              dates group under the next Domino, or the last one of the year.
            </p>
            {choices && (
              <div className="choices">
                {choices.map((item, index) => (
                  <label key={item.id}>
                    <span>
                      {item.title}
                      <small>
                        {item.start} · Level {item.level}
                      </small>
                    </span>
                    <select
                      value={item.kind}
                      onChange={(e) =>
                        setChoices(
                          choices.map((c, i) => (i === index ? { ...item, kind: e.target.value } : c)),
                        )
                      }
                    >
                      <option value="domino">Domino</option>
                      <option value="key">Key date</option>
                      <option value="omit">Skip</option>
                    </select>
                  </label>
                ))}
              </div>
            )}
            <label className="check">
              <input type="checkbox" checked={schedule} onChange={(e) => setSchedule(e.target.checked)} />{' '}
              Include planning schedules for selected events
            </label>
            <p>This makes an independent copy. Private event notes stay in Annual Planner.</p>
          </>
        )}
        {method === 'blank' && (
          <p>Add your first Domino date, then the key dates and notes that support it.</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy || duplicate}>
            {busy ? 'Loading…' : method === 'annual' && !choices ? 'Choose events' : 'Create draft'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
