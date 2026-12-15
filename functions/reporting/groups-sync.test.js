/* eslint-disable require-jsdoc */

import assert from "node:assert/strict";
import test from "node:test";
import {syncGroupsReporting} from "./groups-sync.js";
import {BUILTIN_METRICS} from "./model.js";
import {createReportingStore} from "./store.js";
import {MemoryReportingFirestore} from "./testing/memory-firestore.js";

const ids = ["group-members", "group-memberships", "groups-active"];
const now = new Date("2026-06-01T04:59:59Z");
const localDate = "2026-05-31";
const weeklyCoverageDocuments = 12;

function group(id, members, typeId = null, archivedAt = null) {
  return {type: "Group", id, attributes: {
    archived_at: archivedAt, memberships_count: members,
  }, relationships: {group_type: {data: typeId === null ? null :
    {type: "GroupType", id: typeId}}}};
}

function membership(id, groupId, personId, role = "member") {
  return {type: "Membership", id, attributes: {role}, relationships: {
    group: {data: {type: "Group", id: groupId}},
    person: {data: {type: "Person", id: personId}},
  }};
}

function groupType(id, name = "Other Groups") {
  return {type: "GroupType", id, attributes: {name}};
}

function meeting(id, groupId, startsAt,
    {visitors = null, canceled = false} = {}) {
  return {type: "Event", id,
    attributes: {starts_at: startsAt, visitors_count: visitors, canceled},
    relationships: {group: {data: {type: "Group", id: groupId}}},
  };
}

function attendance(id, personId, attended = true) {
  return {type: "Attendance", id, attributes: {attended}, relationships: {
    person: {data: {type: "Person", id: personId}},
  }};
}

function page(data, total = data.length, next) {
  return {data, meta: {count: data.length, total_count: total},
    links: next === undefined ? {} : {next}};
}

function fetchFrom(responses, requests = []) {
  return (href) => {
    const url = new URL(href);
    assert.equal(url.origin, "https://api.planningcenteronline.com");
    requests.push(url);
    const offset = url.searchParams.get("offset");
    const key = url.pathname.slice("/groups/v2/".length) +
      (offset ? `?offset=${offset}` : "");
    if (key === "events" && !(key in responses)) return page([]);
    if (!(key in responses)) throw new Error(`Unexpected request for ${key}`);
    const response = responses[key];
    if (response instanceof Error) throw response;
    return response;
  };
}

function rowPath(metricId, date = localDate) {
  return `centralReportingObservations/${metricId}_${date}`;
}

function statuses(...values) {
  return ids.map((metricId, index) => ({metricId, status: values[index]}));
}

test("an invalid configuration makes no external reads", async () => {
  for (const options of [
    {groupIds: "123,", groupTypeIds: "789"},
    {groupTypeIds: "789/people"},
  ]) {
    let calls = 0;
    await assert.rejects(syncGroupsReporting({...options,
      fetchPage: () => calls++}), /positive numeric IDs/);
    assert.equal(calls, 0);
  }
});

