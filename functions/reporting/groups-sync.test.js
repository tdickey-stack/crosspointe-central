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

test("an empty or invalid configuration makes no external reads", async () => {
  assert.deepEqual(await syncGroupsReporting(), {status: "disabled"});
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
        "group_types/7007": {data: {type: "GroupType", id: "7007"}},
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

      assert.deepEqual(await syncGroupsReporting(options), {
        status: "synced", date: localDate,
        observations: statuses("added", "added", "added"),
      });
      assert.equal(requests.length, 9);
      const nextGroupsUrl = requests[4];
      assert.equal(nextGroupsUrl.searchParams.get("per_page"), "100");
      assert.equal(nextGroupsUrl.searchParams.get("where[archive_status]"),
          "include");
      assert.equal(requests[7].searchParams.get("fields[Membership]"),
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
      assert.equal(firestore.records.size, 6);
      assert.doesNotMatch(JSON.stringify([...firestore.records]),
          /"(?:5555|6666|8008|9010|1001|2002|7007)"/);
    });

test("scope keys ignore order, spaces, and duplicate configuration IDs",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const fetchPage = fetchFrom({
        "groups/1001": {data: group("1001", 0)},
        "groups/2002": {data: group("2002", 0)},
        "groups/1001/memberships": page([]),
        "groups/2002/memberships": page([]),
        "group_types/7007": {data: {type: "GroupType", id: "7007"}},
        "group_types/7008": {data: {type: "GroupType", id: "7008"}},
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
      assert.equal(observations.length, 6);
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
      assert.equal(firestore.records.size, 6);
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
      assert.equal(firestore.records.size, 7);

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
          "group_types/7007": {data: {type: "GroupType", id: "7007"}},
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
