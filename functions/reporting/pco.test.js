/* eslint-disable require-jsdoc */

import assert from "node:assert/strict";
import test from "node:test";
import {syncWorkflowReporting} from "./pco.js";
import {createReportingStore} from "./store.js";
import {MemoryReportingFirestore} from "./testing/memory-firestore.js";

const metricId = "custom-workflow-completions";
const metricPath = `centralReportingMetrics/${metricId}`;
const now = new Date("2026-03-15T05:00:00Z");
const recentWeek = "2026-03-08";
const previousWeek = "2026-03-01";
const olderWeek = "2026-02-22";
const cardsEndpoint = "https://api.planningcenteronline.com/people/v2/" +
  "workflows/123/cards";
const definition = {name: "Workflow completions", ministry: "Connections",
  cadence: "weekly", unit: "count", featured: false, boards: [], revision: 1};

function observationPath(date) {
  return `centralReportingObservations/${metricId}_${date}`;
}

function card(id, completedAt) {
  return {type: "WorkflowCard", id, attributes: {completed_at: completedAt,
    created_at: "2026-03-10T17:05:00Z"}, relationships: {
    person: {data: {type: "Person", id: "example-person-id"}},
  }};
}

function configuration(options = {}) {
  return {firestore: new MemoryReportingFirestore({[metricPath]: definition}),
    workflowId: "123", metricId, now, ...options};
}

test("a disabled sync skips Firestore and Planning Center", async () => {
  assert.deepEqual(await syncWorkflowReporting(), {status: "disabled"});
  await assert.rejects(syncWorkflowReporting({workflowId: "123"}), /Set both/);
  await assert.rejects(syncWorkflowReporting({metricId}), /Set both/);
  await assert.rejects(syncWorkflowReporting({workflowId: "123/cards",
    metricId}), /positive numeric ID/);
  await assert.rejects(syncWorkflowReporting({workflowId: "123", metricId,
    lookbackWeeks: "9"}), /must be 1 to 8/);
});

test("only an existing nonfinancial custom weekly count metric is eligible",
    async () => {
      let calls = 0;
      const fetchPage = () => calls++;
      await assert.rejects(syncWorkflowReporting(configuration({
        metricId: "first-service", fetchPage,
      })), /existing nonfinancial weekly count/);
      await assert.rejects(syncWorkflowReporting(configuration({
        metricId: "custom-missing", fetchPage,
      })), /existing nonfinancial weekly count/);
      for (const fields of [{boards: ["Finance"]}, {finance: true},
        {cadence: "monthly"}, {unit: "percent"}]) {
        const firestore = new MemoryReportingFirestore({
          [metricPath]: {...definition, ...fields},
        });
        await assert.rejects(syncWorkflowReporting(configuration({
          firestore, fetchPage,
        })), /existing nonfinancial weekly count/);
      }
      assert.equal(calls, 0);
    });

test("sync counts each completed card once across Chicago weeks and pages",
    async () => {
      const options = configuration();
      const db = options.firestore;
      const urls = [];
      options.fetchPage = async (url) => {
        urls.push(new URL(url));
        if (urls.length === 1) {
          return {data: [
            card("before-dst-week", "2026-03-08T05:59:59.999Z"),
            card("first-of-week", "2026-03-08T06:00:00Z"),
            card("incomplete", null),
          ], links: {next: "?offset=100"}};
        }
        return {data: [
          card("first-of-week", "2026-03-08T06:00:00Z"),
          card("last-of-week", "2026-03-15T04:59:59.999Z"),
          card("current-week", "2026-03-15T05:00:00Z"),
          card("older", "2026-02-10T06:00:00Z"),
        ], included: [{type: "Person", id: "example-person-id"}]};
      };

      assert.deepEqual(await syncWorkflowReporting(options), {
        status: "synced", weeks: [recentWeek, previousWeek, olderWeek]
            .map((date) => ({date, status: "added"})),
      });
      assert.equal(urls.length, 2);
      assert.equal(urls[0].href, cardsEndpoint + "?per_page=100");
      assert.equal(urls[1].origin + urls[1].pathname, cardsEndpoint);
      assert.equal(urls[1].searchParams.get("offset"), "100");
      assert.equal(urls[1].searchParams.get("per_page"), "100");
      assert.equal(db.records.get(observationPath(recentWeek)).value, 2);
      assert.equal(db.records.get(observationPath(previousWeek)).value, 1);
      assert.equal(db.records.get(observationPath(olderWeek)).value, 0);
      const row = db.records.get(observationPath(recentWeek));
      assert.equal(row.source, "Planning Center");
      assert.equal(row.sourceKey, "pco-workflow:123");
      assert.equal(row.updatedByUid, "system:reporting-pco");
      assert.deepEqual(db.records.get(observationPath(recentWeek) +
        "/history/1"), row);
      assert.doesNotMatch(JSON.stringify([...db.records]),
          /example-person-id|first-of-week|completed_at/);
      assert.equal(db.records.size, 7);
    });

