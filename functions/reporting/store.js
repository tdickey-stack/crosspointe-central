/* eslint-disable require-jsdoc */

import {createHash} from "node:crypto";
import {
  boardKey,
  BUILTIN_METRICS,
  MAX_SAVE_ENTRIES,
  STEWARDSHIP_BOARD,
  canFeatureMetric,
  canonicalMetricLabels,
  featuredOnBoard,
  WHOLE_CHURCH_BOARD,
  canonicalReportingTag,
  deriveReportingObservations,
  isFinanceMetric,
  isMetricDate,
  isMetricValue,
  isReportingDate,
  planningCenterSource,
  reportingMetricAliases,
  studentDays,
  volunteerAttendance,
} from "./model.js";

import {observationDetails, serviceChange} from "./report-details.js";
import {boardLabel, boardModules, canEditBoard, validBoardItems,
  visibleBoard} from "./board-model.js";
import {workflowOutcomes, workflowMetricName} from "./workflow-model.js";
import {currentReportingDate} from "./calendar.js";
import {isCreativeMetricId} from "./creative-model.js";

const creativeSources = {
  sheet: {label: "Communications KPI Tracker"},
  ga4: {label: "Google Analytics 4", prefixes: ["web-", "central-"]},
  youtube: {label: "YouTube Analytics", prefixes: ["yt-"]},
  facebook: {label: "Facebook Insights", prefixes: ["fb-"]},
  instagram: {label: "Instagram Insights", prefixes: ["ig-"]},
  tiktok: {label: "TikTok Accounts Insights", prefixes: ["tiktok-"]},
  clearstream: {label: "Clearstream", prefixes: ["sms-"]},
};

const metricsCollection = "centralReportingMetrics";
const observationsCollection = "centralReportingObservations";
const builtinMetrics = new Map(BUILTIN_METRICS.map((metric) =>
  [metric.id, {...metric, revision: 0}]));
const builtinBoardNames = new Map(BUILTIN_METRICS.flatMap((metric) =>
  metric.boards.map((board) => [foldLabel(board), board])));
const metricIdPattern = /^[a-z][a-z0-9-]{0,79}$/;
const scopeKeyPattern = /^[a-f0-9]{64}$/;

export class ReportingError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function invalid(message) {
  return new ReportingError(400, "reporting-invalid", message);
}

function financeForbidden() {
  return new ReportingError(403, "reporting-finance-required",
      "Stewardship editing access is required to save these metrics.");
}

function foldLabel(value) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function validateLabel(value, label, limit = 80) {
  const normalized = typeof value === "string" &&
    !/\p{Cc}/u.test(value) ?
    value.normalize("NFKC").trim().replace(/\s+/g, " ") : "";
  if (!normalized || normalized.length > limit) {
    throw invalid(label + " must contain 1–" + limit + " characters.");
  }
  return normalized;
}

function validatePlacement(input) {
  if (!input || typeof input.featured !== "boolean" ||
      !Array.isArray(input.boards) || input.boards.length > 12) {
    throw invalid("Choose featured status and up to 12 scoreboard boards.");
  }
  const boards = new Map();
  for (const board of input.boards) {
    const label = canonicalReportingTag(validateLabel(board, "Board name"));
    const key = foldLabel(label);
    if (!boards.has(key)) boards.set(key, builtinBoardNames.get(key) || label);
  }
  const flags = input.scoreboardFeatures;
  if (flags !== undefined && (!flags || typeof flags.ministry !== "boolean" ||
      typeof flags.church !== "boolean")) {
    throw invalid("Choose both scoreboard placements.");
  }
  const placement = {featured: input.featured, boards: [...boards.values()]};
  if (flags) {
    placement.scoreboardFeatures = {
      ministry: flags.ministry, church: flags.church,
    };
  }
  return placement;
}

function metricIdentity(ministry, name) {
  return JSON.stringify([foldLabel(ministry), foldLabel(name)]);
}

