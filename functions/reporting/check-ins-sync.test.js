/* eslint-disable require-jsdoc */

import assert from "node:assert/strict";
import test from "node:test";
import {syncChildrenCheckIns, syncStudentCheckIns} from "./check-ins-sync.js";
import {createReportingStore} from "./store.js";
import {MemoryReportingFirestore} from "./testing/memory-firestore.js";

const event = "1001";
const now = new Date("2026-03-09T04:59:59Z"); // Still Sunday in Chicago.
const config = {eventId: event, locationIds: "2001,2002", now};

function page(data, {included, total = data.length, next} = {}) {
  return {data, included, meta: {count: data.length, total_count: total},
    links: next == null ? {} : {next}};
}

function link(type, id) {
  return {data: {type, id}};
}

function location(id, kind = "Location") {
  return {type: "Location", id, attributes: {kind}};
}

function period(id, regular, guest, startsAt = "2026-03-01T15:00:00Z",
    eventId = event) {
  return {type: "EventPeriod", id, attributes: {
    starts_at: startsAt, regular_count: regular, guest_count: guest,
  }, relationships: {event: link("Event", eventId)}};
}

function time(id, periodId, startsAt, regular, guest, eventId = event,
    volunteer) {
  return {type: "EventTime", id, attributes: {
    starts_at: startsAt, regular_count: regular, guest_count: guest,
    ...(volunteer === undefined ? {} : {volunteer_count: volunteer}),
  }, relationships: {
    event: link("Event", eventId), event_period: link("EventPeriod", periodId),
  }};
}

function room(id, locationId, regular, guest, volunteer = 0) {
  return {type: "LocationEventTime", id, attributes: {
    regular_count: regular, guest_count: guest, volunteer_count: volunteer,
  }, relationships: {location: link("Location", locationId)}};
}

const eventResponse = {data: {type: "Event", id: event,
  attributes: {archived_at: null}}};
const currentRooms = page([location("2001"), location("2002"), location("2003"),
  location("2004", "Folder")]);

function fetchFrom(responses, requests = []) {
  return (href) => {
    const url = new URL(href);
    assert.equal(url.origin, "https://api.planningcenteronline.com");
    requests.push(url);
    const offset = url.searchParams.get("offset");
    const key = url.pathname.slice("/check-ins/v2/".length) +
      (offset ? `?offset=${offset}` : "");
    assert.ok(Object.hasOwn(responses, key), `Unexpected request for ${key}`);
    const response = responses[key];
    if (response instanceof Error) throw response;
    return response;
  };
}

function rowPath(date, metricId = "children-check-ins") {
  return `centralReportingObservations/${metricId}_${date}`;
}

function week(date, status, volunteerStatus = "missing") {
  return {date, status, volunteerStatus};
}

