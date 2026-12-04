import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Scoreboard from './Scoreboard.jsx';
import Reporting from './Reporting.jsx';
import {
  centralToday,
  exampleClient,
  getAuth,
  preview,
  privateHistory,
  staffClient,
  standalone,
} from './client.mjs';
import { isReportingDate } from '../../functions/reporting/model.js';
import './workspace.css';

function currentPage() {
  if (standalone)
    return location.hash === '#reporting' ? 'reporting' : 'scoreboard';
  return location.pathname.startsWith('/reporting') &&
    !location.pathname.endsWith('.html')
    ? 'reporting'
    : 'scoreboard';
}
function initialDate() {
  const requested = new URLSearchParams(location.search).get('date');
  return isReportingDate(requested)
    ? requested
    : preview
      ? '2026-12-04'
      : centralToday();
}
function Brand() {
  return (
    <div className="rp-brand">
      <img
        className="rp-brand-symbol"
        src={document.querySelector('link[rel="icon"]')?.href}
        alt=""
      />
      <span>
        CrossPointe <strong>Central</strong>
      </span>
    </div>
  );
}
function Login() {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    if (preview) return;
    let active = true;
    let off;
    getAuth()
      .then((auth) => {
        if (!active) return;
        off = auth.onAuthStateChanged(
          (user) => {
            if (active) setState({ auth, user });
          },
          (e) => {
            if (active) setState({ error: e.message });
          },
        );
      })
      .catch((e) => {
        if (active) setState({ error: e.message });
      });
    return () => {
      active = false;
      off?.();
    };
  }, []);
  const [demo] = useState(() => (preview ? exampleClient() : null));
  const live = React.useMemo(
    () => (state.user ? staffClient(state.user) : null),
    [state.user],
  );
  if (demo || live)
    return (
      <Workspace
        key={state.user?.uid || 'example'}
        client={demo || live}
        auth={state.auth}
      />
    );
  return (
    <div className="rp-auth">
      <Brand />
      <h1>Staff workspace</h1>
      <p role="status">
        {state.error ||
          (state.loading
            ? 'Connecting to Central…'
            : 'Sign in with your Central staff account.')}
      </p>
      {state.auth && (
        <button
          className="reporting-primary"
          onClick={async () => {
            try {
              await state.auth.signInWithPopup(
                new window.firebase.auth.GoogleAuthProvider(),
              );
            } catch (e) {
              setState({ ...state, error: e.message });
            }
          }}
        >
          Sign in with Google
        </button>
      )}
      {state.error && !state.auth && (
        <button onClick={() => location.reload()}>Retry</button>
      )}
    </div>
  );
}