function customMetricId(ministry, name) {
  const digest = createHash("sha256")
      .update(metricIdentity(ministry, name)).digest("hex");
  return "custom-" + digest.slice(0, 32);
}

function validateCustomMetric(input) {
  if (!input || !["weekly", "monthly", "annual"].includes(input.cadence) ||
      !["count", "currency", "percent"].includes(input.unit)) {
    throw invalid("Choose a reporting cadence and unit for the metric.");
  }
  const metric = {
    name: validateLabel(input.name, "Metric name"),
    ministry: canonicalReportingTag(
        validateLabel(input.ministry, "Ministry name"),
    ),
    unit: input.unit,
    cadence: input.cadence,
    ...validatePlacement({featured: false, boards: [], ...input}),
    revision: 1,
  };
  return {id: customMetricId(metric.ministry, metric.name), ...metric};
}

function validateMetricId(value) {
  if (typeof value !== "string" || !metricIdPattern.test(value)) {
    throw invalid("Choose a valid metric.");
  }
  return value;
}

function validateRevision(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw invalid("An expected revision is required.");
  }
  return value;
}

function validateEntries(entries) {
  if (!Array.isArray(entries) || entries.length < 1 ||
      entries.length > MAX_SAVE_ENTRIES) {
    throw invalid("Submit between 1 and " + MAX_SAVE_ENTRIES +
      " observations at a time.");
  }
  const unique = new Set();
  return entries.map((input) => {
    if (!input || !isReportingDate(input.date)) {
      throw invalid("Each observation needs a valid calendar date.");
    }
    const metricId = validateMetricId(input.metricId);
    const key = metricId + "_" + input.date;
    if (unique.has(key)) {
      throw invalid("Each metric and date must appear once in a save.");
    }
    unique.add(key);
    return {
      key,
      metricId,
      date: input.date,
      value: input.value,
      note: input.note,
      special: input.special,
      source: validateLabel(input.source, "Source", 240),
      expectedRevision: validateRevision(input.expectedRevision),
    };
  });
}

function readMetric(id, snapshot) {
  const stored = snapshot && snapshot.data();
  const builtin = builtinMetrics.get(id);
  if (!stored) return builtin;
  const {name, ministry, cadence, unit, featured, boards, revision,
    scoreboardFeatures} = {...builtin, ...stored};
  return canonicalMetricLabels({
    id, name, ministry, cadence, unit, featured, boards, revision,
    ...(scoreboardFeatures ? {scoreboardFeatures} : {}),
    ...(builtin && builtin.derived ? {derived: true} : {}),
    ...(builtin?.description ? {description: builtin.description} : {}),
    ...(stored.workflowTracking ?
      {workflowTracking: stored.workflowTracking} : {}),
    ...(stored.finance === true ? {finance: true} : {}),
  });
}

function readObservation(snapshot) {
  const data = snapshot.data();
  const {metricId, date, value, source, revision, scopeKey} = data;
  return {metricId, date, value, source, revision,
    ...observationDetails(data),
    ...(data.attendanceScopeKey ?
      {attendanceScopeKey: data.attendanceScopeKey} : {}),
    ...(scopeKey ? {scopeKey} : {})};
}

function validateMeasurement(entry, metric, access) {
  if (!metric || metric.derived) {
    throw invalid("Choose an editable metric for " + entry.date + ".");
  }
  if (isFinanceMetric(metric) && !access.financeEdit) {
    throw financeForbidden();
  }
  if (!isMetricDate(metric, entry.date)) {
    const required = isCreativeMetricId(metric.id) ?
      "the last day of the reporting month" :
        studentDays.get(metric.id) === 3 ? "a Wednesday" : "a Sunday";
    throw invalid(metric.name + " must be entered for " + required + ".");
  }
  if (!isMetricValue(metric, entry.value)) {
    throw invalid("Enter a valid " + metric.unit + " for " + metric.name +
      " on " + entry.date + ".");
  }
}

