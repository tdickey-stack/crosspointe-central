/* eslint-disable require-jsdoc */

const dayMs = 24 * 60 * 60 * 1000;
const datePrefix = /^\d{4}-\d{2}-\d{2}T/i;
const zonedTime = /^\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;

function normalizedPhone(value) {
  if (typeof value !== "string") return null;
  const phone = value.trim().replace(/[().\s-]/g, "");
  if (/^\+1\d{10}$/.test(phone)) return phone;
  if (/^\+[2-9]\d{6,14}$/.test(phone)) return phone;
  if (/^\d{10}$/.test(phone)) return "+1" + phone;
  if (/^1\d{10}$/.test(phone)) return "+" + phone;
  return null;
}

function timestamp(value) {
  if (value instanceof Date) return value.getTime();
  // Require an offset so results do not depend on the machine's timezone.
  if (typeof value !== "string" || !datePrefix.test(value) ||
      !zonedTime.test(value.slice(11))) return NaN;
  const date = value.slice(0, 10);
  const midnight = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(midnight.getTime()) ||
      midnight.toISOString().slice(0, 10) !== date) return NaN;
  return Date.parse(value);
}

function identifier(value) {
  if (typeof value === "string") return value.trim() || null;
  return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
}

function addIdentity(identities, phone, personId) {
  if (!phone || !personId) return;
  if (!identities.has(phone)) identities.set(phone, new Set());
  identities.get(phone).add(personId);
}

function compareText(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

// Read-only comparison for one keyword and its target form. The cohort
// contains each normalized number once. A lookback restricts keyword uses,
// while earlier evidence can still reveal an already-used or shared number.
// Only rows contain contact information. The summary can be reported alone.
export function matchNextStepsHistory({keywordUses, submissions, asOf,
  lookbackDays} = {}) {
  if (!Array.isArray(keywordUses) || !Array.isArray(submissions)) {
    throw new TypeError("Provide keywordUses and submissions arrays.");
  }
  const end = asOf === undefined ? Infinity : timestamp(asOf);
  if (Number.isNaN(end)) throw new TypeError("asOf must be a zoned timestamp.");
  if (lookbackDays !== undefined && (!Number.isFinite(end) ||
      !Number.isSafeInteger(lookbackDays) || lookbackDays < 1)) {
    throw new RangeError("lookbackDays requires a positive integer and asOf.");
  }
  const start = lookbackDays === undefined ?
    -Infinity : end - lookbackDays * dayMs;
  const summary = {keywordUseCount: 0, distinctTexters: 0, matchedTexters: 0,
    matchedPeople: 0, ambiguousTexters: 0, unmatchedTexters: 0,
    priorOnlyTexters: 0, invalidKeywordUses: 0, invalidSubmissions: 0};
  const identities = new Map();
  const cohort = new Map();
  for (const use of keywordUses) {
    const at = timestamp(use?.occurredAt);
    if (at > end) continue;
    const phone = normalizedPhone(use?.mobileNumber);
    if (!Number.isFinite(at) || !phone) {
      summary.invalidKeywordUses++;
      continue;
    }
    const personId = identifier(use.pcoPersonId);
    addIdentity(identities, phone, personId);
    if (at < start) continue;
    // Minute-only exports give an interval, whereas equal exact timestamps
    // still cannot establish which action came first. A second, precise use
    // within the first interval can independently establish earlier contact.
    const provenLater = at + (use.precisionMs === 60000 ? 60000 : 1);
    const texter = cohort.get(phone) ?? {
      first: at, provenLater, count: 0, linked: false,
    };
    texter.first = Math.min(texter.first, at);
    texter.provenLater = Math.min(texter.provenLater, provenLater);
    texter.count++;
    texter.linked ||= Boolean(personId);
    cohort.set(phone, texter);
    summary.keywordUseCount++;
  }

  const byId = new Map();
  const byPerson = new Map();
  for (const submission of submissions) {
    const at = timestamp(submission?.createdAt);
    if (at > end) continue;
    const id = identifier(submission?.id);
    const personId = identifier(submission?.personId);
    if (!Number.isFinite(at) || !id || !personId) {
      summary.invalidSubmissions++;
      continue;
    }
    const existing = byId.get(id);
    if (existing && (existing.at !== at || existing.personId !== personId)) {
      throw new Error("Conflicting records for the same form submission ID.");
    }
    if (!existing) {
      const record = {id, personId, at};
      byId.set(id, record);
      if (!byPerson.has(personId)) byPerson.set(personId, []);
      byPerson.get(personId).push(record);
    }
    for (const number of submission.mobileNumbers ?? []) {
      addIdentity(identities, normalizedPhone(number), personId);
    }
  }
  for (const records of byPerson.values()) {
    records.sort((a, b) => a.at - b.at || compareText(a.id, b.id));
  }

  const rows = [];
  const matchedPeople = new Set();
  for (const [mobileNumber, texter] of cohort) {
    const candidates = identities.get(mobileNumber) ?? new Set();
    const row = {mobileNumber, personId: null,
      firstKeywordAt: new Date(texter.first).toISOString(),
      keywordUseCount: texter.count, status: "unmatched", reason: "no_identity",
      submissionId: null, submittedAt: null};
    rows.push(row);
    if (candidates.size > 1) {
      row.status = "ambiguous";
      row.reason = "conflicting_person_ids";
      summary.ambiguousTexters++;
      continue;
    }
    if (candidates.size === 1) {
      row.personId = candidates.values().next().value;
      const records = byPerson.get(row.personId) ?? [];
      const later = records.find((record) => record.at >= texter.provenLater);
      if (later) {
        row.status = "matched";
        row.reason = texter.linked ? "person_id" : "mobile_number";
        row.submissionId = later.id;
        row.submittedAt = new Date(later.at).toISOString();
        summary.matchedTexters++;
        matchedPeople.add(row.personId);
        continue;
      }
      row.reason = "no_submission_observed";
      if (records.some((record) => record.at >= texter.first)) {
        row.reason = "same_time_order_unknown";
      } else if (records.length) {
        row.reason = "only_earlier_submissions";
        summary.priorOnlyTexters++;
      }
    }
    summary.unmatchedTexters++;
  }
  rows.sort((a, b) => compareText(a.firstKeywordAt, b.firstKeywordAt) ||
    compareText(a.mobileNumber, b.mobileNumber));
  summary.distinctTexters = rows.length;
  summary.matchedPeople = matchedPeople.size;
  return {summary, rows};
}
