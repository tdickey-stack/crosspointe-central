/* eslint-disable require-jsdoc */

import assert from "node:assert/strict";
import test from "node:test";
import {readMinistryVisits} from "./visit-source.js";

const now = new Date("2026-03-10T03:00:00Z"); // Monday night in Chicago.
const env = {
  REPORTING_PCO_CHILDREN_CHECK_INS_EVENT_ID: "101",
  REPORTING_PCO_CHILDREN_CHECK_INS_LOCATION_IDS: "201,202",
  REPORTING_PCO_CHILDREN_CHECK_INS_VOLUNTEER_LOCATION_IDS: "203",
  REPORTING_PCO_STUDENTS_SUNDAY_CHECK_INS_EVENT_ID: "102",
  REPORTING_PCO_STUDENTS_WEDNESDAY_CHECK_INS_EVENT_ID: "103",
};

function link(type, id) {
  return {data: id === null ? null : {type, id}};
}

function multiLink(type, ...ids) {
  return {data: ids.map((id) => ({type, id}))};
}

function checkIn(id, personId, kind = "Regular", oneTime = false) {
  return {id, type: "CheckIn", attributes: {
    kind, one_time_guest: oneTime, created_at: "2026-03-10T01:00:00Z",
  }, relationships: {
    event_period: link("EventPeriod", "301"), person: link("Person", personId),
  }};
}

function eventTime(id, event, startsAt, period = "301") {
  return {id, type: "EventTime", attributes: {starts_at: startsAt},
    relationships: {
      event: link("Event", event), event_period: link("EventPeriod", period),
    }};
}

function checkInTime(id, checkIn, eventTime, location = "201",
    kind = "Regular") {
  return {id, type: "CheckInTime", attributes: {kind},
    relationships: {
      check_in: link("CheckIn", checkIn),
      event_time: link("EventTime", eventTime),
      location: link("Location", location),
    }};
}

function page(data = [], included = [], total = data.length, next) {
  return {data, included, meta: {total_count: total, count: data.length},
    links: {next}};
}

function source(responses, requests = []) {
  return async (href) => {
    const url = new URL(href);
    assert.equal(url.origin, "https://api.planningcenteronline.com");
    const path = url.pathname.replace("/check-ins/v2/", "");
    requests.push(url);
    if (/^events\/10[1-3]$/.test(path)) {
      return {data: {type: "Event", id: path.split("/")[1],
        attributes: {archived_at: null}}};
    }
    if (path === "events/101/locations") {
      return page(["201", "202", "203", "204"].map((id) => ({
        type: "Location", id, attributes: {kind: "Location"},
      })));
    }
    const offset = url.searchParams.get("offset") || "0";
    const key = `${path}:${offset}`;
    assert.match(path, /^events\/10[1-3]\/check_ins$/);
    return responses[key] ?? page();
  };
}

test("reads full configured event histories using local dates and roles",
    async () => {
      const first = checkIn("401", "701");
      first.relationships.check_in_times =
        multiLink("CheckInTime", "501", "502", "503", "504");
      first.relationships.event_times = multiLink("EventTime", "601", "602");
      const wednesdayTime = checkInTime("509", "408", "603", null, "Guest");
      const requests = [];
      const result = await readMinistryVisits({env, now,
        fetchPage: source({
          "events/101/check_ins:0": page([
            first, checkIn("402", "702", "Guest"),
            checkIn("403", "703", "Volunteer"),
            checkIn("404", null, "Guest", true),
          ], [
            eventTime("601", "101", "2018-09-17T02:00:00Z"),
            eventTime("602", "101", "2018-09-17T05:00:00Z"),
            checkInTime("501", "401", "601"),
            checkInTime("502", "401", "601", "202"),
            checkInTime("503", "401", "602", "203"), // Volunteer room.
            checkInTime("504", "401", "602", "201", "Volunteer"),
            checkInTime("505", "402", "601", "204", "Guest"),
          ], 5, "?offset=4"),
          "events/101/check_ins:4": page([checkIn("405", "701")], [
            eventTime("601", "101", "2018-09-17T02:00:00Z"),
            checkInTime("506", "405", "601"),
          ], 5),
          "events/102/check_ins:0": page([
            checkIn("406", "701"), checkIn("407", "705", "Volunteer"),
          ], [
            eventTime("604", "102", "2026-03-09T04:59:59Z"),
            eventTime("605", "102", "2026-03-09T05:00:00Z"),
            eventTime("606", "102", "2026-03-15T15:00:00Z"),
            checkInTime("507", "406", "604", null),
            checkInTime("508", "406", "605", null),
            checkInTime("510", "406", "606", null),
          ]),
          "events/103/check_ins:0": page([checkIn("408", "701", "Guest")], [
            eventTime("603", "103", "2026-03-05T01:00:00Z"), wednesdayTime,
          ]),
        }, requests),
      });
      assert.deepEqual(result, {visits: [
        {personId: "701", date: "2018-09-16", session: "children"},
        {personId: "701", date: "2018-09-16", session: "children"},
        {personId: "701", date: "2018-09-16", session: "children"},
        {personId: "701", date: "2026-03-08", session: "sunday"},
        {personId: "701", date: "2026-03-04", session: "wednesday"},
      ], unlinkedCheckIns: {children: 0, sunday: 0, wednesday: 0}});
      const pages = requests.filter(({pathname}) =>
        pathname.endsWith("/check_ins"));
      assert.equal(pages.length, 4);
      for (const {searchParams} of pages) {
        assert.equal(searchParams.get("include"), "check_in_times,event_times");
        assert.equal(searchParams.get("order"), "created_at");
        assert.equal(searchParams.get("per_page"), "100");
        assert.equal(searchParams.has("where[created_at][gte]"), false);
        assert.doesNotMatch(searchParams.get("fields[CheckIn]"),
            /name|medical|security|birth|address/);
      }
    });

