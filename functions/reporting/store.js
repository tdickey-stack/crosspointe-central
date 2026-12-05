/* eslint-disable require-jsdoc */

import {createHash} from "node:crypto";
import {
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
  reportingMetricAliases,
} from "./model.js";

import {currentReportingDate} from "./calendar.js";
import {isCreativeMetricId} from "./creative-model.js";

const creativeSources = {
  sheet: {label: "Communications KPI Tracker"},
  ga4: {label: "Google Analytics 4", prefixes: ["web-", "central-"]},
  youtube: {label: "YouTube Analytics", prefixes: ["yt-"]},
  facebook: {label: "Facebook Insights", prefixes: ["fb-"]},
  instagram: {label: "Instagram Insights", prefixes: ["ig-"]},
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
    ...(stored.finance === true ? {finance: true} : {}),
  });
}

function readObservation(snapshot) {
  const {metricId, date, value, source, revision, scopeKey} = snapshot.data();
  return {metricId, date, value, source, revision,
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
      "the last day of the reporting month" : "a Sunday";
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

function validateGroupsMetric(metric) {
  if (!metric || metric.derived || metric.cadence !== "monthly" ||
      metric.unit !== "count" || isFinanceMetric(metric)) {
    throw new ReportingError(400, "reporting-sync-metric-invalid",
        "Planning Center Groups requires nonfinancial monthly count metrics.");
  }
  return metric;
}

export function createReportingStore(firestore, today = currentReportingDate) {
  const metrics = firestore.collection(metricsCollection);
  const observations = firestore.collection(observationsCollection);

  async function list(year, access) {
    if (typeof year !== "string" || !/^[1-9]\d{3}$/.test(year)) {
      throw invalid("Choose a four-digit reporting year.");
    }
    const yearRows = observations.where("date", ">=", year + "-01-01")
        .where("date", "<=", year + "-12-31");
    const [definitions, data] = await firestore.runTransaction(
        async (transaction) => [
          await transaction.get(metrics),
          await transaction.get(yearRows),
        ],
        {readOnly: true},
    );
    const catalog = new Map(builtinMetrics);
    for (const document of definitions.docs) {
      catalog.set(document.id, readMetric(document.id, document));
    }
    const visible = [...catalog.values()].filter((metric) =>
      access.finance || !isFinanceMetric(metric));
    const visibleIds = new Set(visible.map((metric) => metric.id));
    const derivedIds = new Set(visible.filter((metric) =>
      metric.derived).map((metric) => metric.id));
    const rows = data.docs.map(readObservation).filter((row) =>
      visibleIds.has(row.metricId) && !derivedIds.has(row.metricId));
    rows.push(...deriveReportingObservations(rows).filter((row) =>
      visibleIds.has(row.metricId)));
    rows.sort((left, right) => left.date.localeCompare(right.date) ||
      left.metricId.localeCompare(right.metricId));
    return {metrics: visible, observations: rows, access};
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
        if (previous && previous.value === entry.value) {
          counts.skipped++;
          return;
        }
        if (entry.expectedRevision !== revision) {
          throw new ReportingError(409, "reporting-observation-conflict",
              "A value changed after you loaded it. Refresh and try again.",
              {metricId: entry.metricId, date: entry.date, revision});
        }
        writeObservation(transaction, rowRefs[index], entry, revision, {
          updatedAt,
          updatedByUid: actor.uid,
          ...(previous?.scopeKey ? {scopeKey: previous.scopeKey} : {}),
        });
        if (previous) counts.changed++;
        else counts.added++;
      });
      return counts;
    });
  }

  async function createMetric(input, actor, getManageAccess) {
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
      const metric = {...definition, ...(finance ? {finance: true} : {})};
      const updatedAt = new Date();
      transaction.create(ref, {...metric, createdAt: updatedAt,
        createdByUid: actor.uid, updatedAt, updatedByUid: actor.uid});
      return metric;
    });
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
    const [status] = await saveSyncedEntries([input], {sourceKey, actorUid},
        validateSyncMetric);
    return status;
  }

  async function saveGroupsSnapshot({date, scopeKey, members, memberships,
    activeGroups}) {
    if (typeof scopeKey !== "string" || !scopeKeyPattern.test(scopeKey)) {
      throw invalid("A valid Planning Center Groups scope key is required.");
    }
    const entries = [
      {metricId: "group-members", value: members},
      {metricId: "group-memberships", value: memberships},
      {metricId: "groups-active", value: activeGroups},
    ].map((entry) => ({...entry, date, source: "Planning Center Groups"}));
    const statuses = await saveSyncedEntries(entries, {
      sourceKey: "pco-groups-roster", actorUid: "system:reporting-pco-groups",
      scopeKey,
    }, validateGroupsMetric);
    return entries.map(({metricId}, index) =>
      ({metricId, status: statuses[index]}));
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
    const {scopeKey} = integration;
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
        const metric = validateMetric(
            readMetric(entry.metricId, snapshots[index]));
        if (integration.preserveFinance && isFinanceMetric(metric)) {
          return "preserved";
        }
        validateMeasurement(entry, metric, {financeEdit: false});
        const previous = previousRows[index];
        if (previous && previous.sourceKey !== sourceKey &&
            !integration.canReplaceSource?.(previous.sourceKey)) {
          return "preserved";
        }
        if (previous && previous.sourceKey === sourceKey &&
            previous.value === entry.value) return "skipped";

        writeObservation(transaction, rowRefs[index], entry,
            previous ? previous.revision : 0, {
              updatedAt, updatedByUid: actorUid, sourceKey,
              ...(scopeKey ? {scopeKey} : {}),
            });
        return previous ? "changed" : "added";
      });
    });
  }

  return {
    list, save, createMetric, updatePlacement, requireSyncMetric,
    saveSyncedObservation, saveGroupsSnapshot, saveCreativeSnapshot,
  };
}