test("the sync counts overlapping groups and people once where appropriate",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const requests = [];
      const typed = group("2002", 2, "7007");
      const archived = group("4004", 1, "7007", "2026-02-01T04:00:00Z");
      const fetchPage = fetchFrom({
        "groups/1001": {data: group("1001", 1)},
        "groups/2002": {data: typed},
        "group_types/7007": {data: groupType("7007")},
        "group_types/7007/groups": page([typed], 3, {href: "?offset=1"}),
        "group_types/7007/groups?offset=1": page([
          group("3003", 0, "7007"), archived,
        ], 3),
        "groups/1001/memberships": page([
          membership("8008", "1001", "5555", "leader"),
        ]),
        "groups/2002/memberships": page([
          membership("9009", "2002", "5555"),
        ], 2, "?offset=1"),
        "groups/2002/memberships?offset=1": page([
          membership("9010", "2002", "6666"),
        ], 2),
        "groups/3003/memberships": page([]),
      }, requests);
      const options = {firestore, now, fetchPage, groupIds: "1001, 2002, 1001",
        groupTypeIds: "7007"};

      const result = await syncGroupsReporting(options);
      assert.equal(result.status, "synced");
      assert.equal(result.date, localDate);
      assert.deepEqual(result.observations,
          statuses("added", "added", "added"));
      assert.equal(requests.length, 10);
      const nextGroupsUrl = requests[4];
      assert.equal(nextGroupsUrl.searchParams.get("per_page"), "100");
      assert.equal(nextGroupsUrl.searchParams.get("where[archive_status]"),
          "include");
      assert.equal(nextGroupsUrl.searchParams.get("include"), "group_type");
      assert.equal(requests[0].searchParams.get("include"), "group_type");
      const nextMembersUrl = requests.find((url) =>
        url.pathname.endsWith("/memberships") &&
        url.searchParams.has("offset"));
      assert.equal(nextMembersUrl.searchParams.get("fields[Membership]"),
          "role,group,person");
      const values = ids.map((id) => firestore.records.get(rowPath(id)).value);
      assert.deepEqual(values, [2, 3, 3]);
      const {scopeKey} = firestore.records.get(rowPath(ids[0]));
      assert.match(scopeKey, /^[a-f0-9]{64}$/);
      for (const id of ids) {
        const row = firestore.records.get(rowPath(id));
        assert.equal(row.source, "Planning Center Groups");
        assert.equal(row.scopeKey, scopeKey);
        assert.equal(row.updatedByUid, "system:reporting-pco-groups");
        const history = firestore.records.get(rowPath(id) + "/history/1");
        assert.deepEqual(history, row);
      }
      assert.equal(firestore.records.size, 6 + weeklyCoverageDocuments);
      assert.doesNotMatch(JSON.stringify([...firestore.records]),
          /"(?:5555|6666|8008|9010|1001|2002|7007)"/);
    });

test("churchwide sync writes category snapshots and closed Chicago weeks",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const requests = [];
      const snapshotDate = "2026-11-09";
      const first = meeting("5001", "1001", "2026-11-01T05:00:00Z",
          {visitors: 2});
      const second = meeting("5002", "1001", "2026-11-08T05:59:59Z");
      const lastWeek = meeting("5003", "2002", "2026-11-01T04:59:59Z",
          {visitors: 3});
      const archived = meeting("5004", "3003", "2026-11-03T19:00:00Z");
      const zero = meeting("5005", "2002", "2026-11-04T19:00:00Z",
          {visitors: 0});
      const missing = meeting("5006", "1001", "2026-11-05T19:00:00Z");
      const currentWeek = meeting("5007", "1001", "2026-11-08T06:00:00Z");
      const firstOf90 = meeting("5008", "1001", "2026-08-12T05:00:00Z");
      const events = [first, second, lastWeek, archived, zero, missing,
        currentWeek, firstOf90,
        meeting("5009", "1001", "2026-08-12T04:59:59Z"),
        meeting("5010", "1001", "2026-11-05T19:00:00Z", {canceled: true}),
        meeting("5011", "3003", "2026-11-06T19:00:00Z"),
        meeting("5012", "1001", "2026-11-09T18:00:00Z"),
      ];
      const fetchMock = fetchFrom({
        "groups": page([group("1001", 1, "2211"), group("2002", 1, "unique"),
          group("3003", 1, "2211", "2026-11-05T00:00:00Z")]),
        "group_types": page([groupType("unique", "Unique Groups"),
          groupType("2211", " Small  Groups "),
          groupType("2212", "Support Groups")]),
        "groups/1001/memberships": page([membership("6001", "1001", "5555")]),
        "groups/2002/memberships": page([membership("6002", "2002", "5555")]),
        "events": page(events.slice(0, 3), events.length, "?offset=3"),
        "events?offset=3": page(events.slice(3), events.length),
        "events/5001/attendances": page([attendance("8001", "5555")],
            2, "?offset=1"),
        "events/5001/attendances?offset=1": page([
          attendance("8002", "6666", false),
        ], 2),
        "events/5002/attendances": page([
          attendance("8003", "5555"), attendance("8004", "7777"),
        ]),
        "events/5003/attendances": page([]),
        "events/5004/attendances": page([attendance("8005", "5555")]),
        "events/5005/attendances": page([]),
        "events/5006/attendances": page([]),
        "events/5007/attendances": page([attendance("8006", "7777")]),
        "events/5008/attendances": page([attendance("8007", "8888")]),
      }, requests);
      const fetchPage = (href) => {
        const url = new URL(href);
        if (url.pathname === "/groups/v2/groups" &&
            url.searchParams.get("include") !== "group_type") {
          // The bare API response uses a different ID for this category.
          return page([group("2002", 1, "274020")]);
        }
        return fetchMock(href);
      };

      const result = await syncGroupsReporting({firestore, fetchPage,
        now: new Date("2026-11-09T12:30:00Z")});
      const value = (metric, date = snapshotDate) =>
        firestore.records.get(rowPath(metric, date))?.value;
      assert.equal(result.date, snapshotDate);
      assert.deepEqual(result.weeks.map(({date}) => date),
          ["2026-11-07", "2026-10-31", "2026-10-24"]);
      assert.deepEqual(ids.map((id) => value(id)), [1, 2, 2]);
      assert.equal(value("groups-type-small"), 1);
      assert.equal(value("groups-type-unique"), 1);
      assert.equal(value("groups-type-support"), 0);
      assert.equal(value("groups-type-campus"), undefined);
      assert.equal(value("groups-small-members"), 1);
      assert.equal(value("groups-small-memberships"), 1);
      assert.equal(value("groups-small-attendees-90d"), 3);
      assert.equal(value("groups-small-visits-90d"), 8);
      const measures = ["groups-meetings-eligible", "groups-meetings-reported",
        "group-attendance"];
      assert.deepEqual(measures.map((id) => value(id, "2026-11-07")),
          [5, 4, 6]);
      assert.deepEqual(measures.map((id) => value(id, "2026-10-31")),
          [1, 1, 3]);
      assert.deepEqual(measures.map((id) => value(id, "2026-10-24")),
          [0, 0, undefined]);
      assert.equal(value("groups-active-adults-90d"), undefined);
      const eventPages = requests.filter((url) =>
        url.pathname === "/groups/v2/events");
      const lowerBounds = eventPages.map((url) =>
        url.searchParams.get("where[starts_at][gte]"));
      assert.deepEqual(lowerBounds,
          ["2026-08-12T00:00:00.000Z", "2026-08-12T00:00:00.000Z"]);
      assert.equal(requests.filter((url) =>
        url.pathname.endsWith("/5002/attendances")).length, 1);
      assert.doesNotMatch(JSON.stringify([...firestore.records]),
          /"(?:5555|7777|8001)"/);
    });