test("reports eligible check-ins whose linked Person was deleted", async () => {
  const result = await readMinistryVisits({env, now, fetchPage: source({
    "events/101/check_ins:0": page([checkIn("401", null)], [
      eventTime("601", "101", "2026-03-08T14:00:00Z"),
      checkInTime("501", "401", "601"),
    ]),
  })});
  assert.deepEqual(result, {visits: [],
    unlinkedCheckIns: {children: 1, sunday: 0, wednesday: 0}});
});

test("uses identifiable guest visits and requires a known guest flag",
    async () => {
      const checkIns = [checkIn("401", null, "Guest", true),
        checkIn("402", "701", "Guest", true), checkIn("403", "702", "Guest")];
      delete checkIns[0].relationships.person;
      const fetchPage = source({"events/101/check_ins:0": page(checkIns, [
        eventTime("601", "101", "2026-03-08T14:00:00Z"),
        checkInTime("501", "402", "601", "201", "Guest"),
        checkInTime("502", "403", "601", "201", "Guest"),
      ])});
      const result = await readMinistryVisits({env, now, fetchPage});
      const people = result.visits.map(({personId}) => personId);
      assert.deepEqual(people, ["701", "702"]);
      delete checkIns[2].attributes.one_time_guest;
      await assert.rejects(readMinistryVisits({env, now, fetchPage}),
          /guest categories/);
    });

test("rejects incomplete attendance, venue, date and person linkages",
    async () => {
      const session = eventTime("601", "101", "2026-03-08T14:00:00Z");
      const assigned = checkInTime("501", "401", "601");
      const row = () => checkIn("401", "701");
      for (const [record, included, pattern] of [
        [row(), [], /service linkages/],
        [row(), [assigned], /event time linkages/],
        [row(), [session, checkInTime("501", "401", "601", null)],
          /room linkages/],
        [row(), [assigned, eventTime("601", "103", "2026-03-08T14:00:00Z")],
          /event time data/],
        [row(), [assigned, eventTime("601", "101", "2026-02-30T14:00:00Z")],
          /event time data/],
        [row(), [assigned, eventTime("601", "101", "2026-03-08T14:00:00Z",
            "302")], /event time linkages/],
        [row(), [session, checkInTime("501", "401", "601", "201", "Other")],
          /attendance categories/],
        [checkIn("401", undefined), [assigned, session], /person linkages/],
      ]) {
        await assert.rejects(readMinistryVisits({env, now, fetchPage: source({
          "events/101/check_ins:0": page([record], included),
        })}), pattern);
      }
      const record = row();
      record.relationships.event_times = multiLink("EventTime", "601", "602");
      await assert.rejects(readMinistryVisits({env, now, fetchPage: source({
        "events/101/check_ins:0": page([record], [assigned, session]),
      })}), /service or location linkages/);
    });

test("rejects inconsistent validation and unsafe pagination", async () => {
  const excluded = checkIn("401", null, "Guest", true);
  for (const [first, second, pattern] of [
    [page([excluded], [], 2), undefined, /incomplete data/],
    [page([excluded], [], 2, "https://untrusted.example/?offset=1"),
      undefined, /invalid page link/],
    [page([excluded], [], 2, "?offset=1&per_page=1"),
      undefined, /invalid page link/],
    [page([excluded], [], 2, "?offset=1"), page([excluded], [], 2),
      /incomplete data/],
    [page([excluded], [], 2, "?offset=1"), page([], [], 1), /incomplete data/],
  ]) {
    await assert.rejects(readMinistryVisits({env, now, fetchPage: source({
      "events/101/check_ins:0": first,
      "events/101/check_ins:1": second,
    })}), pattern);
  }
});
