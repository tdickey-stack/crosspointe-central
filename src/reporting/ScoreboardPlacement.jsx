import React, { useState } from 'react';
import { boardKey, featuredOnBoard, WHOLE_CHURCH_BOARD } from '../../functions/reporting/model.js';

export function FeatureChoices({ ministry, choices, onChange }) {
  const sameBoard = boardKey(ministry) === boardKey(WHOLE_CHURCH_BOARD);
  return (
    <div className="rp-feature-choices">
      {!sameBoard && <label className="rp-check">
        <input type="checkbox" checked={choices.ministry}
          onChange={(e) => onChange({ ...choices, ministry: e.target.checked })} />
        Feature on {ministry || 'ministry'} scoreboard
      </label>}
      <label className="rp-check">
        <input type="checkbox" checked={choices.church} onChange={(e) => onChange({
          ...choices, church: e.target.checked, ...(sameBoard ? { ministry: e.target.checked } : {}),
        })} />
        Feature on Whole Church scoreboard
      </label>
    </div>
  );
}

export function choicesFor(metric) {
  return { ministry: !!featuredOnBoard(metric, metric.ministry), church: !!featuredOnBoard(metric, WHOLE_CHURCH_BOARD) };
}

export default function ScoreboardPlacement({ metric, onWrite }) {
  const [draft, setDraft] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saved = choicesFor(metric);
  const choices = draft?.choices ?? saved;
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onWrite({ action: 'features', metricId: metric.id, expectedRevision: draft.revision, ...choices });
      setDraft(null);
      setMessage('Scoreboard placement saved.');
    } catch (err) {
      if (err.status === 409) setDraft(null);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="scoreboard-card scoreboard-placement" onSubmit={save}>
      <fieldset disabled={busy}>
        <legend>Scoreboard placement</legend>
        <FeatureChoices ministry={metric.ministry} choices={choices} onChange={(next) => {
          setMessage('');
          setError('');
          setDraft({ choices: next, revision: draft?.revision ?? metric.revision ?? 0 });
        }} />
        <button className="reporting-primary" disabled={busy || (saved.ministry === choices.ministry && saved.church === choices.church)}>
          {busy ? 'Saving…' : 'Save placement'}
        </button>
      </fieldset>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="rp-error">{error}</p>}
    </form>
  );
}