test("late reports refresh closed weeks and staff edits are preserved",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const store = createReportingStore(firestore);
      const metricId = "group-attendance";
      const dates = ["2026-11-07", "2026-10-31", "2026-10-24"];
      const events = [
        meeting("5001", "1001", "2026-11-05T19:00:00Z", {visitors: 2}),
        meeting("5002", "1001", "2026-10-29T19:00:00Z"),
        meeting("5003", "1001", "2026-10-22T19:00:00Z"),
      ];
      const responses = {"events": page(events),
        "groups/1001": {data: group("1001", 0)},
        "groups/1001/memberships": page([]),
        "events/5001/attendances": page([]),
        "events/5002/attendances": page([]),
        "events/5003/attendances": page([attendance("8001", "5555", false)]),
      };
      const options = {firestore, groupIds: "1001",
        fetchPage: fetchFrom(responses), now: new Date("2026-11-09T12:30:00Z")};
      const values = async () => {
        const {observations} = await store.list("2026", {finance: false});
        return dates.map((date) => observations.find((row) =>
          row.metricId === metricId && row.date === date)?.value);
      };
      await syncGroupsReporting(options);
      assert.deepEqual(await values(), [2, undefined, 0]);
      await store.save([{metricId, date: dates[0], value: 10,
        source: "Staff correction", expectedRevision: 1}],
      {uid: "editor"}, async () => ({financeEdit: false}));

      responses["events/5002/attendances"] = page([attendance("8002", "5555")]);
      responses.events = page(events.slice(0, 2));
      await syncGroupsReporting({...options,
        now: new Date("2026-11-16T12:30:00Z")});
      assert.deepEqual(await values(), [10, 1, 0]);
      responses.events = page([]);
      await syncGroupsReporting(options);
      assert.deepEqual(await values(), [10, undefined, undefined]);
      const withdrawn = rowPath(metricId, dates[1]) + "/history/2";
      assert.equal(firestore.records.get(withdrawn).value, null);
      const manual = firestore.records.get(rowPath(metricId, dates[0]));
      assert.equal(manual.updatedByUid, "editor");
      const reported = rowPath("groups-meetings-reported", dates[0]);
      const eligible = rowPath("groups-meetings-eligible", dates[1]);
      assert.equal(firestore.records.get(reported).value, 0);
      assert.equal(firestore.records.get(eligible).value, 0);
    });