test("completed Chicago Sundays count regular and guest child check-ins",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const requests = [];
      const responses = {
        "events/1001": eventResponse,
        "events/1001/locations": currentRooms,
        // A person sharing one check-in across two times contributes twice.
        "events/1001/event_periods": page([period("3001", 10, 3)], {
          included: [
            time("4001", "3001", "2026-03-01T15:00:00Z", 9, 3),
            time("4002", "3001", "2026-03-02T05:59:59Z", 2, 0),
          ], total: 4, next: {href: "?offset=1"},
        }),
        "events/1001/event_periods?offset=1": page([
          period("3002", 6, 0, "2026-03-01T05:59:59Z"),
          period("3003", 0, 0, "2026-02-22T15:00:00Z"),
          period("3004", 99, 0, "2026-03-08T14:00:00Z"),
        ], {
          included: [
            time("4003", "3002", "2026-03-01T05:59:59Z", 6, 0),
            time("4004", "3003", "2026-02-22T15:00:00Z", 0, 0),
            time("4005", "3004", "2026-03-08T14:00:00Z", 99, 0),
          ], total: 4,
        }),
        "event_times/4001/location_event_times": page([
          room("5001", "2001", 6, 2, 5), room("5002", "2004", 8, 3, 5),
        ], {included: [location("2004", "Folder")],
          total: 4, next: "?offset=2"}),
        "event_times/4001/location_event_times?offset=2": page([
          room("5003", "2002", 2, 1), room("5004", "2003", 1, 0),
        ], {total: 4}),
        "event_times/4002/location_event_times": page([
          room("5005", "2002", 2, 0),
        ]),
        "event_times/4004/location_event_times": page([
          room("5006", "2003", 0, 0, 3),
        ]),
      };
      const options = {...config, firestore,
        fetchPage: fetchFrom(responses, requests)};
      const result = await syncChildrenCheckIns(options);
      assert.deepEqual(result, {status: "synced", weeks: [
        week("2026-03-01", "added"),
        week("2026-02-22", "added"),
        week("2026-02-15", "missing"),
      ]});
      const sunday = firestore.records.get(rowPath("2026-03-01"));
      assert.equal(sunday.value, 13);
      assert.equal(sunday.source, "Planning Center Check-Ins");
      assert.equal(sunday.updatedByUid, "system:reporting-pco-check-ins");
      assert.match(sunday.scopeKey, /^[a-f0-9]{64}$/);
      assert.equal(firestore.records.get(rowPath("2026-02-22")).value, 0);
      assert.deepEqual([...firestore.records.keys()].sort(), [
        rowPath("2026-02-22"), rowPath("2026-02-22") + "/history/1",
        rowPath("2026-03-01"), rowPath("2026-03-01") + "/history/1",
      ]);
      assert.equal(requests.length, 8);
      const periodPages = requests.filter(({pathname}) =>
        pathname.endsWith("/event_periods"));
      assert.equal(periodPages.length, 2);
      for (const request of periodPages) {
        assert.equal(request.searchParams.get("include"), "event_times");
        assert.equal(request.searchParams.get("where[ends_at][gte]"),
            "2026-02-15T00:00:00Z");
      }
      const roomPages = requests.filter(({pathname}) =>
        pathname.includes("/event_times/4001/"));
      assert.equal(roomPages.length, 2);
      assert.ok(roomPages.every(({searchParams}) =>
        searchParams.get("include") === "location" &&
        searchParams.get("per_page") === "100"));

      const replay = await syncChildrenCheckIns({...options,
        locationIds: " 2002,2001,2001 "});
      assert.deepEqual(replay.weeks.map(({status}) => status),
          ["skipped", "skipped", "missing"]);
      assert.equal(firestore.records.size, 4);
    });

test("a Sunday first becomes eligible on Monday at Chicago midnight",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const responses = {
        "events/1001": eventResponse,
        "events/1001/locations": currentRooms,
        "events/1001/event_periods": page([period("3001", 1, 1)], {
          included: [time("4001", "3001", "2026-03-08T14:00:00Z", 1, 1)],
        }),
        "event_times/4001/location_event_times": page([
          room("5001", "2001", 1, 1),
        ]),
      };
      const result = await syncChildrenCheckIns({...config, firestore,
        now: new Date("2026-03-09T05:00:00Z"), lookbackWeeks: 1,
        fetchPage: fetchFrom(responses)});
      assert.deepEqual(result.weeks, [week("2026-03-08", "added")]);
      assert.equal(firestore.records.get(rowPath("2026-03-08")).value, 2);
    });

