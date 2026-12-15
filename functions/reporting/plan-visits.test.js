/* eslint-disable require-jsdoc */

import assert from "node:assert/strict";
import test from "node:test";
import {readPlanVisits} from "./plan-visits.js";

const people = "/people/v2";
const plans = `${people}/forms/335256/form_submissions`;
const imNew = `${people}/forms/340881/form_submissions`;
const nextSteps = `${people}/forms/324465/form_submissions`;
const householdPath = (personId) => `${people}/people/${personId}/households`;

function linkage(type, id) {
  return {data: id === null ? null : {type, id}};
}

function submission(id, personId, dateTime, form = "335256") {
  return {
    type: "FormSubmission", id, attributes: {created_at: dateTime},
    relationships: {
      person: linkage("Person", personId), form: linkage("Form", form),
    },
  };
}

function visitDate(id, owner, value, fieldId = "2428662") {
  return {
    type: "FormSubmissionValue", id, attributes: {display_value: value},
    relationships: {
      form_field: linkage("FormField", fieldId),
      form_submission: linkage("FormSubmission", owner),
    },
  };
}

function household(id, ...people) {
  return {
    type: "Household", id, attributes: {member_count: people.length},
    relationships: {people: {data: people.map((id) => ({type: "Person", id}))}},
  };
}

function collection(data, options = {}) {
  const meta = {count: data.length, total_count: data.length};
  return {data, meta, ...options};
}

function source(responses, requests = []) {
  return async (href) => {
    const url = new URL(href);
    requests.push(url);
    const offset = url.searchParams.get("offset");
    const withOffset = `${url.pathname}?offset=${offset}`;
    const response = responses[withOffset] ?? responses[url.pathname];
    if (!response) throw new Error("Unexpected request: " + url.pathname);
    return Array.isArray(response) ? collection(response) : response;
  };
}

test("counts a household once in its follow-up window", async () => {
  const requests = [];
  const family = household("501", "11", "12", "13");
  const fetchPage = source({
    [plans]: collection([
      submission("201", "11", "2026-11-01T04:30:00Z"),
      submission("202", "12", "2026-11-08T16:00:00Z"),
      submission("203", "21", "2026-10-31T21:45:00Z"),
      submission("204", null, "2026-10-31T23:00:00Z"),
      submission("205", "31", "2026-11-14T18:00:00Z"),
    ], {included: [
      visitDate("401", "201", "Sunday, November 8, 2026"),
      visitDate("402", "201", "2080-12-01", "999"),
    ]}),
    [householdPath("11")]: [family],
    [householdPath("12")]: [family],
    [householdPath("21")]: [],
    [householdPath("31")]: [],
    [imNew]: [
      submission("601", "13", "2026-12-02T05:00:00Z", "340881"),
      submission("602", "12", "2026-11-09T22:00:00Z", "340881"),
      submission("603", "21", "2026-10-31T21:44:59Z", "340881"),
    ],
    [nextSteps]: [
      submission("701", "13", "2026-12-09T14:00:00Z", "324465"),
      submission("702", "31", "2026-11-15T14:00:00Z", "324465"),
    ],
  }, requests);
  const result = await readPlanVisits({
    fetchPage, now: new Date("2026-12-14T04:00:00Z"),
    visits: [
      {personId: "21", date: "2026-10-30", session: "wednesday"},
      {personId: "13", date: "2026-12-06", session: "children"},
      {personId: "12", date: "2026-12-06", session: "sunday"},
      {personId: "31", date: "2026-11-14", session: "sunday"},
    ],
  });
  assert.deepEqual(result, [
    {date: "2026-10-25", planned: 3, matched: 2, checkIns: 1,
      imNew: 1, nextSteps: 0, eligible: 3, converted: 1},
    {date: "2026-11-08", planned: 1, matched: 1, checkIns: 1,
      imNew: 0, nextSteps: 1, eligible: 0, converted: 0},
  ]);
  const formRead = requests.find(({pathname}) => pathname === plans);
  const params = formRead.searchParams;
  assert.equal(params.get("where[created_at][gte]"), "2026-06-28T00:00:00Z");
  assert.equal(params.get("where[created_at][lt]"), "2026-12-14T00:00:00Z");
  assert.equal(params.get("include"), "person,form_submission_values");
  assert.equal(params.get("fields[Person]"), "id");
  const householdReads = requests.filter(({pathname}) =>
    pathname.endsWith("/households"));
  for (const read of householdReads) {
    assert.equal(read.searchParams.get("include"), "people");
    assert.equal(read.searchParams.get("fields[Person]"), "id");
  }
  assert.deepEqual(householdReads.map(({pathname}) => pathname).sort(), [
    householdPath("11"), householdPath("12"), householdPath("21"),
    householdPath("31"),
  ]);
});

