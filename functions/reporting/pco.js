/* eslint-disable require-jsdoc */

import {readWorkflowOption, readWorkflowStage} from "./workflow-source.js";
import {workflowOutcomes} from "./workflow-model.js";
import {createReportingStore} from "./store.js";
import {isReportingDate} from "./model.js";

const planningCenterOrigin = "https://api.planningcenteronline.com";
const pageSize = "100";
const maxPages = 100;
const defaultLookbackWeeks = 3;
const maxLookbackWeeks = 8;
const isoTimestamp =
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
const churchDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function localWeekStart(instant) {
  const parts = churchDate.formatToParts(instant);
  const {year, month, day} = Object.fromEntries(parts.map(({type, value}) =>
    [type, value]));
  const sunday = new Date(`${year}-${month}-${day}T00:00:00Z`);
  sunday.setUTCDate(sunday.getUTCDate() - sunday.getUTCDay());
  return sunday;
}

function previousWeeks(currentSunday, lookbackWeeks) {
  const counts = new Map();
  const sunday = new Date(currentSunday);
  for (let week = 0; week < lookbackWeeks; week++) {
    sunday.setUTCDate(sunday.getUTCDate() - 7);
    counts.set(sunday.toISOString().slice(0, 10), 0);
  }
  return counts;
}

function nextPageUrl(next, current) {
  if (next == null) return null;
  const href = typeof next === "string" ? next : next.href;
  const invalidLink = "Planning Center returned an invalid workflow page link.";
  if (!href || typeof href !== "string") throw new Error(invalidLink);
  let url;
  try {
    url = new URL(href, current);
  } catch {
    throw new Error(invalidLink);
  }
  const offsets = url.searchParams.getAll("offset");
  const offset = Number(offsets[0]);
  const pageSizes = url.searchParams.getAll("per_page");
  const sameEndpoint = url.origin === planningCenterOrigin &&
    url.pathname === current.pathname && !url.username && !url.password &&
    !url.hash;
  if (!sameEndpoint ||
      [...url.searchParams.keys()].some((key) =>
        key !== "per_page" && key !== "offset") ||
      pageSizes.length > 1 || (pageSizes.length && pageSizes[0] !== pageSize) ||
      offsets.length !== 1 || !/^\d+$/.test(offsets[0]) ||
      !Number.isSafeInteger(offset) ||
      offset <= Number(current.searchParams.get("offset"))) {
    throw new Error(invalidLink);
  }
  url.searchParams.set("per_page", pageSize);
  return url;
}

function cardDate(card, field = "completed_at") {
  if (card?.type !== "WorkflowCard" ||
      typeof card.id !== "string" || !card.id ||
      card.attributes?.[field] === undefined) {
    throw new Error("Planning Center returned an invalid workflow card.");
  }
  const timestamp = card.attributes[field];
  if (timestamp === null) return null;
  if (typeof timestamp !== "string" || !isoTimestamp.test(timestamp) ||
      !isReportingDate(timestamp.slice(0, 10)) ||
      !Number.isFinite(Date.parse(timestamp))) {
    throw new Error("Planning Center returned an invalid workflow event time.");
  }
  return new Date(timestamp);
}

async function countCompletions(fetchPage, workflowId, counts) {
  const cardsPath = `/people/v2/workflows/${workflowId}/cards`;
  let url = new URL(cardsPath, planningCenterOrigin);
  url.searchParams.set("per_page", pageSize);
  const completedCards = new Map();

  for (let pageIndex = 0; url && pageIndex < maxPages; pageIndex++) {
    let page;
    try {
      page = await fetchPage(url.href);
    } catch (error) {
      // The shared HTTP helper includes the response body in thrown errors.
      const status = Number.isInteger(error?.status) ?
        ` (${error.status})` : "";
      throw new Error(`Planning Center workflow request failed${status}.`);
    }
    if (!Array.isArray(page?.data)) {
      throw new Error("Planning Center returned an invalid workflow page.");
    }
    for (const card of page.data) {
      const completed = cardDate(card);
      if (!completed) continue;
      const weekStart = localWeekStart(completed).toISOString().slice(0, 10);
      if (completedCards.has(card.id)) {
        if (completedCards.get(card.id) !== weekStart) {
          throw new Error("A Planning Center card changed weeks during sync.");
        }
        continue;
      }
      completedCards.set(card.id, weekStart);
      if (counts.has(weekStart)) {
        counts.set(weekStart, counts.get(weekStart) + 1);
      }
    }
    url = nextPageUrl(page.links?.next, url);
  }
  if (url) throw new Error("Planning Center workflow exceeded the page limit.");
}