test("an incomplete attendance page preserves its week's saved readings",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const date = "2026-11-07";
      const responses = {
        "groups/1001": {data: group("1001", 0)},
        "groups/1001/memberships": page([]),
        "events": page([meeting("5001", "1001", "2026-11-05T19:00:00Z",
            {visitors: 1})]),
        "events/5001/attendances": page([attendance("8001", "5555")]),
      };
      const options = {firestore, groupIds: "1001",
        fetchPage: fetchFrom(responses), now: new Date("2026-11-09T12:30:00Z")};
      await syncGroupsReporting(options);
      responses["events/5001/attendances"] = page([
        attendance("8001", "5555"),
      ], 2);
      responses["groups/1001"] = {data: group("1001", 1)};
      responses["groups/1001/memberships"] = page([
        membership("9001", "1001", "5555"),
      ]);
      await assert.rejects(syncGroupsReporting(options),
          /incomplete collection/);
      const visits = firestore.records.get(rowPath("group-attendance", date));
      assert.equal(visits.value, 2);
      assert.equal(firestore.records.get(rowPath("group-members", "2026-11-09"))
          .value, 1);
    });

test("scope keys ignore order, spaces, and duplicate configuration IDs",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const fetchPage = fetchFrom({
        "groups/1001": {data: group("1001", 0)},
        "groups/2002": {data: group("2002", 0)},
        "groups/1001/memberships": page([]),
        "groups/2002/memberships": page([]),
        "group_types/7007": {data: groupType("7007")},
        "group_types/7008": {data: groupType("7008")},
        "group_types/7007/groups": page([]),
        "group_types/7008/groups": page([]),
      });
      await syncGroupsReporting({firestore, fetchPage, now,
        groupIds: "1001,2002", groupTypeIds: "7007,7008"});
      const reordered = {firestore, fetchPage, now,
        groupIds: " 2002, 1001, 2002 ", groupTypeIds: " 7008, 7007, 7008 "};
      const replay = await syncGroupsReporting(reordered);
      assert.deepEqual(replay.observations,
          statuses("skipped", "skipped", "skipped"));
      const nextDate = new Date("2026-06-01T05:00:00Z");
      const status = await syncGroupsReporting({...reordered, now: nextDate});
      assert.equal(status.date, "2026-06-01");
      const store = createReportingStore(firestore);
      const {observations} = await store.list("2026", {finance: false});
      assert.equal(observations.filter((row) =>
        ids.includes(row.metricId)).length, 6);
      const {scopeKey} = observations[0];
      assert.match(scopeKey, /^[a-f0-9]{64}$/);
      assert.ok(observations.every((row) => row.scopeKey === scopeKey));
    });

test("a different scope cannot replace any part of a same-day snapshot",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const fetchPage = fetchFrom({
        "groups/1001": {data: group("1001", 0)},
        "groups/2002": {data: group("2002", 1)},
        "groups/1001/memberships": page([]),
        "groups/2002/memberships": page([membership("8008", "2002", "5555")]),
      });
      await syncGroupsReporting({firestore, fetchPage, now, groupIds: "1001"});
      const original = [...firestore.records];
      const result = await syncGroupsReporting({firestore, fetchPage, now,
        groupIds: "1001,2002"});
      assert.deepEqual(result.observations,
          statuses("preserved", "preserved", "preserved"));
      assert.deepEqual([...firestore.records], original);

      const later = await syncGroupsReporting({firestore, fetchPage,
        now: new Date("2026-06-01T05:00:00Z"), groupIds: "1001,2002"});
      assert.deepEqual(later.observations, statuses("added", "added", "added"));
      const originalKey = firestore.records.get(rowPath(ids[0])).scopeKey;
      const nextRow = firestore.records.get(rowPath(ids[0], later.date));
      const nextKey = nextRow.scopeKey;
      assert.match(nextKey, /^[a-f0-9]{64}$/);
      assert.notEqual(nextKey, originalKey);
    });