test("Kingdom Kids counts event volunteers and both designated rooms once",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const requests = [];
      const defaultEvent = "505265";
      const date = "2026-03-01";
      const zero = "2026-02-22";
      const volunteerMetric = "children-volunteers";
      const defaultRooms = ["1046102", "1046111", "1046115", "1046116",
        "1046117", "1046118", "1046125", "1046128", "1046129", "1046130",
        "1046131", "1046132", "1046133", "1046136", "2003"];
      const responses = {
        "events/505265": {data: {...eventResponse.data, id: defaultEvent}},
        "events/505265/locations": page(defaultRooms.map((id) => location(id))),
        "events/505265/event_periods": page([
          period("3001", 13, 4, `${date}T15:00:00Z`, defaultEvent),
          period("3002", 3, 0, `${zero}T15:00:00Z`, defaultEvent),
        ], {included: [
          time("4001", "3001", `${date}T15:00:00Z`, 7, 3, defaultEvent, 4),
          time("4002", "3001", `${date}T17:00:00Z`, 6, 1, defaultEvent, 2),
          time("4003", "3002", `${zero}T15:00:00Z`, 3, 0, defaultEvent, 0),
        ]}),
        "event_times/4001/location_event_times": page([
          room("5001", "1046102", 4, 1),
          room("5002", "1046133", 1, 1, 3),
          room("5003", "1046136", 1, 1, 1),
          room("5004", "2003", 1, 0),
        ]),
        "event_times/4002/location_event_times": page([
          room("5005", "1046111", 4, 1),
          room("5006", "1046136", 2, 0, 2),
        ]),
        "event_times/4003/location_event_times": page([
          room("5007", "1046102", 3, 0),
        ]),
      };
      const options = {firestore, now,
        fetchPage: fetchFrom(responses, requests)};
      const result = await syncChildrenCheckIns(options);
      assert.equal(requests.length, 6);
      assert.deepEqual(result.weeks, [week(date, "added", "added"),
        week(zero, "added", "added"), week("2026-02-15", "missing")]);
      assert.equal(firestore.records.get(rowPath(date)).value, 10);
      const volunteers = rowPath(date, volunteerMetric);
      const original = firestore.records.get(volunteers);
      assert.equal(original.value, 12);
      assert.equal(original.source, "Planning Center Check-Ins");
      assert.match(original.scopeKey, /^[a-f0-9]{64}$/);
      assert.notEqual(original.scopeKey,
          firestore.records.get(rowPath(date)).scopeKey);
      assert.equal(firestore.records.get(rowPath(zero, volunteerMetric)).value,
          0);

      const sameScope = await syncChildrenCheckIns({...options,
        volunteerLocationIds: " 1046136,1046133,1046136 "});
      assert.deepEqual(sameScope.weeks[0], week(date, "skipped", "skipped"));
      const changedScope = await syncChildrenCheckIns({...options,
        volunteerLocationIds: "1046133"});
      assert.deepEqual(changedScope.weeks[0],
          week(date, "skipped", "preserved"));
      assert.deepEqual(firestore.records.get(volunteers), original);

      const sessions = responses["events/505265/event_periods"].included;
      delete sessions[1].attributes.volunteer_count;
      assert.deepEqual((await syncChildrenCheckIns(options)).weeks[0],
          week(date, "skipped"));
      assert.deepEqual(firestore.records.get(volunteers), original);
      sessions[1].attributes.volunteer_count = 2;

      await createReportingStore(firestore).save([{
        metricId: volunteerMetric, date, source: "Staff correction",
        value: 14, expectedRevision: 1,
      }], {uid: "human-editor"}, async () => ({financeEdit: false}));
      assert.deepEqual((await syncChildrenCheckIns(options)).weeks[0],
          week(date, "skipped", "preserved"));
      assert.equal(firestore.records.get(volunteers).value, 14);

      responses["event_times/4002/location_event_times"] = page([
        room("5005", "1046111", 4, 1),
      ]);
      await assert.rejects(syncChildrenCheckIns(options), /did not reconcile/);
      assert.equal(firestore.records.get(volunteers).value, 14);
    });

