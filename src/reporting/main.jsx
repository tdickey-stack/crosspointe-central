import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Scoreboard from './Scoreboard.jsx';
import { readTikTokCallback } from './tiktok.mjs';
import Reporting from './Reporting.jsx';
import WeekNavigator from './WeekNavigator.jsx';
import {
  readWorkspaceRoute,
  workspaceUrl,
  yearsToLoad,
} from './workspace-route.mjs';
import {
  centralToday,
  exampleClient,
  exampleToday,
  getAuth,
  preview,
  privateHistory,
  staffClient,
  standalone,
} from './client.mjs';
import { boardKey, isFinanceMetric, isReportingDate } from '../../functions/reporting/model.js';
import './workspace.css';
import './history.css';
import './engagement.css';
import './keywords.css';

let tiktokCallback = readTikTokCallback(window);
function takeTikTokCallback() {
  const result = tiktokCallback;
  tiktokCallback = undefined;
  return result;
}

function workspaceToday() {
  return preview ? exampleToday : centralToday();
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
  const today = workspaceToday();
  const [{ page, date }, setRoute] = useState(() =>
    readWorkspaceRoute(new URL(location.href), standalone, today),
  );
  const [snapshot, setSnapshot] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const year = date.slice(0, 4);
  const version = useRef(0);
  const currentRequestKey = useRef('');
  const requestKey = yearsToLoad(page, date, today).join('/');
  currentRequestKey.current = requestKey;
  const load = useCallback(async () => {
    const id = ++version.current;
    setLoading(true);
    setLoadError('');
    try {
      const [result, ...earlierYears] = await Promise.all(
        requestKey.split('/').map((requestedYear) => client.load(requestedYear)),
      );
      if (version.current !== id || currentRequestKey.current !== requestKey)
        return;
      setSnapshot({
        ...result,
        year,
        requestKey,
        engagement: [result, ...earlierYears].flatMap((report) => report.engagement ?? []),
        services: [result, ...earlierYears].flatMap((report) => report.services ?? []),
        previous: earlierYears.flatMap((priorYear) => priorYear.observations),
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
  }, [client, year, requestKey]);
  useEffect(() => {
    load().catch(() => {});
    return () => {
      version.current++;
    };
  }, [load]);
  useEffect(() => {
    const back = () => {
      setRoute(readWorkspaceRoute(new URL(location.href), standalone, workspaceToday()));
    };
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
  function navigate(nextPage, nextDate) {
    if (!isReportingDate(nextDate) || (page === nextPage && date === nextDate))
      return;
    const next = { page: nextPage, date: nextDate };
    const url = workspaceUrl(new URL(location.href), next, standalone);
    if (standalone) {
      location.hash = url.hash;
    } else {
      history.pushState({}, '', url);
    }
    setRoute(next);
  }
  function changePage(nextPage) {
    navigate(nextPage, date);
  }
  function changeDate(nextDate) {
    navigate(page, nextDate);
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
    if (action.action === 'workflowOptions') return response;
    if (response.board) {
      const saved = response.board;
      setSnapshot((current) => {
        if (!current) return current;
        const boards = current.boardConfigs || [];
        const prior = boards.find(({ label }) => boardKey(label) === boardKey(saved.label));
        if (prior?.revision > saved.revision) return current;
        return { ...current, boardConfigs: [...boards.filter((board) => board !== prior), saved] };
      });
      reloadRef.current().catch(() => {});
    } else if (response.metric) {
      // The POST returns the committed definition. Apply it to every board
      // immediately, even when a comparison year is slow or unavailable.
      const saved = response.metric;
      setSnapshot((current) => {
        if (!current) return current;
        const existing = current.metrics.find(({ id }) => id === saved.id);
        if (existing && existing.revision > saved.revision) return current;
        const metrics = existing
          ? current.metrics.map((metric) => metric.id === saved.id ? saved : metric)
          : [...current.metrics, saved];
        return { ...current, metrics: metrics.filter((metric) => current.access.finance || !isFinanceMetric(metric)) };
      });
      reloadRef.current().catch(() => {});
    } else {
      await reloadRef.current().catch(() => {});
    }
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
          <WeekNavigator
            selectedDate={date}
            today={today}
            onDateChange={changeDate}
          />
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
            <p>{loadError}{data && page === 'scoreboard' && ' Showing the last loaded scoreboard.'}</p>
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
          <div hidden={!data}>
            <Scoreboard
              metrics={snapshot.metrics}
              engagement={snapshot.engagement}
              services={snapshot.services}
              observations={[...snapshot.previous, ...snapshot.observations]}
              selectedDate={date}
              today={today}
              onWrite={write}
              boardConfigs={snapshot.boardConfigs}
              creativeSources={snapshot.creativeSources}
              tiktokAdmin={location.origin === 'https://central.crosspointe.tv' && snapshot.tiktokAdmin}
              tiktok={client.tiktok}
              takeTikTokCallback={tiktokCallback ? takeTikTokCallback : undefined}
              loadKeywords={data && !loadError ? client.loadKeywords : undefined}
              access={snapshot.access}
            />
          </div>
        )}
        {page === 'reporting' && snapshot?.access.reportingView && (
          <Reporting
            today={today}
            metrics={snapshot.metrics}
            boardConfigs={snapshot.boardConfigs}
            observations={data?.observations || []}
            engagement={data?.engagement || []}
            services={data?.services || []}
            loadKeywords={data && !loadError ? client.loadKeywords : undefined}
            historyObservations={data ? [...data.previous, ...data.observations] : []}
            access={snapshot.access}
            loadError={loadError}
            onOpenScoreboard={
              snapshot.access.scoreboardView
                ? (cutoff) => navigate('scoreboard', cutoff)
                : undefined
            }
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