test("manual observations and audit revisions survive same-day replays",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const store = createReportingStore(firestore);
      const metricId = "group-members";
      await store.save([{metricId, date: localDate, value: 8,
        source: "Planning Center Groups", expectedRevision: 0}],
      {uid: "editor"}, async () => ({financeEdit: false}));
      const responses = {"groups/1001": {data: group("1001", 0)},
        "groups/1001/memberships": page([])};
      const options = {firestore, now, groupIds: "1001",
        fetchPage: fetchFrom(responses)};

      assert.deepEqual((await syncGroupsReporting(options)).observations,
          statuses("preserved", "added", "added"));
      assert.deepEqual((await syncGroupsReporting(options)).observations,
          statuses("preserved", "skipped", "skipped"));
      assert.equal(firestore.records.size, 6 + weeklyCoverageDocuments);
      responses["groups/1001"] = {data: group("1001", 1)};
      responses["groups/1001/memberships"] = page([
        membership("8008", "1001", "5555"),
      ]);
      assert.deepEqual((await syncGroupsReporting(options)).observations,
          statuses("preserved", "changed", "skipped"));
      const manualRow = firestore.records.get(rowPath(metricId));
      assert.equal(manualRow.value, 8);
      assert.equal(manualRow.updatedByUid, "editor");
      assert.equal(manualRow.scopeKey, undefined);
      assert.equal(firestore.records.get(rowPath("group-memberships") +
        "/history/2").value, 1);
      assert.equal(firestore.records.size, 7 + weeklyCoverageDocuments);

      const path = rowPath("group-memberships");
      const {scopeKey} = firestore.records.get(path);
      await store.save([{metricId: "group-memberships", date: localDate,
        value: 9, source: "Roster correction", expectedRevision: 2}],
      {uid: "editor"}, async () => ({financeEdit: false}));
      assert.deepEqual((await syncGroupsReporting(options)).observations,
          statuses("preserved", "preserved", "skipped"));
      const corrected = firestore.records.get(path);
      assert.equal(corrected.value, 9);
      assert.equal(corrected.scopeKey, scopeKey);
      assert.equal(corrected.sourceKey, undefined);
      assert.deepEqual(firestore.records.get(path + "/history/3"), corrected);
      const {observations} = await store.list("2026", {finance: false});
      assert.equal(observations.find((row) =>
        row.metricId === "group-memberships").scopeKey, scopeKey);
    });

test("the sync fails if any configured group or type cannot be confirmed",
    async () => {
      for (const [scope, responses] of [
        [{groupIds: "1001,2002"}, {
          "groups/1001": {data: group("1001", 0)},
          "groups/2002": {data: group("3003", 0)},
        }],
        [{groupTypeIds: "7007"}, {"group_types/7007": {data: null}}],
        [{groupTypeIds: "7007"}, {
          "group_types/7007": {data: groupType("7007")},
          "group_types/7007/groups": page([group("1001", 0)]),
        }],
      ]) {
        const firestore = new MemoryReportingFirestore();
        const options = {...scope, firestore, now,
          fetchPage: fetchFrom(responses)};
        await assert.rejects(syncGroupsReporting(options),
            /configured|unexpected group type/);
        assert.equal(firestore.records.size, 0);
      }
    });

test("missing or wrong membership links invalidate the entire snapshot",
    async () => {
      const noPerson = membership("8008", "2002", "5555");
      delete noPerson.relationships.person;
      for (const record of [noPerson, membership("8008", "3003", "5555")]) {
        const firestore = new MemoryReportingFirestore();
        const responses = {
          "groups/1001": {data: group("1001", 1)},
          "groups/1001/memberships": page([membership("8009", "1001", "6666")]),
          "groups/2002": {data: group("2002", 1)},
          "groups/2002/memberships": page([record]),
        };
        await assert.rejects(syncGroupsReporting({firestore, now,
          groupIds: "1001,2002", fetchPage: fetchFrom(responses)}),
        /invalid group membership/);
        assert.equal(firestore.records.size, 0);
      }
    });

test("incomplete pages and a roster count mismatch never become zero totals",
    async () => {
      const member = membership("8008", "1001", "5555");
      for (const pages of [
        {"groups/1001/memberships": {data: []}},
        {"groups/1001/memberships": page([member], 2)},
        {"groups/1001/memberships": page([member])},
        {"groups/1001/memberships": page([member], 2, "?offset=1"),
          "groups/1001/memberships?offset=1": page([], 2)},
      ]) {
        const firestore = new MemoryReportingFirestore();
        await assert.rejects(syncGroupsReporting({firestore, now,
          groupIds: "1001", fetchPage: fetchFrom({
            "groups/1001": {data: group("1001", 2)}, ...pages,
          })}), /incomplete/);
        assert.equal(firestore.records.size, 0);
      }
    });

