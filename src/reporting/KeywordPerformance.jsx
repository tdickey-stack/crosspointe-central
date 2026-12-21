import React, { useEffect, useState } from 'react';
import { monthLabel } from './comparisons.mjs';

const channels = [['sms', 'SMS'], ['facebook', 'Facebook'], ['instagram', 'Instagram']];
const numbers = new Intl.NumberFormat('en-US');
const known = (value) => Number.isSafeInteger(value) && value >= 0;
const count = (value) => known(value) ? numbers.format(value) : '—';

function KeywordRow({ name, figures }) {
  return (
    <tr>
      <th scope="row">{name}</th>
      {channels.map(([key]) => {
        const { uses, unique } = figures[key] ?? {};
        return <td key={key}>
          <strong>{count(uses)} {uses === 1 ? 'use' : 'uses'}</strong>
          <small>{count(unique)} unique</small>
        </td>;
      })}
    </tr>
  );
}

function KeywordResults({ data }) {
  const [expanded, setExpanded] = useState(false);
  const { channels: totals, rows, partial } = data;
  const empty = !partial && !rows.length && channels.every(([key]) => totals[key]?.uses === 0);
  return (
    <>
      {partial && <p className="rp-keyword-warning" role="status">Some keyword data is missing. Counts may be incomplete.</p>}
      <table aria-label="Keyword uses by channel">
        <thead>
          <tr>
            <th scope="col">Keyword</th>
            {channels.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}
          </tr>
        </thead>
        <tbody>
          <KeywordRow name="All keywords" figures={totals} />
          {expanded && rows.map((row) => <KeywordRow key={row.keyword} name={row.keyword} figures={row} />)}
        </tbody>
      </table>
      <div className="rp-keyword-footer">
        {rows.length > 0 ? (
          <button className="rp-history-action" type="button" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Hide breakdown' : 'By keyword (' + rows.length + ')'}
          </button>
        ) : <span>{empty ? 'No uses recorded this month.' : 'No keyword breakdown available.'}</span>}
        <span>Unique senders are counted separately on each channel. A dash means unavailable.</span>
      </div>
    </>
  );
}

export default function KeywordPerformance({ end, loadKeywords }) {
  const start = end.slice(0, 8) + '01';
  const [attempt, retry] = useState(0);
  const [{ data, error }, setResult] = useState({});
  useEffect(() => {
    let current = true;
    loadKeywords({ start, end }).then(
      (result) => { if (current) setResult({ data: result }); },
      (reason) => {
        if (!current) return;
        const message = reason?.status === 403 ? 'This account cannot view keyword data.'
          : reason?.status === 401 ? 'Sign in again to view keyword data.'
          : 'Keyword data could not be loaded.';
        setResult({ error: message });
      },
    );
    return () => { current = false; };
  }, [start, end, loadKeywords, attempt]);

  return (
    <section className="rp-panel rp-keywords" aria-label="Keyword performance">
      <div className="rp-keyword-header">
        <h3>Keyword performance</h3>
        <time dateTime={end}>{monthLabel(end)}</time>
        {data?.canManageKeywords === true && (
          <a className="rp-history-action" target="_blank" rel="noreferrer" href={'/keyword-manager?' + new URLSearchParams({ tab: 'analytics', start, end })}>
            Open Keyword Manager
          </a>
        )}
      </div>
      {data ? <KeywordResults data={data} /> : (
        <p role="status">{error || 'Loading keyword data…'}
          {error && <button type="button" className="rp-history-action" onClick={() => {
            setResult({});
            retry(attempt + 1);
          }}>Try again</button>}
        </p>
      )}
    </section>
  );
}
