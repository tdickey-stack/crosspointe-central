import { boardKey, STEWARDSHIP_BOARD } from '../../functions/reporting/model.js';
import { workflowMetricName, workflowOutcomes } from '../../functions/reporting/workflow-model.js';

export const exampleWorkflows = [
  { id: '101', name: 'First Visit Follow-Up (example)' },
  { id: '102', name: 'Volunteer Orientation (example)' },
];

export function previewWorkflowTracking(request, metrics) {
  if (request.action === 'workflowTrackingEnabled') {
    const metric = metrics.find((m) => m.id === request.metricId);
    if (!metric?.workflowTracking || metric.revision !== request.expectedRevision)
      throw Object.assign(Error('This measure changed. Refresh and try again.'), { status: 409 });
    metric.workflowTracking.enabled = request.enabled;
    metric.revision++;
    return { metric };
  }
  const workflow = exampleWorkflows.find(({ id }) => id === request.workflowId);
  const ministry = request.ministry?.trim();
  if (!ministry || boardKey(ministry) === boardKey(STEWARDSHIP_BOARD) ||
    !workflow || !Object.hasOwn(workflowOutcomes, request.outcome)) throw Error('Choose a workflow, outcome and nonfinancial scoreboard.');
  const name = workflowMetricName(workflow, request.outcome);
  if (metrics.some((m) => boardKey(m.ministry) === boardKey(ministry) && m.name === name))
    throw Error('This ministry already has a measure with that name.');
  const metric = { id: 'custom-' + crypto.randomUUID(), name, ministry, unit: 'count', cadence: 'weekly',
    featured: true, boards: [ministry], revision: 1,
    workflowTracking: { workflowId: workflow.id, workflowName: workflow.name, outcome: request.outcome, enabled: true } };
  metrics.push(metric);
  return { metric };
}
