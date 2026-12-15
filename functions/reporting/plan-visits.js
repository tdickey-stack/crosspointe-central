/* eslint-disable require-jsdoc */

import {parseEventDateText} from "../planner/pco-form-webhook.js";
import {currentReportingDate} from "./calendar.js";
import {isReportingDate} from "./model.js";

const apiOrigin = "https://api.planningcenteronline.com";
const planForm = "335256";
const imNewForm = "340881";
const nextStepsForm = "324465";
// "What day would you like to visit?" on Plan a Visit.
const visitDateField = "2428662";
const lookbackWeeks = 24;
const followupDays = 30;
const requestsPerRun = 300;
const maxPages = 20;
const pageSize = 100;
const householdBatchSize = 5;
const numericId = /^[1-9]\d*$/;
const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
const sourceError = "Planning Center could not confirm the Plan a Visit data.";

function unavailable() {
  return new Error(sourceError);
}

function shiftDate(date, days) {
  const shifted = new Date(date + "T00:00:00Z");
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

function sundayOf(date) {
  return shiftDate(date, -new Date(date + "T00:00:00Z").getUTCDay());
}

function isResource(record, type) {
  return record?.type === type && typeof record.id === "string" &&
    numericId.test(record.id);
}

function linkedId(record, relationship, type) {
  const link = record?.relationships?.[relationship]?.data;
  if (link == null) return null;
  if (!isResource(link, type)) throw unavailable();
  return link.id;
}

function safeReader(fetchPage) {
  let requestsRemaining = requestsPerRun;
  return async (url) => {
    if (requestsRemaining <= 0) {
      throw new Error(
          "Planning Center Plan a Visit exceeded its request limit.");
    }
    requestsRemaining--;
    try {
      return await fetchPage(url.href);
    } catch (error) {
      const status = Number.isInteger(error?.status) ?
        ` (${error.status})` : "";
      throw new Error("Planning Center Plan a Visit request failed" +
          status + ".");
    }
  };
}

function validateNextPage(next, current, offset) {
  let link;
  try {
    link = new URL(typeof next === "string" ? next : next?.href, current);
  } catch {
    throw unavailable();
  }
  if (link.origin !== apiOrigin || link.pathname !== current.pathname ||
      link.username || link.password || link.hash ||
      link.searchParams.get("offset") !== String(offset)) throw unavailable();
  for (const [key, value] of link.searchParams) {
    if (link.searchParams.getAll(key).length !== 1 ||
        (key !== "offset" && value !== current.searchParams.get(key))) {
      throw unavailable();
    }
  }
}

async function* pages(readPage, path, params, type) {
  const url = new URL("/people/v2/" + path, apiOrigin);
  url.search = new URLSearchParams({...params, per_page: String(pageSize)});
  const seen = new Set();
  let total;
  for (let index = 0; index < maxPages; index++) {
    const page = await readPage(url);
    const expected = page?.meta?.total_count;
    if (!Array.isArray(page?.data) || page.data.length > pageSize ||
        page.meta?.count !== page.data.length ||
        !Number.isSafeInteger(expected) || expected < 0 ||
        (total !== undefined && total !== expected)) {
      throw unavailable();
    }
    total = expected;
    for (const row of page.data) {
      if (!isResource(row, type) || seen.has(row.id)) {
        throw unavailable();
      }
      seen.add(row.id);
    }
    const next = page.links?.next;
    if (seen.size === total && next == null) {
      yield page;
      return;
    }
    if (!next || seen.size >= total || page.data.length === 0) {
      throw unavailable();
    }
    validateNextPage(next, url, seen.size);
    // Retain the original form scope, date filters, and sparse fieldsets.
    url.searchParams.set("offset", String(seen.size));
    yield page;
  }
  throw unavailable();
}

function plannedDates(included, owners) {
  const dates = new Map();
  if (included != null && !Array.isArray(included)) throw unavailable();
  for (const row of included || []) {
    if (row?.type !== "FormSubmissionValue" ||
        linkedId(row, "form_field", "FormField") !== visitDateField) continue;
    const owner = linkedId(row, "form_submission", "FormSubmission");
    if (!owners.has(owner)) throw unavailable();
    const value = row.attributes?.display_value;
    if (typeof value !== "string" || !value.trim()) continue;
    if (!dates.has(owner)) dates.set(owner, new Set());
    dates.get(owner).add(value.trim());
  }
  return dates;
}

function followupEnd(answers, submittedAt, date) {
  const [answer] = answers?.size === 1 ? answers : [];
  const cleaned = answer?.replace(/^[a-z]{3,9},\s*/i, "");
  const parsed = parseEventDateText(cleaned, submittedAt);
  const planned = parsed.kind === "single" ? parsed.primaryDate : null;
  return shiftDate(isReportingDate(planned) && planned > date ? planned : date,
      followupDays);
}

async function readSubmissions(readPage, form, start, today) {
  const isPlan = form === planForm;
  const params = {
    "fields[FormSubmission]": "created_at,person,form",
    "fields[Person]": "id",
    "include": isPlan ? "person,form_submission_values" : "person",
    // Fetch the full UTC dates around the inclusive Chicago window, then
    // apply the exact Chicago boundaries to each submission.
    "where[created_at][gte]": start + "T00:00:00Z",
    "where[created_at][lt]": shiftDate(today, 1) + "T00:00:00Z",
    "order": "created_at",
  };
  if (isPlan) {
    params["fields[FormSubmissionValue]"] =
      "display_value,form_field,form_submission";
  }
  const submissions = [];
  for await (const page of pages(readPage, `forms/${form}/form_submissions`,
      params, "FormSubmission")) {
    const visitDates = isPlan ?
      plannedDates(page.included, new Set(page.data.map(({id}) => id))) : null;
    for (const row of page.data) {
      const submissionForm = linkedId(row, "form", "Form");
      const submittedAt = row.attributes?.created_at;
      const time = typeof submittedAt === "string" &&
      timestamp.test(submittedAt) ? Date.parse(submittedAt) : NaN;
      if ((submissionForm && submissionForm !== form) ||
          !Number.isFinite(time)) {
        throw unavailable();
      }
      const date = currentReportingDate(new Date(time));
      if (date < start || date >= today) continue;
      const personId = linkedId(row, "person", "Person");
      const entry = {id: row.id, personId, time, date};
      if (isPlan) {
        entry.end = followupEnd(visitDates.get(row.id), submittedAt, date);
      }
      submissions.push(entry);
    }
  }
  return submissions;
}

async function readHousehold(readPage, personId) {
  const households = [];
  const params = {
    "include": "people",
    "fields[Household]": "member_count,people",
    "fields[Person]": "id",
  };
  const path = `people/${personId}/households`;
  for await (const page of pages(readPage, path, params, "Household")) {
    households.push(...page.data);
  }
  // Multiple current households are ambiguous for a single planned visit.
  if (households.length !== 1) return null;
  const [household] = households;
  const people = household.relationships?.people?.data;
  if (!Array.isArray(people) ||
      !people.every((row) => isResource(row, "Person"))) {
    throw unavailable();
  }
  const members = new Set(people.map(({id}) => id));
  if (!members.has(personId) ||
      members.size !== household.attributes?.member_count) {
    throw unavailable();
  }
  return {key: `household:${household.id}`, members};
}

async function resolveHouseholds(readPage, plans) {
  const identities = new Map();
  const people = plans.map(({personId}) => personId).filter(Boolean);
  const personIds = [...new Set(people)];
  for (let offset = 0; offset < personIds.length;
    offset += householdBatchSize) {
    const batch = personIds.slice(offset, offset + householdBatchSize);
    const results = await Promise.allSettled(batch.map(async (personId) =>
      [personId, await readHousehold(readPage, personId)]));
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
      identities.set(...result.value);
    }
  }
  return identities;
}