test("an overridden children's event uses only its configured volunteer rooms",
    async () => {
      const date = "2026-03-01";
      const startsAt = `${date}T15:00:00Z`;
      const responses = {
        "events/1001": eventResponse,
        "events/1001/locations": page([...currentRooms.data,
          location("1046133"), location("1046136")]),
        "events/1001/event_periods": page([period("3001", 5, 1, startsAt)], {
          included: [time("4001", "3001", startsAt, 5, 1, event, 1)],
        }),
        "event_times/4001/location_event_times": page([
          room("5001", "2001", 2, 0), room("5002", "2003", 1, 1),
          room("5003", "1046133", 1, 0), room("5004", "1046136", 1, 0),
        ]),
      };
      const scopes = [[undefined, 1], ["2003", 3]];
      for (const [volunteerLocationIds, total] of scopes) {
        const firestore = new MemoryReportingFirestore();
        const result = await syncChildrenCheckIns({...config, firestore,
          lookbackWeeks: 1, volunteerLocationIds,
          fetchPage: fetchFrom(responses),
        });
        assert.deepEqual(result.weeks, [week(date, "added", "added")]);
        assert.equal(firestore.records.get(rowPath(date)).value, 2);
        assert.equal(firestore.records.get(rowPath(date,
            "children-volunteers")).value, total);
      }
    });

test("invalid scope fails before reads and a custom event needs custom rooms",
    async () => {
      for (const overrides of [
        {eventId: "1001", locationIds: undefined},
        {eventId: "1001/locations"}, {locationIds: "2001,"}, {lookbackWeeks: 9},
        {volunteerLocationIds: "2003,"}, {volunteerLocationIds: "2001,2003"},
      ]) {
        let reads = 0;
        await assert.rejects(syncChildrenCheckIns({...config, ...overrides,
          fetchPage: () => reads++}), /REPORTING_PCO_CHILDREN_CHECK_INS/);
        assert.equal(reads, 0);
      }
    });

test("configured children's volunteer rooms must be leaves of their event",
    async () => {
      for (const volunteerLocationIds of ["2004", "2005"]) {
        const firestore = new MemoryReportingFirestore();
        const requests = [];
        const responses = {"events/1001": eventResponse,
          "events/1001/locations": currentRooms};
        await assert.rejects(syncChildrenCheckIns({...config, firestore,
          volunteerLocationIds, fetchPage: fetchFrom(responses, requests),
        }), /did not confirm the volunteer rooms/);
        assert.equal(requests.length, 2);
        assert.equal(firestore.records.size, 0);
      }
    });

test("an inaccessible event or mismatched room never publishes a zero",
    async () => {
      for (const responses of [
        {"events/1001": {data: null}},
        {"events/1001": eventResponse,
          "events/1001/locations": page([location("2001"),
            location("2002", "Folder")])},
        {"events/1001": eventResponse, "events/1001/locations": page([])},
      ]) {
        const firestore = new MemoryReportingFirestore();
        await assert.rejects(syncChildrenCheckIns({...config, firestore,
          fetchPage: fetchFrom(responses)}), /did not confirm/);
        assert.equal(firestore.records.size, 0);
      }
    });

test("an incomplete second Sunday prevents committing any collected values",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const responses = {
        "events/1001": eventResponse,
        "events/1001/locations": currentRooms,
        "events/1001/event_periods": page([
          period("3001", 1, 0), period("3002", 1, 0),
        ], {included: [
          time("4001", "3001", "2026-03-01T15:00:00Z", 1, 0),
          time("4002", "3002", "2026-02-22T15:00:00Z", 1, 0),
        ]}),
        "event_times/4001/location_event_times": page([
          room("5001", "2001", 1, 0),
        ]),
        "event_times/4002/location_event_times": page([]),
      };
      const options = {...config, firestore, fetchPage: fetchFrom(responses)};
      await assert.rejects(syncChildrenCheckIns(options), /did not reconcile/);
      assert.equal(firestore.records.size, 0);

      const upstream = Object.assign(new Error("confidential upstream body"),
          {status: 502});
      responses["event_times/4002/location_event_times"] = upstream;
      await assert.rejects(syncChildrenCheckIns(options), {
        message: "Planning Center Check-Ins request failed (502).",
      });
      assert.equal(firestore.records.size, 0);

      responses["event_times/4002/location_event_times"] = page([
        room("5002", "2002", 1, 0),
      ]);
      const retry = await syncChildrenCheckIns(options);
      assert.deepEqual(retry.weeks.map(({status}) => status),
          ["added", "added", "missing"]);
    });

