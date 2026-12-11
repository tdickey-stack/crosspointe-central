/* eslint-disable require-jsdoc */

import assert from "node:assert/strict";
import test from "node:test";
import {syncChildrenCheckIns} from "./check-ins-sync.js";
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

function period(id, regular, guest, startsAt = "2026-03-01T15:00:00Z") {
  return {type: "EventPeriod", id, attributes: {
    starts_at: startsAt, regular_count: regular, guest_count: guest,
  }, relationships: {event: link("Event", event)}};
}

function time(id, periodId, startsAt, regular, guest) {
  return {type: "EventTime", id, attributes: {
    starts_at: startsAt, regular_count: regular, guest_count: guest,
  }, relationships: {
    event: link("Event", event), event_period: link("EventPeriod", periodId),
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

function rowPath(date) {
  return `centralReportingObservations/children-check-ins_${date}`;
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
        {date: "2026-03-01", status: "added"},
        {date: "2026-02-22", status: "added"},
        {date: "2026-02-15", status: "missing"},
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
      assert.deepEqual(result.weeks, [{date: "2026-03-08", status: "added"}]);
      assert.equal(firestore.records.get(rowPath("2026-03-08")).value, 2);
    });

test("the verified CrossPointe event and rooms are enabled by default",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const requests = [];
      const defaultEvent = "505265";
      const defaultRooms = ["1046102", "1046111", "1046115", "1046116",
        "1046117", "1046118", "1046125", "1046128", "1046129", "1046130",
        "1046131", "1046132"];
      const fetchPage = fetchFrom({
        "events/505265": {data: {...eventResponse.data, id: defaultEvent}},
        "events/505265/locations": page(defaultRooms.map((id) => location(id))),
        "events/505265/event_periods": page([]),
      }, requests);
      const result = await syncChildrenCheckIns({firestore, fetchPage, now});
      assert.equal(requests.length, 3);
      assert.equal(result.weeks.length, 3);
      assert.ok(result.weeks.every(({status}) => status === "missing"));
      assert.equal(firestore.records.size, 0);
    });

test("invalid scope fails before reads and a custom event needs custom rooms",
    async () => {
      for (const overrides of [
        {eventId: "1001", locationIds: undefined},
        {eventId: "1001/locations"}, {locationIds: "2001,"}, {lookbackWeeks: 9},
      ]) {
        let reads = 0;
        await assert.rejects(syncChildrenCheckIns({...config, ...overrides,
          fetchPage: () => reads++}), /REPORTING_PCO_CHILDREN_CHECK_INS/);
        assert.equal(reads, 0);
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
        {date: "2026-03-01", status: "added"},
        {date: "2026-02-22", status: "missing"},
        {date: "2026-02-15", status: "missing"},
      ]);
      responses["events/1001/event_periods"] = page([sunday, other]);
      await assert.rejects(syncChildrenCheckIns(options), /incomplete/);
      assert.equal(firestore.records.size, 2);
    });