test("unsafe, skipped, and changed-query page links are rejected", async () => {
  for (const next of [
    "https://outside.example/groups/v2/groups/1001/memberships?offset=1",
    "/groups/v2/groups/2002/memberships?offset=1",
    "?offset=2",
    "?offset=1&include=person",
  ]) {
    const firestore = new MemoryReportingFirestore();
    const requests = [];
    const responses = {"groups/1001": {data: group("1001", 2)},
      "groups/1001/memberships": page([
        membership("8008", "1001", "5555"),
      ], 2, next)};
    await assert.rejects(syncGroupsReporting({firestore, now, groupIds: "1001",
      fetchPage: fetchFrom(responses, requests)}), /invalid page link/);
    assert.equal(requests.length, 2);
    assert.equal(firestore.records.size, 0);
  }
});

test("an upstream error is sanitized and the complete sync can be retried",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const upstream = new Error("example confidential roster response");
      upstream.status = 502;
      const responses = {"groups/1001": {data: group("1001", 0)},
        "groups/1001/memberships": upstream};
      const options = {firestore, now, groupIds: "1001",
        fetchPage: fetchFrom(responses)};
      await assert.rejects(syncGroupsReporting(options), {
        message: "Planning Center Groups request failed (502).",
      });
      assert.equal(firestore.records.size, 0);
      responses["groups/1001/memberships"] = page([]);
      assert.deepEqual((await syncGroupsReporting(options)).observations,
          statuses("added", "added", "added"));
    });

test("all three observations roll back if a metric cannot be written",
    async () => {
      const metricPath = "centralReportingMetrics/groups-active";
      const firestore = new MemoryReportingFirestore({[metricPath]: {
        boards: ["Stewardship"], revision: 1,
      }});
      const responses = {"groups/1001": {data: group("1001", 0)},
        "groups/1001/memberships": page([])};
      await assert.rejects(syncGroupsReporting({firestore, now,
        groupIds: "1001", fetchPage: fetchFrom(responses)}),
      /nonfinancial monthly count/);
      assert.deepEqual([...firestore.records.keys()], [metricPath]);
    });

test("placement overrides preserve the built-in metric description",
    async () => {
      const id = "group-members";
      const builtin = BUILTIN_METRICS.find((metric) => metric.id === id);
      const store = createReportingStore(new MemoryReportingFirestore({
        [`centralReportingMetrics/${id}`]: {
          featured: false, boards: ["Pointe Groups"], revision: 1,
          description: "A stored replacement",
        },
      }));
      const {metrics} = await store.list("2026", {finance: false});
      const metric = metrics.find((candidate) => candidate.id === id);
      assert.ok(builtin.description);
      assert.equal(metric.description, builtin.description);
      assert.equal(metric.featured, false);
      assert.deepEqual(metric.boards, ["Pointe Groups"]);
    });

test("weekly first-observed joins survive transfers, absences and retries",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const run = async (day, first, second) => {
        const groups = [group("1", first.length), group("2", second.length),
          group("3", 1, null, "2026-01-01T00:00:00Z")];
        const date = "2026-06-" + String(day).padStart(2, "0");
        const responses = {"groups": page(groups), "group_types": page([])};
        for (const [index, roster] of [first, second, ["99991"]].entries()) {
          const id = String(index + 1);
          responses["groups/" + id + "/memberships"] = page(roster.map(
              (person) => membership(id + person, id, person)));
        }
        await syncGroupsReporting({firestore, fetchPage: fetchFrom(responses),
          now: new Date(date + "T14:00:00Z"), trackJoins: true});
        return firestore.records.get(rowPath("group-new-members", date));
      };
      assert.equal(await run(1, ["12345"], []), undefined);
      const added = await run(8, ["67890"], ["12345", "67890", "99991"]);
      assert.equal(added.value, 1);
      assert.deepEqual(await run(8, ["67890"], ["12345"]), added);
      assert.equal((await run(15, [], [])).value, 0);
      assert.equal((await run(22, ["67890", "12345"], ["67890"])).value, 0);
      assert.doesNotMatch(JSON.stringify([...firestore.records.values()]),
          /"12345"|"67890"|"99991"/);
    });