test("invalid aggregate links and partial included data cannot be counted",
    async () => {
      for (const [periodPage, expected] of [
        [page([period("3001", 0, 0)], {included: []}), /incomplete/],
        [page([period("3001", 2, 1)], {included: [
          time("4001", "3001", "2026-03-01T15:00:00Z", 1, 1),
        ]}), /did not reconcile/],
        [page([period("3001", 0, 0)], {total: 2,
          next: "https://outside.example/check-ins/v2/events/1001/event_periods?offset=1"}),
        /invalid page link/],
        [page([period("3001", 0, 0)], {total: 2, next: "?offset=2"}),
          /invalid page link/],
        [page([period("3001", 0, 0)], {total: 2,
          next: "?offset=1&include=event"}), /invalid page link/],
      ]) {
        const firestore = new MemoryReportingFirestore();
        const requests = [];
        const responses = {"events/1001": eventResponse,
          "events/1001/locations": currentRooms,
          "events/1001/event_periods": periodPage};
        await assert.rejects(syncChildrenCheckIns({...config, firestore,
          fetchPage: fetchFrom(responses, requests)}), expected);
        assert.equal(requests.length, 3);
        assert.equal(firestore.records.size, 0);
      }
    });

test("a forward-linked session is sufficient when reverse links are omitted",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const sunday = period("3001", 2, 0);
      sunday.relationships.event_times = {data: [
        {type: "EventTime", id: "4001"},
      ]};
      const service = time("4001", "3001", "2026-03-01T15:00:00Z", 2, 0);
      delete service.relationships;
      const other = period("3002", 0, 0, "2026-03-04T23:00:00Z");
      const responses = {
        "events/1001": eventResponse,
        "events/1001/locations": currentRooms,
        "events/1001/event_periods": page([sunday, other], {
          included: [service],
        }),
        "event_times/4001/location_event_times": page([
          room("5001", "2001", 2, 0),
        ]),
      };
      const options = {...config, firestore, fetchPage: fetchFrom(responses)};
      assert.deepEqual((await syncChildrenCheckIns(options)).weeks, [
        week("2026-03-01", "added"),
        week("2026-02-22", "missing"),
        week("2026-02-15", "missing"),
      ]);
      responses["events/1001/event_periods"] = page([sunday, other]);
      await assert.rejects(syncChildrenCheckIns(options), /incomplete/);
      assert.equal(firestore.records.size, 2);
    });

function studentResponses(eventId, periodPage) {
  return {
    [`events/${eventId}`]: {data: {...eventResponse.data, id: eventId}},
    [`events/${eventId}/event_periods`]: periodPage,
  };
}

