import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { dateKey, createId } from '../annual-planner/domain.js';
import { validateCalendar } from '../../functions/domino/calendar.js';
import { editSnapshot, applyEdit, travelHistory } from './history.js';
import { createDraftSaver } from './autosave.js';
import { SEED } from '../../functions/domino/seed.js';
import { sorted, dominoes, focusFor, newEntry, openingYear } from './domain.js';
import { connect, signIn, request, preview } from './store.js';
import { Dialog, EditDialog, Maker, HistoryDialog } from './dialogs.jsx';
import './domino.css';

const icons = {
  history: 'M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l3 2',
  undo: 'M9 4 3 10l6 6M3 10h11a6 6 0 0 1 0 12',
  redo: 'M15 4l6 6-6 6M21 10H10a6 6 0 0 0 0 12',
  pen: 'M14 5l5 5M4 20l4-1L21 6a2 2 0 0 0-3-3L5 16z',
  print: 'M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 11.5h1',
  down: 'M12 4v16m-7-7 7 7 7-7',
  up: 'M12 20V4m-7 7 7-7 7 7',
  plus: 'M12 5v14M5 12h14',
};
function Icon({ name }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  );
}
function format(date, long = false, year = false) {
  return new Date(date).toLocaleDateString('en-US', {
    month: long ? 'long' : 'short',
    day: 'numeric',
    year: year ? 'numeric' : undefined,
    timeZone: 'UTC',
  });
}
function range({ start, end }, year) {
  const outside = !start.startsWith(year + '-') || (end && !end.startsWith(year + '-'));
  const first = format(start, false, outside);
  if (!end || start === end) return first;
  if (!outside && start.slice(0, 7) === end.slice(0, 7)) return first + '–' + Number(end.slice(8));
  return first + ' – ' + format(end, false, outside);
}
function Spotlight({ calendar, today }) {
  const { next, days, final, ongoing } = focusFor(calendar, today);
  if (!final) return null;
  return (
    <section className="spotlight" aria-live="polite">
      <div>
        <div className="eyebrow">
          {next ? (days ? 'Next Domino' : 'Today’s Domino') : 'Final Domino of ' + calendar.year}
        </div>
        <h2>{(next || final).title}</h2>
        <span>{format((next || final).start, true, true)}</span>
        {ongoing.map((e) => (
          <small key={e.id}>
            {e.title} continues through {format(e.end, true)}.
          </small>
        ))}
      </div>
      {next && (
        <div className="counter">
          <strong>{days || 'Today'}</strong>
          {days > 0 && (
            <span>
              {days === 1 ? 'day' : 'days'} <br />
              away
            </span>
          )}
        </div>
      )}
    </section>
  );
}