export async function syncWorkflowReporting({firestore, fetchPage, workflowId,
  metricId, now = new Date(), lookbackWeeks} = {}) {
  const workflow = String(workflowId ?? "").trim();
  const metric = String(metricId ?? "").trim();
  if (!workflow && !metric) return {status: "disabled"};
  if (!workflow || !metric) {
    throw new Error("Set both REPORTING_PCO_WORKFLOW_ID and " +
      "REPORTING_PCO_METRIC_ID to enable the workflow sync.");
  }
  if (!/^[1-9]\d*$/.test(workflow)) {
    throw new Error("REPORTING_PCO_WORKFLOW_ID must be a positive numeric ID.");
  }
  const weekCount = lookbackCount(lookbackWeeks);

  const counts = previousWeeks(localWeekStart(now), weekCount);
  const store = createReportingStore(firestore);
  await store.requireSyncMetric(metric);
  await countCompletions(fetchPage, workflow, counts);

  const weeksSynced = [];
  for (const [date, value] of counts) {
    const status = await store.saveSyncedObservation({
      metricId: metric,
      date,
      value,
      source: "Planning Center",
      sourceKey: `pco-workflow:${workflow}`,
      actorUid: "system:reporting-pco",
    });
    weeksSynced.push({date, status});
  }
  return {status: "synced", weeks: weeksSynced};
}

function lookbackCount(lookbackWeeks) {
  const weeks = String(lookbackWeeks ?? "").trim() || defaultLookbackWeeks;
  const weekCount = Number(weeks);
  if (!/^\d+$/.test(weeks) || weekCount < 1 || weekCount > maxLookbackWeeks) {
    throw new Error("REPORTING_PCO_LOOKBACK_WEEKS must be 1 to 8.");
  }
  return weekCount;
}

async function syncConfiguredWorkflow({store, fetchPage, workflowId, metrics,
  now, lookbackWeeks}) {
  // Some inaccessible child collections can appear empty. Confirm the parent.
  await readWorkflowOption(fetchPage, workflowId);
  const outcomes = new Map();
  const sunday = localWeekStart(now);
  for (const {workflowTracking: {outcome}} of metrics) {
    if (!Object.hasOwn(workflowOutcomes, outcome)) {
      throw new Error("Unknown Planning Center workflow outcome.");
    }
    const counts = previousWeeks(sunday, lookbackCount(lookbackWeeks));
    counts.set(sunday.toISOString().slice(0, 10), 0);
    outcomes.set(outcome, {...workflowOutcomes[outcome], counts,
      seen: new Set()});
  }
  const stages = new Set([...outcomes.values()].flatMap((o) => o.stages));
  for (const stage of stages) {
    const counters = [...outcomes.values()].filter((o) =>
      o.stages.includes(stage));
    const fields = counters.map((o) => o.field);
    const cards = readWorkflowStage(fetchPage, workflowId, stage, fields);
    for await (const card of cards) {
      for (const counter of counters) {
        const date = cardDate(card, counter.field);
        if (!date || counter.seen.has(card.id)) {
          throw new Error("Workflow card records changed during collection.");
        }
        counter.seen.add(card.id);
        const week = localWeekStart(date).toISOString().slice(0, 10);
        if (counter.counts.has(week) && date <= now) {
          counter.counts.set(week, counter.counts.get(week) + 1);
        }
      }
    }
  }
  // Only a complete source read can publish a count, including zero.
  for (const {id, workflowTracking} of metrics) {
    const {outcome} = workflowTracking;
    for (const [date, value] of outcomes.get(outcome).counts) {
      await store.saveSyncedObservation({metricId: id, date, value,
        source: "Planning Center", actorUid: "system:reporting-pco",
        sourceKey: "pco-workflow:" + workflowId + ":" + outcome,
        workflowTracking});
    }
  }
}

export async function syncReportingWorkflows(options) {
  const store = createReportingStore(options.firestore);
  const metrics = await store.trackedWorkflowMetrics();
  const byWorkflow = new Map();
  for (const metric of metrics) {
    const id = metric.workflowTracking.workflowId;
    if (!byWorkflow.has(id)) byWorkflow.set(id, []);
    byWorkflow.get(id).push(metric);
  }
  const failed = [];
  let pilot;
  try {
    pilot = await syncWorkflowReporting(options);
  } catch (error) {
    failed.push(error);
  }
  for (const [workflowId, definitions] of byWorkflow) {
    try {
      await syncConfiguredWorkflow({...options, store, workflowId,
        now: options.now || new Date(), metrics: definitions});
    } catch (error) {
      failed.push(error);
    }
  }
  if (failed.length) {
    throw new Error(failed.length + " workflow sync(s) failed.",
        {cause: failed[0]});
  }
  return {trackedMeasures: metrics.length, pilot: pilot.status};
}