function Workspace({ client, auth }) {
  const [page, setPage] = useState(currentPage);
  const [date, setDate] = useState(initialDate);
  const [snapshot, setSnapshot] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const year = date.slice(0, 4);
  const withPreviousYear = page === 'scoreboard';
  const version = useRef(0);
  const currentRequestKey = useRef('');
  const spillover = withPreviousYear && date.slice(5, 7) === '01';
  const requestKey = [year, withPreviousYear, spillover].join('/');
  currentRequestKey.current = requestKey;
  const load = useCallback(async () => {
    const id = ++version.current;
    setLoading(true);
    setLoadError('');
    try {
      const [result, extra, boundary] = await Promise.all([
        client.load(year),
        withPreviousYear ? client.load(String(Number(year) - 1)) : null,
        spillover ? client.load(String(Number(year) - 2)) : null,
      ]);
      if (version.current !== id || currentRequestKey.current !== requestKey)
        return;
      setSnapshot({
        ...result,
        year,
        requestKey,
        previous: [
          ...(boundary?.observations || []),
          ...(extra?.observations || []),
        ],
      });
    } catch (e) {
      if (version.current === id && currentRequestKey.current === requestKey) {
        if (e.status === 401 || e.status === 403) setSnapshot(null);
        setLoadError(e.message);
      }
      throw e;
    } finally {
      if (version.current === id && currentRequestKey.current === requestKey)
        setLoading(false);
    }
  }, [client, year, withPreviousYear, spillover, requestKey]);
  useEffect(() => {
    load().catch(() => {});
    return () => {
      version.current++;
    };
  }, [load]);
  useEffect(() => {
    const back = () => setPage(currentPage());
    window.addEventListener('popstate', back);
    window.addEventListener('hashchange', back);
    return () => {
      window.removeEventListener('popstate', back);
      window.removeEventListener('hashchange', back);
    };
  }, []);
  useEffect(() => {
    document.title =
      (page === 'scoreboard' ? 'Central Scoreboard' : 'Central Reporting') +
      ' · CrossPointe';
  }, [page]);
  function changePage(next) {
    const url = new URL(location.href);
    if (standalone) {
      setPage(next);
      location.hash = next;
      return;
    } else {
      url.pathname = '/' + next;
      url.searchParams.set('date', date);
    }
    history.pushState({}, '', url);
    setPage(next);
  }
  function changeDate(value) {
    if (isReportingDate(value)) setDate(value);
  }
  const reloadRef = useRef(load);
  reloadRef.current = load;
  async function write(action) {
    let response;
    try {
      response = await client.write(action);
    } catch (error) {
      if (
        error.status === 409 ||
        error.status === 401 ||
        error.status === 403
      ) {
        await reloadRef.current().catch(() => {});
      }
      throw error;
    }
    // A confirmed write remains successful even if the subsequent read fails.
    await reloadRef.current().catch(() => {});
    return response;
  }
  const data = snapshot?.requestKey === requestKey ? snapshot : null;
  const access = data?.access;
  const allowed =
    page === 'scoreboard' ? access?.scoreboardView : access?.reportingView;
  const title =
    page === 'scoreboard' ? 'Central Scoreboard' : 'Central Reporting';
  return (
    <div className="rp-shell">
      <header className="rp-bar">
        <div className="rp-bar-inner">
          <Brand />
          <div className="rp-bar-right">
            {preview ? (
              <span>Local preview</span>
            ) : (
              <>
                <a href="/admin">Admin home</a>
                <button onClick={() => auth.signOut()}>Sign out</button>
              </>
            )}
          </div>
        </div>
      </header>
      <main className="rp-main">
        <nav className="rp-switch" aria-label="Staff workspace">
          {(!access || access.scoreboardView) && (
            <button
              aria-current={page === 'scoreboard' ? 'page' : undefined}
              onClick={() => changePage('scoreboard')}
            >
              Scoreboard
            </button>
          )}
          {(!access || access.reportingView) && (
            <button
              aria-current={page === 'reporting' ? 'page' : undefined}
              onClick={() => changePage('reporting')}
            >
              Reporting
            </button>
          )}
        </nav>
        <div className="rp-title">
          <div>
            <h1>{title}</h1>
            {preview && (
              <p>
                {privateHistory
                  ? 'Historical church reports · Edits last for this session.'
                  : 'Illustrative practice data'}
              </p>
            )}
          </div>
          <label>
            As of
            <input
              type="date"
              value={date}
              onChange={(e) => changeDate(e.target.value)}
              aria-label="As of date"
            />
          </label>
        </div>
        {privateHistory && (
          <details className="rp-history-sources">
            <summary>Historical coverage</summary>
            <p>
              {privateHistory.coverage[year] ||
                'No historical records in this archive for the selected year.'}
            </p>
            {privateHistory.sources?.[year]?.length > 0 && (
              <ul className="rp-history-links">
                {privateHistory.sources[year].map((ref) => (
                  <li key={ref.url}>
                    <a href={ref.url} target="_blank" rel="noreferrer">
                      {ref.title}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <label>
              Reporting year{' '}
              <select
                value={year}
                onChange={(event) => {
                  const next = event.target.value + date.slice(4);
                  changeDate(
                    isReportingDate(next)
                      ? next
                      : event.target.value + '-02-28',
                  );
                }}
              >
                {[...new Set([...Object.keys(privateHistory.coverage), year])]
                  .sort()
                  .reverse()
                  .map((y) => (
                    <option key={y}>{y}</option>
                  ))}
              </select>
            </label>
          </details>
        )}
        {loadError && (
          <div className="rp-panel rp-load-error" role="alert">
            <p>{loadError}</p>
            <button onClick={() => load().catch(() => {})}>Try again</button>
          </div>
        )}
        {!loadError && !data && (!snapshot || page !== 'reporting') && (
          <p role="status">Loading reports…</p>
        )}
        {data && !allowed && (
          <p className="rp-panel">
            Ask a Central administrator for access to this workspace.
          </p>
        )}
        {page === 'scoreboard' && snapshot?.access.scoreboardView && (
          <div hidden={!data || !!loadError}>
            <Scoreboard
              metrics={snapshot.metrics}
              observations={[...snapshot.previous, ...snapshot.observations]}
              selectedDate={date}
              today={centralToday()}
              onDateChange={changeDate}
              access={snapshot.access}
            />
          </div>
        )}
        {page === 'reporting' && snapshot?.access.reportingView && (
          <Reporting
            metrics={snapshot.metrics}
            observations={data?.observations || []}
            access={snapshot.access}
            selectedDate={date}
            loadedYear={data?.year || ''}
            ready={!!data && !loading && !loadError}
            onDateChange={changeDate}
            onWrite={write}
            onSave={(entries) => {
              if (!data || loading || loadError)
                throw Error('Wait for the selected year to load.');
              return write({ action: 'save', entries });
            }}
          />
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById('reporting-root')).render(<Login />);
