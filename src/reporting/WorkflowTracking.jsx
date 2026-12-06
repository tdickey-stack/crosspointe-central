import React, { useState } from 'react';
import { boardKey, isFinanceMetric, STEWARDSHIP_BOARD, WHOLE_CHURCH_BOARD } from '../../functions/reporting/model.js';
import { workflowOutcomes } from '../../functions/reporting/workflow-model.js';
import './workflows.css';

export default function WorkflowTracking({ metrics = [], access, onWrite, ministry = WHOLE_CHURCH_BOARD }) {
  const [options, setOptions] = useState(null);
  const [workflowId, setWorkflowId] = useState('');
  const [outcome, setOutcome] = useState('completed');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  if (!access?.manage || !onWrite) return null;
  const tracked = metrics.filter((metric) => metric.workflowTracking && boardKey(metric.ministry) === boardKey(ministry));
  const exists = tracked.some(({ workflowTracking: item }) => item.workflowId === workflowId && item.outcome === outcome);
  const finance = boardKey(ministry) === boardKey(STEWARDSHIP_BOARD);

  async function perform(task) {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      await task();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function chooseWorkflow() {
    const result = await onWrite({ action: 'workflowOptions' });
    setOptions(result.workflows);
    setWorkflowId(result.workflows[0]?.id || '');
  }
  async function addMeasure() {
    const { metric } = await onWrite({ action: 'workflowTracking', ministry, workflowId, outcome });
    setMessage(metric.name + ' added. Counts refresh daily at 6:15 a.m. Chicago time.');
  }
  async function toggle(metric) {
    const enabled = !metric.workflowTracking.enabled;
    await onWrite({ action: 'workflowTrackingEnabled', metricId: metric.id, expectedRevision: metric.revision, enabled });
    setMessage(enabled ? 'Daily tracking resumed.' : 'Daily tracking paused. Previous counts are available in history.');
  }
  return <section className="rp-workflows" aria-label="Workflow tracking">
    {tracked.length > 0 && <ul className="rp-tracked-workflows">{tracked.map((metric) =>
      <li key={metric.id}>
        <span>{metric.name}<small>{isFinanceMetric(metric) ? 'Collection paused for Stewardship placement' : metric.workflowTracking.enabled ? 'Tracking daily' : 'Paused'}</small></span>
        <button type="button" disabled={busy || isFinanceMetric(metric)} onClick={() => perform(() => toggle(metric))}>
          {metric.workflowTracking.enabled ? 'Pause' : 'Resume'}<span className="rp-workflow-sr"> {metric.name}</span>
        </button>
      </li>)}</ul>}
    {finance ? <p>Choose a nonfinancial scoreboard to add workflow counts.</p> : options === null ?
      <button type="button" className="reporting-primary" disabled={busy} onClick={() => perform(chooseWorkflow)}>
        {busy ? 'Loading…' : 'Choose a workflow'}
      </button> : options.length === 0 ? <p>No active workflows are available to the connected Planning Center account.</p> :
      <form onSubmit={(e) => { e.preventDefault(); perform(addMeasure); }}>
        <label>People workflow<select value={workflowId} disabled={busy} onChange={(e) => { setWorkflowId(e.target.value); setMessage(''); }}>
          {options.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Weekly count<select value={outcome} disabled={busy} onChange={(e) => { setOutcome(e.target.value); setMessage(''); }}>
          {Object.entries(workflowOutcomes).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
        </select></label>
        <button className="reporting-primary" type="submit" disabled={busy || exists}>
          {exists ? 'Already on scoreboard' : 'Add to scoreboard'}
        </button>
        <p>Each workflow card counts once for the selected outcome in its Sunday–Saturday reporting week. {outcome === 'removed' && 'Restoring a removed card can revise an earlier exit count.'}</p>
      </form>}
    {error && <p role="alert" className="rp-error">{error}</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