test("Wednesday student sessions use their completed Chicago calendar date",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const requests = [];
      const eventId = "675962";
      const first = time("4001", "3001", "2026-03-05T00:30:00Z", 15, 3,
          eventId, 10);
      const second = time("4002", "3001", "2026-03-05T05:59:59Z", 2, 1,
          eventId);
      const responses = studentResponses(eventId, page([
        period("3001", 18, 5, "2026-03-04T23:30:00Z", eventId),
      ], {included: [
        first,
        second,
        time("4003", "3001", "2026-03-05T06:00:00Z", 1, 1, eventId, 99),
      ], total: 3, next: "?offset=1"}));
      responses[`events/${eventId}/event_periods?offset=1`] = page([
        period("3002", 0, 0, "2026-02-25T23:30:00Z", eventId),
        period("3003", 99, 0, "2026-03-11T23:30:00Z", eventId),
      ], {included: [
        time("4004", "3002", "2026-02-26T00:30:00Z", 0, 0, eventId, 0),
        time("4005", "3003", "2026-03-12T00:30:00Z", 99, 0, eventId, 5),
      ], total: 3});
      const options = {firestore, day: "wednesday",
        fetchPage: fetchFrom(responses, requests),
        now: new Date("2026-03-12T04:59:59Z")};
      assert.deepEqual(await syncStudentCheckIns(options), {
        status: "synced", weeks: [
          week("2026-03-04", "added"),
          week("2026-02-25", "added", "added"),
          week("2026-02-18", "missing"),
        ],
      });
      const path = (date) => rowPath(date, "students-wednesday");
      const volunteerMetric = "students-wednesday-volunteers";
      const volunteerPath = (date) => rowPath(date, volunteerMetric);
      assert.equal(firestore.records.get(path("2026-03-04")).value, 21);
      assert.equal(firestore.records.get(path("2026-02-25")).value, 0);
      assert.equal(firestore.records.get(volunteerPath("2026-02-25")).value, 0);
      assert.equal(firestore.records.has(volunteerPath("2026-03-04")), false);
      assert.equal(firestore.records.size, 6);
      assert.equal(requests.length, 3);
      for (const {searchParams} of requests.slice(1)) {
        assert.equal(searchParams.get("include"), "event_times");
        assert.ok(searchParams.get("fields[EventTime]").split(",")
            .includes("volunteer_count"));
        assert.equal(searchParams.get("where[ends_at][gte]"),
            "2026-02-18T00:00:00Z");
      }

      second.attributes.volunteer_count = 4;
      const afterMidnight = await syncStudentCheckIns({...options,
        now: new Date("2026-03-12T05:00:00Z")});
      assert.deepEqual(afterMidnight.weeks, [
        week("2026-03-11", "added", "added"),
        week("2026-03-04", "skipped", "added"),
        week("2026-02-25", "skipped", "skipped"),
      ]);
      assert.equal(firestore.records.get(path("2026-03-11")).value, 99);
      assert.equal(firestore.records.get(volunteerPath("2026-03-11")).value, 5);
      assert.equal(firestore.records.get(volunteerPath("2026-03-04")).value,
          14);
    });

test("Sunday student counts refresh only their own scope and preserve edits",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const metricId = "students-sunday";
      const date = "2026-03-01";
      const startsAt = date + "T15:00:00Z";
      const options = {firestore, day: "sunday", now, lookbackWeeks: 1};
      const sync = (id, count, volunteer, eventId) => syncStudentCheckIns({
        ...options, eventId,
        fetchPage: fetchFrom(studentResponses(id, page([
          period("3001", count, 1, startsAt, id),
        ], {included: [
          time("4001", "3001", startsAt, count, 1, id, volunteer),
        ]}))),
      });
      const path = rowPath(date, metricId);
      const volunteerMetric = "students-sunday-volunteers";
      const volunteerPath = rowPath(date, volunteerMetric);
      assert.deepEqual((await sync("896600", 8, 0)).weeks,
          [week(date, "added", "added")]);
      const original = firestore.records.get(path);
      assert.equal(original.value, 9);
      assert.equal(original.source, "Planning Center Check-Ins");
      assert.match(original.scopeKey, /^[a-f0-9]{64}$/);
      const volunteerScope = firestore.records.get(volunteerPath).scopeKey;
      assert.match(volunteerScope, /^[a-f0-9]{64}$/);
      assert.notEqual(volunteerScope, original.scopeKey);
      assert.equal(firestore.records.get(volunteerPath).value, 0);
      assert.deepEqual((await sync("1001", 2, 5, "1001")).weeks,
          [week(date, "preserved", "preserved")]);
      assert.deepEqual((await sync("896600", 7, 5, " 896600 ")).weeks,
          [week(date, "changed", "changed")]);
      assert.equal(firestore.records.get(path).scopeKey, original.scopeKey);
      assert.equal(firestore.records.get(path).value, 8);
      assert.equal(firestore.records.get(volunteerPath).scopeKey,
          volunteerScope);
      assert.equal(firestore.records.get(volunteerPath).value, 5);

      const save = (changes) => createReportingStore(firestore).save([{
        metricId, date, source: "Staff correction", ...changes,
      }], {uid: "human-editor"}, async () => ({financeEdit: false}));
      await save({value: 8, note: "Holiday weekend", expectedRevision: 2});
      await save({metricId: volunteerMetric, value: 5, note: "Volunteer note",
        expectedRevision: 2});
      assert.deepEqual((await sync("896600", 9, 6)).weeks,
          [week(date, "changed", "changed")]);
      assert.equal(firestore.records.get(path).value, 10);
      assert.equal(firestore.records.get(path).note, "Holiday weekend");
      assert.equal(firestore.records.get(volunteerPath).note, "Volunteer note");
      await save({value: 11, expectedRevision: 4});
      await save({metricId: volunteerMetric, value: 7, expectedRevision: 4});
      assert.deepEqual((await sync("896600", 20, 8)).weeks,
          [week(date, "preserved", "preserved")]);
      assert.equal(firestore.records.get(path).value, 11);
      assert.equal(firestore.records.get(path).updatedByUid, "human-editor");
      assert.equal(firestore.records.get(volunteerPath).value, 7);
      assert.equal(firestore.records.get(volunteerPath).attendanceScopeKey,
          original.scopeKey);
    });

