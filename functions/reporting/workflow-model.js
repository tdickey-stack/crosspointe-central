/* eslint-disable require-jsdoc */

export const workflowOutcomes = {
  completed: {label: "Completions", field: "completed_at",
    stages: ["completed"]},
  removed: {label: "Exits (removed cards)", field: "removed_at",
    stages: ["removed"]},
  entered: {label: "Entries", field: "created_at",
    stages: ["ready", "snoozed", "completed", "removed"]},
};

export function validWorkflowId(id) {
  return typeof id === "string" && /^[1-9]\d{0,19}$/.test(id);
}

export function workflowMetricName(workflow, outcome) {
  const suffix = " · " + workflowOutcomes[outcome].label;
  return workflow.name.slice(0, 80 - suffix.length).trimEnd() + suffix;
}