function Calendar({ calendar, today, edit, open }) {
  const dates = dominoes(calendar);
  const entry = (initial) => open({ initial });
  const pencil = (item, planning = false) => (
    <button
      className="icon"
      aria-label={'Edit ' + item.title}
      title={'Edit ' + item.title}
      onClick={() => open({ initial: item, planning })}
    >
      <Icon name="pen" />
    </button>
  );
  return (
    <>
      <Spotlight calendar={calendar} today={today} />
      {!dates.length && (
        <div className="empty">
          <h2>Start with your first Domino date</h2>
          <p>Add a major event, then group its key dates and staff notes underneath.</p>
        </div>
      )}
      {dates.length > 0 && (
        <div className="labels eyebrow">
          <span>Domino dates · {dates.length}</span>
          <span>Key dates &amp; staff notes</span>
        </div>
      )}
      {dates.map((d) => {
        const children = sorted(calendar.entries.filter((e) => e.parentId === d.id));
        return (
          <article key={d.id} data-date={d.start}>
            <div className="goal">
              <div className="date">{range(d, calendar.year)}</div>
              <h2>{d.title}</h2>
              {d.notes && <p>{d.notes}</p>}
              {edit && (
                <div className="date-actions">
                  <button className="link" onClick={() => entry(d)} aria-label={'Edit ' + d.title}>
                    <Icon name="pen" />
                    Edit date
                  </button>
                  {dates.length > 1 && (
                    <button
                      className="link"
                      onClick={() => open({ initial: d, demote: true })}
                      aria-label={'Demote ' + d.title + ' to key date'}
                      title="Demote to key date"
                    >
                      <Icon name="down" />
                      Demote
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="keys">
              {children.map((item) => (
                <div key={item.id} className={'key ' + item.kind}>
                  <b>{item.kind === 'note' ? 'Admin note' : range(item, calendar.year)}</b>
                  <div>
                    {item.kind === 'admin' && <small className="eyebrow">Admin key date</small>}
                    {item.title}
                    {item.notes && <p>{item.notes}</p>}
                  </div>
                  {edit && (
                    <div className="tools">
                      {item.kind !== 'note' && (
                        <button
                          className="link promote"
                          aria-label={'Promote ' + item.title + ' to Domino date'}
                          title="Promote to Domino date"
                          onClick={() => open({ initial: item, promote: true })}
                        >
                          <Icon name="up" />
                          Promote
                        </button>
                      )}
                      {pencil(item)}
                    </div>
                  )}
                </div>
              ))}
              {edit && (
                <button className="link" onClick={() => entry(newEntry('key', d.id))}>
                  <Icon name="plus" />
                  Add key date or note
                </button>
              )}
              {!children.length && !edit && <p>No key dates yet</p>}
            </div>
          </article>
        );
      })}
      {edit && (
        <button className="add" onClick={() => entry(newEntry('domino'))}>
          <Icon name="plus" />
          Add Domino date
        </button>
      )}
      {(calendar.schedule.length > 0 || edit) && (
        <details>
          <summary>
            Full planning schedule <span>{calendar.schedule.length} items</span>
          </summary>
          {edit && (
            <button
              className="link"
              onClick={() =>
                open({
                  planning: true,
                  initial: { id: createId('row'), event: '', title: '', start: '', end: '', entryId: '' },
                })
              }
            >
              <Icon name="plus" />
              Add planning item
            </button>
          )}
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Event</th>
                <th>Scheduled item</th>
                {edit && <th>Edit</th>}
              </tr>
            </thead>
            <tbody>
              {sorted(calendar.schedule).map((row) => (
                <tr key={row.id}>
                  <td>{range(row, calendar.year)}</td>
                  <td>{row.event}</td>
                  <td>{row.title}</td>
                  {edit && <td>{pencil(row, true)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {calendar === SEED && (
        <footer>
          All dates tentative as of December 2, 2026. &nbsp;•&nbsp; CrossPointe Central 2027 Annual Plan
        </footer>
      )}
    </>
  );
}

function withSeed(years) {
  const records = Object.fromEntries(years.map((y) => [y.year, y]));
  const original = records[SEED.year];
  if (!original?.published) records[SEED.year] = { ...original, year: SEED.year, published: SEED };
  for (const record of Object.values(records)) {
    const calendar = record.draft || record.published;
    if (calendar && !record.snapshot) {
      records[record.year] = { ...record, snapshot: editSnapshot(calendar, record.history) };
    }
  }
  return records;
}
function defaultYear(records, draftKey) {
  const requested = Number(new URLSearchParams(location.search).get('year'));
  let lastDraft;
  if (draftKey) {
    try {
      lastDraft = Number(localStorage.getItem(draftKey));
    } catch {
      // Storage is optional. The workspace still has the available drafts.
    }
  }
  return openingYear(records, Number(dateKey().slice(0, 4)), { requested, lastDraft, canEdit: !!draftKey });
}

function rememberDraft(key, year) {
  try {
    localStorage.setItem(key, String(year));
  } catch {
    // A blocked preference must not prevent a shared draft from saving.
  }
}

function showYearInUrl(year) {
  if (location.protocol === 'file:') return;
  const url = new URL(location.href);
  url.searchParams.set('year', year);
  history.replaceState(null, '', url);
}

function App({ session }) {
  const { user, canEdit, canPublish, warning } = session;
  const [records, setRecords] = useState(() => withSeed(session.years));
  const draftKey = canEdit && user?.uid ? 'central-domino-last-draft:' + user.uid : null;
  const [year, select] = useState(() => defaultYear(records, draftKey));
  const [editor, setEditor] = useState(() =>
    canEdit && records[year].draft ? records[year].snapshot : null,
  );
  const draft = editor?.calendar;
  const [dialog, open] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const saver = useRef(null);
  const [today, setToday] = useState(() => dateKey());
  const [message, setMessage] = useState('');
  const record = records[year];
  const years = Object.values(records).filter((r) => r.published || r.draft);
  const calendar = draft || record.published;
  // Edits are immutable. Restoring the saved object also clears the unsaved warning.
  const dirty = !!editor && editor !== record?.snapshot;
  const editing = !!draft;
  const unsaved = dirty || saving;
  const conflict = saveError?.status === 409;
  const saveStatus = conflict
    ? 'Out of date'
    : saving
      ? 'Saving…'
      : dirty
        ? saveError
          ? 'Not saved'
          : 'Saving soon…'
        : record?.draft
          ? 'Saved'
          : 'Autosave on';
  const close = () => open(null);

  useEffect(() => {
    if (editing && draftKey && record?.draft) rememberDraft(draftKey, year);
  }, [editing, draftKey, year, record?.draft]);

  // Keep the writer for this editing session as revisions change. In
  // particular, a save finishing must not replace a newer draft or dialog.
  useEffect(() => {
    if (!editing) return;
    const onHide = () => {
      if (document.hidden) saver.current?.flushIfScheduled();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      saver.current?.cancel();
      saver.current = null;
    };
  }, [editing, year, user]);
  useEffect(() => {
    if (!editor) return;
    saver.current ??= createDraftSaver({
      saved: record?.snapshot,
      revision: record?.revision || 0,
      write: async ({ calendar, history }, revision) => {
        validateCalendar(calendar, year);
        const result = await request(user, { action: 'save', year, revision, calendar, history });
        return result.record;
      },
      onSaving() {
        setSaving(true);
        setSaveError(null);
      },
      onSaved(updated, snapshot) {
        setRecords((current) => ({
          ...current,
          [year]: {
            ...current[year],
            year,
            revision: updated.revision,
            draft: snapshot.calendar,
            history: snapshot.history,
            activity: updated.activity,
            versions: updated.versions,
            namedVersions: updated.namedVersions,
            snapshot,
          },
        }));
        setSaving(false);
        showYearInUrl(year);
      },
      onError(error) {
        setSaving(false);
        setSaveError(error);
      },
    });
    saver.current.schedule(editor, { automatic: !saveError });
  }, [editor, record, user, year, saveError]);
  useEffect(() => {
    if (!saveError || saveError.discard || conflict || !dirty || busy) return;
    const reconnect = () => saver.current?.flush();
    window.addEventListener('online', reconnect);
    return () => window.removeEventListener('online', reconnect);
  }, [saveError, conflict, dirty, busy]);

  const apply = (next, followup = null) => {
    open(followup);
    setEditor(applyEdit(editor, next));
    setError('');
    setMessage('');
  };
  const travel = useCallback(
    (redo) => {
      if (!editor || busy || dialog) return;
      setEditor(travelHistory(editor, redo));
      setError('');
      setMessage('');
    },
    [editor, busy, dialog],
  );

  useEffect(() => {
    if (!draft || busy || dialog) return;
    const onKey = (e) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || !(e.metaKey || e.ctrlKey)) return;
      if (e.target.closest?.('input, textarea, [contenteditable]')) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && !(e.ctrlKey && key === 'y' && !e.shiftKey)) return;
      e.preventDefault();
      travel(e.shiftKey || key === 'y');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, busy, dialog, travel]);

  useEffect(() => {
    const refresh = () => setToday(dateKey());
    const timer = setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  useEffect(() => {
    document.title = year + ' Domino Calendar · CrossPointe Central';
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    if (unsaved || dialog?.initial) window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved, year, dialog]);
  async function switchTo(target, mode = 'auto') {
    if (unsaved) {
      if (saveError) {
        if (!confirm('Your latest changes have not been saved. Leave without them?')) return;
      } else {
        setBusy(true);
        const saved = await saver.current.flush();
        setBusy(false);
        if (!saved) return;
      }
    }
    setSaveError(null);
    const next = records[target];
    select(target);
    const resume = canEdit && mode !== 'published' && (next.draft || mode === 'edit');
    setEditor(resume ? next.snapshot : null);
    setError('');
    setMessage('');
    showYearInUrl(target);
    window.scrollTo(0, 0);
  }
  function restored(updated) {
    // The restore was committed by the server. Restart the writer at its
    // revision without scheduling a duplicate save.
    saver.current.cancel();
    saver.current = null;
    const next = withSeed([...Object.values(records).filter((r) => r.year !== year), updated]);
    setRecords(next);
    setEditor(next[year].snapshot);
    setMessage('Draft restored');
    setError('');
    setSaveError(null);
    close();
  }
  async function save(action) {
    // Publish and discard supersede a queued save, and never race an active one.
    if (saving) return;
    saver.current.pause();
    setBusy(true);
    setError('');
    close();
    try {
      if (action !== 'discard') validateCalendar(draft, year, action === 'publish');
      const { record: updated } = await request(user, {
        action,
        year,
        revision: record?.revision || 0,
        calendar: action === 'discard' ? undefined : draft,
      });
      const next = withSeed([...Object.values(records).filter((r) => r.year !== year), updated]);
      setRecords(next);
      setEditor(null);
      setSaveError(null);
      const target = next[year].published || next[year].draft ? year : defaultYear(next);
      select(target);
      showYearInUrl(target);
      setMessage(
        action === 'publish'
          ? preview
            ? 'Published in this browser only.'
            : 'Calendar published.'
          : 'Draft discarded.',
      );
    } catch (e) {
      // A failed discard must never turn into a background save of the edits
      // the editor just asked to remove.
      if (e.status === 409 || (action === 'discard' && dirty)) {
        setSaveError({ status: e.status, discard: action === 'discard' });
      } else {
        if (!saveError) saver.current?.schedule(editor);
        setError(e.message);
        window.scrollTo(0, 0);
      }
    } finally {
      setBusy(false);
    }
  }
  function discard() {
    if (
      !confirm(
        'Discard the ' +
          year +
          ' draft, including all saved changes and named versions? Published dates will stay the same.',
      )
    )
      return;
    if (record?.draft) return save('discard');
    saver.current.cancel();
    setSaveError(null);
    setEditor(null);
    setError('');
    setMessage('');
    if (!record?.published) {
      const target = defaultYear(records);
      select(target);
      showYearInUrl(target);
    }
  }
  return (
    <main className={draft ? 'editing' : ''}>
      <header>
        <a href={preview ? undefined : '/'}>
          <img src="/favicon.svg" width="31" height="31" alt="" />
          CrossPointe <span>Central</span>
        </a>
        <nav>
          {preview && <small>Local preview</small>}
          {user === null && (
            <button className="link" onClick={() => signIn().catch((e) => setError(e.message))}>
              Staff sign in
            </button>
          )}
          <button
            className="icon"
            title="Print calendar"
            aria-label="Print calendar"
            onClick={() => window.print()}
          >
            <Icon name="print" />
          </button>
        </nav>
      </header>
      {warning && <p role="alert">{warning}</p>}
      <div className="heading">
        <div>
          <div className="eyebrow">Staff planning</div>
          <h1>Domino Calendar</h1>
        </div>
        <div className="controls">
          <select
            aria-label="Calendar year"
            disabled={busy}
            value={year}
            onChange={(e) => switchTo(Number(e.target.value))}
          >
            {years.map((r) => (
              <option key={r.year} value={r.year}>
                {r.year}
                {!r.published ? ' · Draft' : ''}
              </option>
            ))}
            {!record?.published && !record?.draft && <option value={year}>{year} · Draft</option>}
          </select>
          <strong className="print-year">{year}</strong>
          {!draft && canEdit && (
            <>
              <button onClick={() => open('maker')}>
                <Icon name="plus" />
                New year
              </button>
              <button className="primary" onClick={() => switchTo(year, 'edit')}>
                <Icon name="pen" />
                {record.draft ? 'Resume draft' : 'Edit calendar'}
              </button>
            </>
          )}
        </div>
      </div>
      {draft && (
        <div className="bar">
          <div className="bar-status">
            <b>Draft</b> <span role="status">{message && !unsaved ? message : saveStatus}</span>
          </div>
          <button
            aria-label="Undo"
            title="Undo last edit (⌘Z or Ctrl+Z)"
            aria-keyshortcuts="Meta+Z Control+Z"
            disabled={busy || !editor.history.undo.length}
            onClick={() => travel(false)}
          >
            <Icon name="undo" />
            <span>Undo</span>
          </button>
          <button
            aria-label="Redo"
            title="Redo last edit (⇧⌘Z or Ctrl+Y)"
            aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z Control+Y"
            disabled={busy || !editor.history.redo.length}
            onClick={() => travel(true)}
          >
            <Icon name="redo" />
            <span>Redo</span>
          </button>
          <button aria-label="History" title="Draft history" disabled={busy} onClick={() => open('history')}>
            <Icon name="history" />
            <span>History</span>
          </button>
          <button
            className="link"
            disabled={busy}
            onClick={() => switchTo(record?.published ? year : defaultYear(records), 'published')}
          >
            Exit
          </button>
          <div className="bar-actions">
            <button
              aria-label="Domino date"
              disabled={busy}
              onClick={() => open({ initial: newEntry('domino') })}
            >
              <Icon name="plus" />
              <span>
                Domino<span className="date-word"> date</span>
              </span>
            </button>
            <button
              aria-label="Add key date"
              disabled={busy || !dominoes(draft).length}
              onClick={() => open({ initial: newEntry('key') })}
            >
              <Icon name="plus" />
              <span>
                Key<span className="date-word"> date</span>
              </span>
            </button>
            <button disabled={busy || saving || !dirty || conflict} onClick={() => saver.current.flush()}>
              {saveError && dirty && !conflict && !saveError.discard ? 'Retry save' : 'Save draft'}
            </button>
            {canPublish && (
              <button
                disabled={busy || conflict || !dominoes(draft).length}
                className="primary"
                onClick={() => open('publish')}
              >
                Publish
              </button>
            )}
          </div>
          {!canPublish && <small>An editor can publish this draft.</small>}
          {saveError && (dirty || conflict) && (
            <p role="alert" className="save-error">
              {conflict
                ? 'This calendar changed elsewhere. Copy your unsaved edits before reloading to see the latest draft.'
                : saveError.discard
                  ? 'Discard failed. Autosave is paused. Try discarding again or choose Save draft to keep these edits.'
                  : 'Autosave paused. Your edits are still here. Try saving again when you’re connected.'}
            </p>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {message && !draft && <p role="status">{message}</p>}
      <div inert={busy || undefined}>
        <Calendar key={year} calendar={calendar} today={today} edit={!!draft} open={open} />
        {draft && (
          <button className="link danger" disabled={saving || conflict} onClick={discard}>
            Discard draft
          </button>
        )}
      </div>
      {dialog === 'maker' && (
        <Maker
          source={calendar}
          taken={years.map((r) => r.year)}
          user={user}
          close={close}
          create={(next) => {
            select(next.year);
            apply(next);
            window.scrollTo(0, 0);
          }}
        />
      )}
      {dialog?.initial && (
        <EditDialog key={dialog.initial.id} {...dialog} calendar={calendar} close={close} apply={apply} />
      )}
      {dialog === 'history' && (
        <HistoryDialog
          restored={restored}
          onNames={(namedVersions) =>
            setRecords((current) => ({
              ...current,
              [year]: { ...current[year], namedVersions },
            }))
          }
          user={user}
          year={year}
          record={record}
          close={close}
          pending={unsaved}
          failed={!!saveError}
        />
      )}
      {dialog === 'publish' && (
        <Dialog title={'Publish ' + year + ' calendar?'} close={close}>
          <p>
            {preview
              ? 'This preview saves only in this browser. On Central, anyone with the link would see'
              : 'Anyone with the Domino Calendar link will see'}{' '}
            all {draft.entries.length} entries, including admin notes, and {draft.schedule.length} planning
            items. Check dates and remove any private information before publishing. Publishing clears draft
            history, including named versions.
          </p>
          <div className="actions">
            <button onClick={close}>Cancel</button>
            <button className="primary" disabled={saving || conflict} onClick={() => save('publish')}>
              Publish calendar
            </button>
          </div>
        </Dialog>
      )}
    </main>
  );
}

const root = createRoot(document.getElementById('root'));
let version = 0;
function show(session) {
  root.render(<App key={version} session={session} />);
}
const published = request().catch(() => ({
  years: [],
  warning: 'Could not load shared dates. Showing the original 2027 plan. Reload to retry.',
}));
published.then((data) => {
  if (!version) show(data);
});
connect(async (user) => {
  const current = ++version;
  if (current > 1) root.render(<main>Checking Central access…</main>);
  let data;
  try {
    const workspace = user && (await request(user, { action: 'workspace' }));
    data = workspace ? { ...workspace, canEdit: true } : current === 1 ? await published : await request();
  } catch (e) {
    data = { ...(await published), warning: 'Could not open the editing workspace. ' + e.message };
  }
  if (current === version) show({ ...data, user });
}).catch(async (e) => show({ ...(await published), warning: e.message }));