test("a UTC Sunday that is still Chicago Saturday only syncs closed weeks",
    async () => {
      const options = configuration({now: new Date("2026-03-15T04:59:59Z"),
        lookbackWeeks: "1", fetchPage: async () => ({data: []})});
      assert.deepEqual(await syncWorkflowReporting(options), {
        status: "synced", weeks: [{date: previousWeek, status: "added"}],
      });
    });

test("sync repeats are idempotent and manual values remain authoritative",
    async () => {
      const options = configuration({lookbackWeeks: 2});
      const db = options.firestore;
      const manual = createReportingStore(db);
      await manual.save([{metricId, date: previousWeek, value: 7,
        source: "Planning Center", expectedRevision: 0}],
      {uid: "human-editor"}, async () => ({financeEdit: false}));
      const path = observationPath(recentWeek);
      const previousPath = observationPath(previousWeek);
      const data = [card("one", "2026-03-08T06:00:00Z")];
      options.fetchPage = async () => ({data});

      assert.deepEqual((await syncWorkflowReporting(options)).weeks, [
        {date: recentWeek, status: "added"},
        {date: previousWeek, status: "preserved"},
      ]);
      assert.deepEqual((await syncWorkflowReporting(options)).weeks, [
        {date: recentWeek, status: "skipped"},
        {date: previousWeek, status: "preserved"},
      ]);
      assert.equal(db.records.get(path).revision, 1);
      assert.equal(db.records.get(previousPath).value, 7);
      assert.equal(db.records.get(previousPath).updatedByUid, "human-editor");
      assert.equal(db.records.size, 5);

      data.push(card("two", "2026-03-09T06:00:00Z"));
      assert.deepEqual((await syncWorkflowReporting(options)).weeks, [
        {date: recentWeek, status: "changed"},
        {date: previousWeek, status: "preserved"},
      ]);
      assert.equal(db.records.get(path).revision, 2);
      assert.equal(db.records.get(path + "/history/1").value, 1);
      assert.equal(db.records.get(path + "/history/2").value, 2);

      await manual.save([{metricId, date: recentWeek, value: 3,
        source: "Manual count", expectedRevision: 2}],
      {uid: "human-editor"}, async () => ({financeEdit: false}));
      assert.equal((await syncWorkflowReporting(options)).weeks[0].status,
          "preserved");
      assert.equal(db.records.get(path).value, 3);
    });

test("a storage failure can be retried without duplicating audit revisions",
    async () => {
      const original = new MemoryReportingFirestore({[metricPath]: definition});
      let transactions = 0;
      const options = configuration({lookbackWeeks: 2,
        fetchPage: async () => ({data: []}),
        firestore: {...original, async runTransaction(callback) {
          if (++transactions === 2) throw new Error("Temporary store failure");
          return original.runTransaction(callback);
        }},
      });
      await assert.rejects(syncWorkflowReporting(options), /Temporary store/);
      assert.equal(original.records.get(observationPath(recentWeek)).value, 0);
      assert.equal(original.records.has(observationPath(previousWeek)), false);
      assert.deepEqual((await syncWorkflowReporting(options)).weeks, [
        {date: recentWeek, status: "skipped"},
        {date: previousWeek, status: "added"},
      ]);
      assert.equal(original.records.size, 5);
    });

test("unsafe or looping page links are rejected before fetching or writing",
    async () => {
      for (const next of [
        "http://api.planningcenteronline.com/people/v2/workflows/123/cards" +
          "?offset=100",
        "https://example.org/people/v2/workflows/123/cards?offset=100",
        "/people/v2/workflows/456/cards?offset=100",
        "/people/v2/people?offset=100",
        "?offset=100&include=person",
        "?offset=0",
      ]) {
        let calls = 0;
        const options = configuration({fetchPage: async () => {
          calls++;
          return {data: [card("one", "2026-03-09T06:00:00Z")], links: {next}};
        }});
        await assert.rejects(syncWorkflowReporting(options), /invalid.*link/);
        assert.equal(calls, 1);
        assert.equal(options.firestore.records.size, 1);
      }
    });

test("an incomplete fetch never writes partial counts or leaks API error text",
    async () => {
      let calls = 0;
      const options = configuration({fetchPage: async () => {
        if (++calls === 1) {
          return {data: [card("one", "2026-03-09T06:00:00Z")],
            links: {next: {href: cardsEndpoint + "?per_page=100&offset=100"}}};
        }
        const error = new Error("Example person name from upstream");
        error.status = 502;
        throw error;
      }});
      await assert.rejects(syncWorkflowReporting(options), {
        message: "Planning Center workflow request failed (502).",
      });
      assert.equal(calls, 2);
      assert.equal(options.firestore.records.size, 1);
    });

test("a workflow beyond the pagination limit leaves counts untouched",
    async () => {
      let calls = 0;
      const options = configuration({fetchPage: async () => ({
        data: [], links: {next: `?offset=${++calls * 100}`},
      })});
      await assert.rejects(syncWorkflowReporting(options), /exceeded.*limit/);
      assert.equal(calls, 100);
      assert.equal(options.firestore.records.size, 1);
    });