function writeObservation(transaction, ref, entry, revision, metadata) {
  const next = {
    metricId: entry.metricId,
    date: entry.date,
    value: entry.value,
    source: entry.source,
    revision: revision + 1,
    ...metadata,
  };
  transaction.set(ref, next);
  transaction.create(ref.collection("history").doc(String(next.revision)),
      next);
}

function validateSyncMetric(metric) {
  if (!metric || !metric.id.startsWith("custom-") || metric.derived ||
      metric.cadence !== "weekly" || metric.unit !== "count" ||
      isFinanceMetric(metric)) {
    throw new ReportingError(400, "reporting-sync-metric-invalid",
        "Choose an existing nonfinancial weekly count metric for the sync.");
  }
  return metric;
}

export function createReportingStore(firestore, today = currentReportingDate) {
  const metrics = firestore.collection(metricsCollection);
  const observations = firestore.collection(observationsCollection);

  const boards = firestore.collection("centralReportingBoards");
  const services = firestore.collection("centralReportingServices");

  async function saveService(input, actor, getWriteAccess) {
    const service = serviceChange(input, invalid);
    const ref = services.doc(service.id);
    return firestore.runTransaction(async (transaction) => {
      await getWriteAccess(transaction);
      const previous = (await transaction.get(ref)).data();
      if (previous?.removed ||
          (previous?.revision ?? 0) !== input.expectedRevision) {
        throw new ReportingError(409, "reporting-service-conflict",
            "This service changed. Review the latest report and try again.");
      }
      const saved = {...service, updatedByUid: actor.uid,
        updatedAt: new Date()};
      transaction.set(ref, saved);
      transaction.create(ref.collection("history").doc(String(saved.revision)),
          saved);
      return service;
    });
  }

  function metricCatalog(definitions) {
    const catalog = new Map(builtinMetrics);
    for (const doc of definitions.docs) {
      catalog.set(doc.id, readMetric(doc.id, doc));
    }
    return [...catalog.values()];
  }

  function boardExists(key, catalog) {
    return key === boardKey(WHOLE_CHURCH_BOARD) || catalog.some((metric) =>
      [metric.ministry, ...metric.boards].some((name) =>
        boardKey(name) === key));
  }

  async function writeBoard(input, actor, getAccess) {
    const label = boardLabel(input.label);
    if (!label) throw invalid("Enter a scoreboard name of 1–80 characters.");
    const key = boardKey(label);
    const ref = boards.doc(createHash("sha256").update(key).digest("hex"));
    const creating = input.action === "boardCreate";
    return firestore.runTransaction(async (tx) => {
      const access = await getAccess(tx);
      if (!canEditBoard(access, label) || (creating && !access.manage)) {
        throw new ReportingError(403, "reporting-board-access",
            "Permission to edit this scoreboard is required.");
      }
      const current = (await tx.get(ref)).data();
      const catalog = metricCatalog(await tx.get(metrics));
      const visible = catalog.filter((m) =>
        access.finance || !isFinanceMetric(m));
      const revision = current?.revision || 0;
      let items = current?.items || [];
      if (creating) {
        if (current || boardExists(key, catalog)) {
          throw new ReportingError(409, "reporting-board-exists",
              "A scoreboard with that name already exists.");
        }
      } else {
        if (!current?.explicit && !boardExists(key, visible)) {
          throw invalid("Choose an existing scoreboard.");
        }
        if (validateRevision(input.expectedRevision) !== revision) {
          throw new ReportingError(409, "reporting-board-conflict",
              "This layout changed. Reload the saved layout before editing.");
        }
        const accepted = boardModules(label, visible);
        if (!validBoardItems(input.items, accepted)) {
          throw invalid("Select valid positions for featured modules.");
        }
        const editable = access.financeEdit ? visible :
          visible.filter((m) => !isFinanceMetric(m));
        const writable = boardModules(label, editable);
        const next = input.items.map(({id, x, y, w, h}) => ({id, x, y, w, h}));
        if (next.some((cell) => !writable.has(cell.id))) {
          throw new ReportingError(403, "reporting-board-finance",
              "Stewardship editing access is required for these modules.");
        }
        const active = boardModules(label, catalog);
        const edited = new Set(next.map(({id}) => id));
        items = [...next, ...items.filter(({id}) =>
          !edited.has(id) && active.has(id))];
      }
      const board = {label: current?.label || label, revision: revision + 1,
        explicit: current?.explicit || creating, items};
      tx.set(ref, {...board, updatedAt: new Date(), updatedByUid: actor.uid});
      return visibleBoard(board, visible);
    });
  }

  async function list(year, access) {
    if (typeof year !== "string" || !/^[1-9]\d{3}$/.test(year)) {
      throw invalid("Choose a four-digit reporting year.");
    }
    const forYear = (collection) => collection
        .where("date", ">=", year + "-01-01")
        .where("date", "<=", year + "-12-31");
    const engagement = firestore.collection("centralReportingEngagement");
    const [definitions, data, serviceDocs, boardDocs, engagementDocs] =
      await firestore.runTransaction(
          async (transaction) => [
            await transaction.get(metrics),
            await transaction.get(forYear(observations)),
            await transaction.get(forYear(services)),
            await transaction.get(boards),
            await transaction.get(forYear(engagement)),
          ],
          {readOnly: true},
      );
    const visible = metricCatalog(definitions).filter((metric) =>
      access.finance || !isFinanceMetric(metric));
    const boardConfigs = boardDocs.docs.map((doc) => doc.data())
        .filter(({label, explicit}) => (access.finance ||
          boardKey(label) !== boardKey(STEWARDSHIP_BOARD)) &&
          (explicit || boardExists(boardKey(label), visible)))
        .map((board) => visibleBoard(board, visible));
    const visibleIds = new Set(visible.map((metric) => metric.id));
    const derivedIds = new Set(visible.filter((metric) =>
      metric.derived).map((metric) => metric.id));
    const rows = data.docs.map(readObservation).filter((row) =>
      row.value !== null && visibleIds.has(row.metricId) &&
      !derivedIds.has(row.metricId));
    rows.push(...deriveReportingObservations(rows).filter((row) =>
      visibleIds.has(row.metricId)));
    rows.sort((left, right) => left.date.localeCompare(right.date) ||
      left.metricId.localeCompare(right.metricId));
    const pilot = process.env.REPORTING_PCO_WORKFLOW_ID &&
      process.env.REPORTING_PCO_METRIC_ID?.trim();
    const labeled = pilot ? visible.map((metric) =>
      metric.id === pilot && metric.id.startsWith("custom-") &&
      metric.unit === "count" && metric.cadence === "weekly" &&
      !isFinanceMetric(metric) ? {...metric, planningCenterPilot: true} :
        metric) : visible;
    const reportedServices = serviceDocs.docs.map((doc) => {
      const {id, revision, name, date, time, attendance, note} = doc.data();
      return {id, revision, name, date, time, attendance, note};
    });
    return {metrics: labeled, observations: rows, access, boardConfigs,
      services: reportedServices,
      engagement: engagementDocs.docs.map((doc) => doc.data())};
  }

  async function save(entries, actor, getWriteAccess) {
    const changes = validateEntries(entries);
    const openMonth = today().slice(0, 7);
    if (changes.some(({metricId, date}) => isCreativeMetricId(metricId) &&
        date.slice(0, 7) >= openMonth)) {
      throw invalid("Choose a completed calendar month for Creative figures.");
    }
    const metricIds = [...new Set(changes.map((entry) => entry.metricId))];
    const metricRefs = metricIds.map((id) => metrics.doc(id));
    const rowRefs = changes.map((entry) => observations.doc(entry.key));

    return firestore.runTransaction(async (transaction) => {
      const access = await getWriteAccess(transaction);
      const snapshots = await transaction.getAll(...metricRefs, ...rowRefs);
      const definitions = new Map(metricIds.map((id, index) =>
        [id, readMetric(id, snapshots[index])]));
      const counts = {added: 0, changed: 0, skipped: 0};
      const updatedAt = new Date();
      changes.forEach((entry, index) => {
        validateMeasurement(entry, definitions.get(entry.metricId), access);
        const previous = snapshots[metricIds.length + index].data();
        const revision = previous ? previous.revision : 0;
        const details = observationDetails(entry, previous, invalid);
        const sameValue = previous?.value === entry.value;
        if (sameValue && details.note === previous.note &&
            details.special === previous.special) {
          counts.skipped++;
          return;
        }
        // A withdrawn automatic reading appears as an empty cell to editors.
        if (entry.expectedRevision !== revision &&
            !(previous?.value === null && entry.expectedRevision === 0)) {
          throw new ReportingError(409, "reporting-observation-conflict",
              "A value changed after you loaded it. Refresh and try again.",
              {metricId: entry.metricId, date: entry.date, revision});
        }
        writeObservation(transaction, rowRefs[index], entry, revision, {
          updatedAt,
          updatedByUid: actor.uid,
          ...details,
          // Annotating a synced figure must leave the collector in charge.
          ...(sameValue ? {source: previous.source} : {}),
          ...(sameValue && previous.sourceKey ?
            {sourceKey: previous.sourceKey} : {}),
          ...(previous?.scopeKey ? {scopeKey: previous.scopeKey} : {}),
          ...(previous?.attendanceScopeKey ?
            {attendanceScopeKey: previous.attendanceScopeKey} : {}),
        });
        if (previous) counts.changed++;
        else counts.added++;
      });
      return counts;
    });
  }

  async function createMetric(input, actor, getManageAccess, workflowTracking) {
    const definition = validateCustomMetric(input);
    const ref = metrics.doc(definition.id);
    const finance = isFinanceMetric(definition);
    return firestore.runTransaction(async (transaction) => {
      const access = await getManageAccess(transaction);
      if (finance && !access.financeEdit) throw financeForbidden();
      const ids = [definition.id];
      if (definition.ministry === STEWARDSHIP_BOARD) {
        // A metric created before the rename retains its original document ID.
        ids.push(customMetricId("Finance", definition.name));
      }
      const snapshots = await transaction.getAll(
          ...ids.map((id) => metrics.doc(id)),
      );
      const existing = snapshots.map((snapshot, index) =>
        readMetric(ids[index], snapshot)).find(Boolean);
      if (existing && isFinanceMetric(existing) && !access.financeEdit) {
        throw financeForbidden();
      }
      const identity = metricIdentity(definition.ministry, definition.name);
      if (existing || BUILTIN_METRICS.some((builtin) =>
        [builtin.name, ...reportingMetricAliases(builtin)].some((name) =>
          metricIdentity(builtin.ministry, name) === identity))) {
        throw new ReportingError(409, "reporting-metric-exists",
            "A metric with this name already exists in this ministry.");
      }
      if (workflowTracking && finance) {
        throw invalid("Choose a nonfinancial scoreboard for workflow counts.");
      }
      const metric = {...definition,
        ...(workflowTracking ? {workflowTracking} : {}),
        ...(finance ? {finance: true} : {})};
      const updatedAt = new Date();
      transaction.create(ref, {...metric, createdAt: updatedAt,
        createdByUid: actor.uid, updatedAt, updatedByUid: actor.uid});
      return metric;
    });
  }

  async function createWorkflowMetric(input, workflow, actor, getManageAccess) {
    if (!Object.hasOwn(workflowOutcomes, input.outcome)) {
      throw invalid("Choose a workflow outcome.");
    }
    const workflowTracking = {workflowId: workflow.id,
      workflowName: workflow.name, outcome: input.outcome, enabled: true};
    return createMetric({
      name: workflowMetricName(workflow, input.outcome),
      ministry: input.ministry,
      cadence: "weekly", unit: "count", featured: true,
      boards: [input.ministry],
    }, actor, getManageAccess, workflowTracking);
  }

  async function setWorkflowEnabled(input, actor, getManageAccess) {
    const metricId = validateMetricId(input.metricId);
    const revision = validateRevision(input.expectedRevision);
    if (typeof input.enabled !== "boolean") {
      throw invalid("Choose tracking status.");
    }
    const ref = metrics.doc(metricId);
    return firestore.runTransaction(async (transaction) => {
      const access = await getManageAccess(transaction);
      const metric = readMetric(metricId, await transaction.get(ref));
      if (!metric?.workflowTracking) {
        throw invalid("Choose a tracked workflow measure.");
      }
      if (isFinanceMetric(metric) && !access.financeEdit) {
        throw financeForbidden();
      }
      if (metric.workflowTracking.enabled === input.enabled) return metric;
      if (revision !== metric.revision) {
        throw new ReportingError(409, "reporting-metric-conflict",
            "This measure changed. Refresh and try again.");
      }
      const workflowTracking = {...metric.workflowTracking,
        enabled: input.enabled};
      const next = {...metric, workflowTracking, revision: revision + 1};
      transaction.set(ref, {workflowTracking, revision: next.revision,
        updatedByUid: actor.uid, updatedAt: new Date()}, {merge: true});
      return next;
    });
  }

  async function trackedWorkflowMetrics() {
    const definitions = await metrics.get();
    return definitions.docs.map((doc) => readMetric(doc.id, doc)).filter((m) =>
      m.workflowTracking?.enabled && !isFinanceMetric(m));
  }

  async function updatePlacement(input, actor, getManageAccess) {
    const metricId = validateMetricId(input.metricId);
    const expectedRevision = validateRevision(input.expectedRevision);
    const featureChange = input.action === "features";
    const placement = featureChange ? null : validatePlacement(input);
    if (featureChange && (typeof input.church !== "boolean" ||
        typeof input.ministry !== "boolean")) {
      throw invalid("Choose the scoreboards for this metric.");
    }
    const ref = metrics.doc(metricId);
    return firestore.runTransaction(async (transaction) => {
      const access = await getManageAccess(transaction);
      const current = readMetric(metricId, await transaction.get(ref));
      if (!current) {
        throw new ReportingError(404, "reporting-metric-missing",
            "This metric could not be found.");
      }

      if (featureChange && !canFeatureMetric(access, current)) {
        throw new ReportingError(403, "reporting-placement-forbidden",
            "You can feature measures for your assigned ministries.");
      }
      const unchangedFeatures = featureChange &&
        featuredOnBoard(current, WHOLE_CHURCH_BOARD) === input.church &&
        featuredOnBoard(current, current.ministry) === input.ministry;
      const next = featureChange ? {...current, scoreboardFeatures: {
        ministry: input.ministry, church: input.church,
      }} : {...current, ...placement};
      // Older clients replace both feature choices in a full placement edit.
      if (!featureChange && !placement.scoreboardFeatures &&
          current.scoreboardFeatures) {
        next.scoreboardFeatures = null;
      }
      if (isFinanceMetric(current) || isFinanceMetric(next)) {
        if (!access.financeEdit) throw financeForbidden();
        next.finance = true;
      }
      const sameBoards = current.boards.length === next.boards.length &&
        current.boards.every((board, index) => next.boards[index] === board);
      const before = current.scoreboardFeatures;
      const after = next.scoreboardFeatures;
      if (unchangedFeatures || (!featureChange &&
          before?.church === after?.church &&
          before?.ministry === after?.ministry &&
          current.featured === next.featured && sameBoards)) {
        return current;
      }
      if (current.revision !== expectedRevision) {
        throw new ReportingError(409, "reporting-metric-conflict",
            "Scoreboard placement changed. Refresh and try again.",
            {metricId, revision: current.revision});
      }

      next.revision++;
      const updatedAt = new Date();
      transaction.set(ref, {
        ...next,
        updatedAt,
        updatedByUid: actor.uid,
      }, {merge: true});
      return next;
    });
  }

  async function requireSyncMetric(metricId) {
    const id = validateMetricId(metricId);
    return validateSyncMetric(readMetric(id, await metrics.doc(id).get()));
  }

  async function saveSyncedObservation(input) {
    const {sourceKey, actorUid} = input;
    const [status] = await saveSyncedEntries([input], {sourceKey, actorUid,
      workflowTracking: input.workflowTracking}, validateSyncMetric);
    return status;
  }

  async function savePlanningCenterCounts({date, scopeKey, values},
      {source, sourceKey, actorUid, cadence, withdrawable,
        attendanceScopeKey}) {
    if (typeof scopeKey !== "string" || !scopeKeyPattern.test(scopeKey)) {
      throw invalid("A valid Planning Center scope key is required.");
    }
    const entries = Object.entries(values).map(([metricId, value]) =>
      ({metricId, value, date, source}));
    const statuses = await saveSyncedEntries(entries, {sourceKey, actorUid,
      scopeKey, withdrawable, attendanceScopeKey}, (metric) => {
      if (!metric || planningCenterSource(metric) !== source ||
          metric.derived || metric.cadence !== cadence ||
          metric.unit !== "count" || isFinanceMetric(metric)) {
        throw new ReportingError(400, "reporting-sync-metric-invalid",
            `${source} requires nonfinancial ${cadence} count metrics.`);
      }
      return metric;
    });
    return entries.map(({metricId}, index) =>
      ({metricId, status: statuses[index]}));
  }

  function saveGroupsSnapshot({date, scopeKey, members, memberships,
    activeGroups, values}) {
    return savePlanningCenterCounts({date, scopeKey, values: {
      "group-members": members, "group-memberships": memberships,
      "groups-active": activeGroups, ...values,
    }}, {source: "Planning Center Groups", sourceKey: "pco-groups-roster",
      actorUid: "system:reporting-pco-groups", cadence: "monthly",
      withdrawable: ["groups-small-attendees-90d", "groups-small-visits-90d"]});
  }

  function saveGroupJoins(input) {
    return savePlanningCenterCounts(input, {source: "Planning Center Groups",
      sourceKey: "pco-groups-joins", actorUid: "system:reporting-pco-groups",
      cadence: "weekly"});
  }

  function saveGroupsWeek(input) {
    return savePlanningCenterCounts(input, {source: "Planning Center Groups",
      sourceKey: "pco-groups-attendance",
      actorUid: "system:reporting-pco-groups",
      cadence: "weekly", withdrawable: ["group-attendance"]});
  }

  async function saveCheckIns(metricId, {date, scopeKey, value,
    attendanceScopeKey}) {
    const [row] = await savePlanningCenterCounts({date, scopeKey,
      values: {[metricId]: value}}, {
      source: "Planning Center Check-Ins", sourceKey: "pco-" + metricId,
      attendanceScopeKey,
      actorUid: "system:reporting-pco-check-ins", cadence: "weekly"});
    return row.status;
  }

  function saveChildrenCheckIns(input) {
    return saveCheckIns("children-check-ins", input);
  }

  async function saveStudentCheckIns(input) {
    if (!studentDays.has(input.metricId) ||
        volunteerAttendance.has(input.metricId)) {
      throw invalid("Choose a student check-in measure.");
    }
    return saveCheckIns(input.metricId, input);
  }

  async function saveVolunteerCheckIns(input) {
    if (!volunteerAttendance.has(input.metricId)) {
      throw invalid("Choose a volunteer check-in measure.");
    }
    if (typeof input.attendanceScopeKey !== "string" ||
        !scopeKeyPattern.test(input.attendanceScopeKey)) {
      throw invalid("A matching attendance scope key is required.");
    }
    return saveCheckIns(input.metricId, input);
  }

  async function saveCreativeSnapshot(provider, account, {date, values}) {
    if (!Object.hasOwn(creativeSources, provider) ||
        typeof account !== "string" || !account.trim() ||
        !values || typeof values !== "object" || Array.isArray(values)) {
      throw invalid("Choose a Creative source, account and monthly figures.");
    }
    const {label, prefixes} = creativeSources[provider];
    const scope = createHash("sha256").update(account).digest("hex");
    const entries = Object.entries(values).map(([metricId, value]) => ({
      metricId, value, date, source: label,
    }));
    const statuses = await saveSyncedEntries(entries, {
      sourceKey: "creative-" + provider + ":" + scope,
      actorUid: "system:reporting-creative-" + provider,
      // The tracker can fill gaps. A native report can replace that baseline.
      // A staff edit or confirmed Excel import retains ownership of its cell.
      preserveFinance: true,
      canReplaceSource: (key) => provider !== "sheet" &&
        typeof key === "string" && key.startsWith("creative-sheet:"),
    }, (metric) => {
      if (!metric || !isCreativeMetricId(metric.id) || metric.derived ||
          (prefixes && !prefixes.some((prefix) =>
            metric.id.startsWith("creative-" + prefix)))) {
        throw invalid("Choose an editable measure for this Creative source.");
      }
      return metric;
    });
    return statuses.reduce((counts, status) => {
      counts[status] = (counts[status] || 0) + 1;
      return counts;
    }, {});
  }

  async function saveSyncedEntries(inputs, integration, validateMetric) {
    const changes = validateEntries(inputs.map((input) =>
      ({...input, expectedRevision: 0})));
    const sourceKey = validateLabel(integration.sourceKey,
        "Integration source", 120);
    const actorUid = validateLabel(integration.actorUid,
        "Integration actor", 128);
    const {scopeKey, attendanceScopeKey} = integration;
    const definitionRefs = changes.map((entry) => metrics.doc(entry.metricId));
    const rowRefs = changes.map((entry) => observations.doc(entry.key));

    return firestore.runTransaction(async (transaction) => {
      const snapshots = await transaction.getAll(...definitionRefs, ...rowRefs);
      const previousRows = snapshots.slice(changes.length)
          .map((snapshot) => snapshot.data());
      // A date holds a single roster snapshot. Preserve the whole batch if a
      // different configured population has already been observed that day.
      if (scopeKey && previousRows.some((row) => row &&
        (row.scopeKey || row.sourceKey === sourceKey) &&
        row.scopeKey !== scopeKey)) {
        return changes.map(() => "preserved");
      }
      const updatedAt = new Date();
      return changes.map((entry, index) => {
        const current = readMetric(entry.metricId, snapshots[index]);
        const expected = integration.workflowTracking;
        if (expected && (!current?.workflowTracking?.enabled ||
            current.workflowTracking.workflowId !== expected.workflowId ||
            current.workflowTracking.outcome !== expected.outcome ||
            isFinanceMetric(current))) return "preserved";
        const metric = validateMetric(current);
        if (integration.preserveFinance && isFinanceMetric(metric)) {
          return "preserved";
        }
        const withdraw = entry.value === null &&
          integration.withdrawable?.includes(metric.id);
        if (!withdraw) validateMeasurement(entry, metric, {financeEdit: false});
        const previous = previousRows[index];
        if (withdraw && !previous) return "skipped";
        if (previous && previous.sourceKey !== sourceKey &&
            !integration.canReplaceSource?.(previous.sourceKey)) {
          return "preserved";
        }
        if (previous && previous.sourceKey === sourceKey &&
            previous.value === entry.value) return "skipped";

        writeObservation(transaction, rowRefs[index], entry,
            previous ? previous.revision : 0, {
              updatedAt, updatedByUid: actorUid, sourceKey,
              ...observationDetails(entry, previous),
              ...(scopeKey ? {scopeKey} : {}),
              ...(attendanceScopeKey ? {attendanceScopeKey} : {}),
            });
        if (withdraw) return "withdrawn";
        return previous ? "changed" : "added";
      });
    });
  }

  return {
    list, save, saveService, writeBoard, createMetric, updatePlacement,
    requireSyncMetric,
    createWorkflowMetric, setWorkflowEnabled, trackedWorkflowMetrics,
    saveSyncedObservation, saveGroupsSnapshot, saveGroupsWeek, saveGroupJoins,
    saveChildrenCheckIns, saveStudentCheckIns, saveVolunteerCheckIns,
    saveCreativeSnapshot,
  };
}