test("uses direct check-ins for ambiguous households", async () => {
  const fetchPage = source({
    [plans]: [
      submission("201", "11", "2026-10-04T13:00:00Z"),
      submission("202", "11", "2026-11-04T13:00:00Z"),
    ],
    [householdPath("11")]: [household("501", "11", "12"),
      household("502", "11", "13")],
    [imNew]: [],
    [nextSteps]: [],
  });
  assert.deepEqual(await readPlanVisits({
    fetchPage, now: new Date("2026-12-14T09:00:00Z"), visits: [
      {personId: "12", date: "2026-10-04", session: "children"},
      {personId: "11", date: "2026-12-04", session: "wednesday"},
    ],
  }), [
    {date: "2026-10-04", planned: 1, matched: 1, checkIns: 0,
      imNew: 0, nextSteps: 0, eligible: 1, converted: 0},
    {date: "2026-11-01", planned: 1, matched: 1, checkIns: 1,
      imNew: 0, nextSteps: 0, eligible: 1, converted: 1},
  ]);
});

test("retains filters and enforces Chicago boundaries", async () => {
  const requests = [];
  const fetchPage = source({
    [plans]: collection([
      submission("201", null, "2026-06-28T04:59:59Z"),
      submission("202", null, "2026-12-13T04:59:59Z"),
    ], {meta: {count: 2, total_count: 3}, links: {next: "?offset=2"}}),
    [`${plans}?offset=2`]: collection([
      submission("203", null, "2026-12-13T06:00:00Z"),
    ], {meta: {count: 1, total_count: 3}}),
    [imNew]: [],
    [nextSteps]: [],
  }, requests);
  assert.deepEqual(await readPlanVisits({
    fetchPage, now: new Date("2026-12-13T18:00:00Z"), visits: [],
  }), [{date: "2026-12-06", planned: 1, matched: 0, checkIns: 0,
    imNew: 0, nextSteps: 0, eligible: 0, converted: 0}]);
  const params = requests[1].searchParams;
  assert.equal(params.get("where[created_at][lt]"), "2026-12-14T00:00:00Z");
  assert.equal(params.get("where[created_at][gte]"), "2026-06-28T00:00:00Z");
});

test("fails safely on broken pagination and upstream errors", async () => {
  const data = [submission("201", null, "2026-11-29T18:00:00Z")];
  const meta = {count: 1, total_count: 2};
  for (const response of [
    collection(data, {meta, links: {next: "https://example.com/private"}}),
    collection(data, {meta, links: {next: "?offset=1&offset=1"}}),
    collection(data, {meta}),
  ]) {
    await assert.rejects(readPlanVisits({
      fetchPage: source({[plans]: response}), visits: [],
      now: new Date("2026-12-14T09:00:00Z"),
    }), {message: "Planning Center could not confirm the Plan a Visit data."});
  }
  await assert.rejects(readPlanVisits({
    fetchPage: () => {
      const error = new Error("Synthetic private upstream response");
      error.status = 403;
      throw error;
    },
    visits: [],
  }), {message: "Planning Center Plan a Visit request failed (403)."});
});
