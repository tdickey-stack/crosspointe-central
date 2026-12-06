/* eslint-disable require-jsdoc, max-len */

import assert from "node:assert/strict";
import test from "node:test";
import {createReportingStore} from "./store.js";
import {syncReportingWorkflows} from "./pco.js";
import {listWorkflowOptions} from "./workflow-source.js";
import {MemoryReportingFirestore} from "./testing/memory-firestore.js";

const actor = {uid: "admin"};
const admin = async () => ({manage: true});
const workflow = {id: "12", name: "Welcome"};
const now = new Date("2026-03-10T16:00:00Z");
const firestore = () => new MemoryReportingFirestore();
function card(id, stage, fields) {
  return {type: "WorkflowCard", id, attributes: {stage, ...fields}};
}
function collection(data, total = data.length) {
  return {data, meta: {count: data.length, total_count: total}};
}
function sourcePage(fetchCards) {
  return (href) => {
    const path = new URL(href).pathname;
    if (path.endsWith("/cards")) return fetchCards(href);
    return {data: {type: "Workflow", id: path.split("/").at(-1),
      attributes: {name: "Workflow", archived_at: null}}};
  };
}
const week = "2026-03-08";
const priorWeek = "2026-03-01";
const value = (db, metric, date) => db.records.get("centralReportingObservations/" + metric.id + "_" + date)?.value;
const create = (store, outcome, source = workflow) =>
  store.createWorkflowMetric({ministry: "Connections", outcome}, source, actor, admin);

test("configured measures share a stage read, count recorded events across the Chicago week and preserve manual values", async () => {
  const db = firestore();
  const store = createReportingStore(db);
  const completed = await create(store, "completed");
  const removed = await create(store, "removed");
  const entered = await create(store, "entered");
  const stages = [];
  const cards = {
    completed: [card("9001", "completed", {created_at: "2026-03-02T10:15:00Z", completed_at: "2026-03-08T05:59:59Z"})],
    removed: [card("9002", "removed", {created_at: "2026-03-04T08:00:00Z", removed_at: "2026-03-08T06:00:00Z"})],
    ready: [card("9003", "ready", {created_at: "2026-03-09T16:00:00Z"})], snoozed: [],
  };
  const options = {firestore: db, now, lookbackWeeks: "1", fetchPage: sourcePage(async (href) => {
    const url = new URL(href);
    assert.equal(url.pathname, "/people/v2/workflows/12/cards");
    const stage = url.searchParams.get("where[stage]");
    stages.push(stage);
    return collection(cards[stage]);
  })};
  await syncReportingWorkflows(options);
  assert.equal(stages.length, 4);
  assert.deepEqual([value(db, completed, week), value(db, completed, priorWeek)], [0, 1]);
  assert.deepEqual([value(db, removed, week), value(db, removed, priorWeek)], [1, 0]);
  assert.deepEqual([value(db, entered, week), value(db, entered, priorWeek)], [1, 2]);
  assert.doesNotMatch(JSON.stringify([...db.records]), /9001|9002|9003/);
  const size = db.records.size;
  await syncReportingWorkflows(options);
  assert.equal(db.records.size, size);
  await store.save([{metricId: entered.id, date: week, value: 7, source: "Staff", expectedRevision: 1}], actor, admin);
  await syncReportingWorkflows(options);
  assert.equal(value(db, entered, week), 7);
});

test("an incomplete source leaves its values missing while independent workflows synchronize", async () => {
  const db = firestore();
  const store = createReportingStore(db);
  const unavailable = await create(store, "removed");
  const available = await create(store, "completed", {id: "15", name: "Baptism"});
  const run = (badPage) => syncReportingWorkflows({firestore: db, now, lookbackWeeks: "1",
    fetchPage: sourcePage(async (href) => new URL(href).pathname.endsWith("15/cards") ? collection([]) : badPage)});
  for (const page of [
    collection([card("32", "removed", {updated_at: now.toISOString()})]),
    collection([], 2),
    collection([card("1", "ready", {removed_at: now.toISOString()})]),
    {...collection([], 0), links: {next: "https://wrong.example/next"}},
  ]) {
    await assert.rejects(run(page), /workflow sync\(s\) failed/);
    assert.equal(value(db, unavailable, week), undefined);
    assert.equal(value(db, available, week), 0);
  }
});

test("pausing a workflow during a fetch prevents an in-flight write, and resuming restores collection", async () => {
  const db = firestore();
  const store = createReportingStore(db);
  const metric = await create(store, "completed");
  const toggle = (enabled, revision) => store.setWorkflowEnabled({metricId: metric.id, enabled,
    expectedRevision: revision}, actor, admin);
  const options = {firestore: db, now, lookbackWeeks: "1", fetchPage: sourcePage(async () => {
    await toggle(false, 1); return collection([]);
  })};
  await syncReportingWorkflows(options);
  assert.equal(value(db, metric, week), undefined);
  await assert.rejects(toggle(true, 1), (e) => e.status === 409);
  await toggle(true, 2);
  await syncReportingWorkflows({...options, fetchPage: sourcePage(async () => collection([]))});
  assert.equal(value(db, metric, week), 0);
});

test("workflow listing returns names and IDs and checks page completeness and target", async () => {
  const row = (id, name) => ({type: "Workflow", id, attributes: {name, archived_at: null, other: "secret"}});
  let calls = 0;
  const fetchPage = async (href) => {
    const url = new URL(href);
    assert.equal(url.searchParams.get("filter"), "not_archived");
    assert.equal(url.searchParams.get("fields[Workflow]"), "name,archived_at");
    if (!calls++) return {...collection([row("12", "Welcome")], 2), links: {next: "?offset=1"}};
    assert.equal(url.searchParams.get("offset"), "1");
    return collection([row("15", "Baptism")], 2);
  };
  assert.deepEqual(await listWorkflowOptions(fetchPage), [{id: "15", name: "Baptism"}, workflow]);
  await assert.rejects(listWorkflowOptions(async () => ({...collection([row("12", "Welcome")], 2),
    links: {next: "https://example.org/?offset=1"}})), (err) => err.status === 502);
});