function personIndex(records) {
  const byPerson = new Map();
  for (const record of records) {
    if (!record.personId) continue;
    if (!byPerson.has(record.personId)) byPerson.set(record.personId, []);
    byPerson.get(record.personId).push(record);
  }
  return byPerson;
}

function visitEpisodes(plans, households) {
  const windows = new Map();
  plans.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  for (const plan of plans) {
    const {personId, date, end} = plan;
    const household = households.get(personId);
    const key = household?.key ||
      (personId ? `person:${personId}` : `plan:${plan.id}`);
    if (!windows.has(key)) windows.set(key, []);
    const episodes = windows.get(key);
    if (episodes.length && date <= episodes.at(-1).end) continue;
    episodes.push({date, end, time: plan.time, matched: Boolean(personId),
      members: household?.members || (personId ? [personId] : [])});
  }
  return windows.values();
}

function hasEvidence(index, episode, strictlyAfterSubmission = false) {
  const {date, end, time, members} = episode;
  for (const personId of members) {
    const records = index.get(personId);
    if (records?.some((item) => item.date >= date && item.date <= end &&
        (!strictlyAfterSubmission || item.time > time))) return true;
  }
  return false;
}

// Cohorts use the Sunday starting the plan submission week in America/Chicago.
// Same-day check-ins have date-level precision. Online follow-ups must be
// later than submission. Evidence is limited to the supplied ministry events
// and current People household links. Unlinked submissions remain in the
// denominator. Only complete follow-up windows enter the conversion rate.
export async function readPlanVisits({fetchPage, now = new Date(), visits}) {
  const today = currentReportingDate(now);
  const start = shiftDate(sundayOf(today), -lookbackWeeks * 7);
  if (!Array.isArray(visits)) {
    throw new Error("Plan a Visit needs Check-Ins evidence.");
  }
  const readPage = safeReader(fetchPage);
  const plans = await readSubmissions(readPage, planForm, start, today);
  if (!plans.length) return [];

  const households = await resolveHouseholds(readPage, plans);
  const checkIns = personIndex(visits.filter(({date}) =>
    date >= start && date < today));
  const imNew = personIndex(await readSubmissions(readPage, imNewForm,
      start, today));
  const nextSteps = personIndex(await readSubmissions(readPage, nextStepsForm,
      start, today));
  const cohorts = new Map();
  for (const episodes of visitEpisodes(plans, households)) {
    for (const episode of episodes) {
      const date = sundayOf(episode.date);
      if (!cohorts.has(date)) {
        cohorts.set(date, {date, planned: 0, matched: 0, checkIns: 0,
          imNew: 0, nextSteps: 0, eligible: 0, converted: 0});
      }
      const cohort = cohorts.get(date);
      const checkedIn = hasEvidence(checkIns, episode);
      const eligible = episode.end < today;
      cohort.planned++;
      cohort.matched += Number(episode.matched);
      cohort.checkIns += Number(checkedIn);
      cohort.imNew += Number(hasEvidence(imNew, episode, true));
      cohort.nextSteps += Number(hasEvidence(nextSteps, episode, true));
      cohort.eligible += Number(eligible);
      cohort.converted += Number(eligible && checkedIn);
    }
  }
  return [...cohorts.values()].sort((a, b) => a.date.localeCompare(b.date));
}