test("student sync validates its scope and event before collecting sessions",
    async () => {
      const firestore = new MemoryReportingFirestore();
      let reads = 0;
      const options = {firestore, day: "sunday", now, fetchPage: () => reads++};
      for (const [overrides, message] of [
        [{day: "thursday"}, /Choose Sunday or Wednesday/],
        [{eventId: "896600/locations"}, /STUDENTS_SUNDAY_CHECK_INS_EVENT_ID/],
        [{lookbackWeeks: 9}, /STUDENTS_CHECK_INS_LOOKBACK_WEEKS/],
      ]) {
        await assert.rejects(syncStudentCheckIns({...options, ...overrides}),
            message);
      }
      assert.equal(reads, 0);
      const responses = studentResponses("896600", page([]));
      responses["events/896600"].data.attributes = {
        archived_at: now.toISOString(),
      };
      const requests = [];
      await assert.rejects(syncStudentCheckIns({...options,
        fetchPage: fetchFrom(responses, requests),
      }), /did not confirm the Check-Ins event/);
      assert.equal(requests.length, 1);
      assert.equal(firestore.records.size, 0);
    });

test("an incomplete student page prevents writes from earlier pages",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const eventId = "896600";
      const firstStart = "2026-03-01T15:00:00Z";
      const secondStart = "2026-02-22T15:00:00Z";
      const responses = studentResponses(eventId, page([
        period("3001", 20, 1, firstStart, eventId),
      ], {included: [time("4001", "3001", firstStart, 20, 1, eventId)],
        total: 2, next: "?offset=1"}));
      const second = period("3002", 0, 0, secondStart, eventId);
      second.relationships.event_times = {
        data: [{type: "EventTime", id: "4002"}],
      };
      const key = `events/${eventId}/event_periods?offset=1`;
      const options = {firestore, day: "sunday", now,
        fetchPage: fetchFrom(responses)};
      for (const included of [undefined,
        [time("4002", "3002", secondStart, 0, null, eventId)],
        ...[-1, 1.5, null, "0"].map((count) =>
          [time("4002", "3002", secondStart, 0, 0, eventId, count)]),
      ]) {
        responses[key] = page([second], {included, total: 2});
        await assert.rejects(syncStudentCheckIns(options), /incomplete/);
        assert.equal(firestore.records.size, 0);
      }
      responses[key] = page([second], {total: 2,
        included: [time("4002", "3002", secondStart, 0, 0, eventId)]});
      assert.deepEqual((await syncStudentCheckIns(options)).weeks, [
        week("2026-03-01", "added"),
        week("2026-02-22", "added"),
        week("2026-02-15", "missing"),
      ]);
    });
