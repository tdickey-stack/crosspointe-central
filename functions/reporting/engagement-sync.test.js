import assert from "node:assert/strict";
import test from "node:test";
import {visitMetrics} from "./visit-metrics.js";
import {syncEngagement} from "./engagement-sync.js";
import {createReportingStore} from "./store.js";
import {MemoryReportingFirestore} from "./testing/memory-firestore.js";

const visit = (personId, date, session = "children") =>
  ({personId, date, session});

test("distinct days, cumulative returns and visit milestones at day 90", () => {
  const rows = [
    ...["2026-01-01", "2026-01-01", "2026-01-31", "2026-02-02",
      "2026-03-31", "2026-04-01", "2026-04-02"].map((d) => visit("a", d)),
    visit("b", "2026-01-01"), visit("b", "2026-03-02"),
    visit("c", "2026-01-01"), visit("c", "2026-04-01"),
    visit("d", "2026-01-01"), visit("d", "2026-04-02"),
  ];
  const {cohorts} = visitMetrics(rows.reverse(), "2026-06-01");
  assert.deepEqual(cohorts, [{date: "2026-01-01", scope: "children",
    first: 4, d30: 1, d60: 2, d90: 3, third: 1, fourth: 1, fifth: 1,
    returns: 6, engaged: 1, fromChildren: 0}]);
});

test("students count once across days with separate session views", () => {
  const {cohorts, crossover} = visitMetrics([
    visit("a", "2025-01-05"), visit("a", "2026-03-08", "sunday"),
    visit("a", "2026-03-11", "wednesday"),
    visit("a", "2026-03-11", "wednesday"),
    visit("b", "2026-03-08", "sunday"),
    visit("c", "2026-03-11", "wednesday"),
    visit("c", "2026-03-15", "sunday"),
  ], "2026-03-11");
  const on = (scope) => cohorts.filter((row) => row.scope === scope);
  assert.equal(on("students")[0].first, 2);
  assert.equal(on("students")[0].fromChildren, 1);
  assert.equal(on("students")[0].d30, 1);
  assert.equal(on("students")[1].first, 1);
  assert.equal(on("wednesday")[0].first, 2);
  assert.equal(on("sunday")[0].d30, 0);
  assert.deepEqual(crossover, [
    {date: "2026-03-08", sunday: 1, both: 1, wednesday: 1},
  ]);
});

test("refreshes publish aggregates, isolate failures and replace corrections",
    async () => {
      const firestore = new MemoryReportingFirestore();
      const visits = [visit("private-person", "2025-12-28"),
        visit("private-person", "2026-01-04")];
      const options = {firestore, now: new Date("2026-01-06T01:45:00Z"),
        readVisits: async () => ({visits}),
        readPlans: async () => [{date: "2026-01-04", planned: 1}]};
      const store = createReportingStore(firestore);
      const read = async (year) => (await store.list(year, {})).engagement;
      await syncEngagement(options);
      await syncEngagement(options);
      assert.equal((await read("2026")).length, 2);
      assert.equal((await read("2025"))[0].through, "2026-01-04");
      assert.equal((await read("2025"))[0].cohorts[0].d30, 1);
      assert.doesNotMatch(JSON.stringify([...firestore.records.values()]),
          /private-person|personId/);
      visits.pop();
      await assert.rejects(syncEngagement({...options,
        readPlans: async () => {
          throw new Error("unavailable");
        }}));
      assert.equal((await read("2025"))[0].cohorts[0].d30, 0);
      assert.ok((await read("2026")).some((doc) => doc.plans?.length === 1));
      visits.pop();
      await assert.rejects(syncEngagement(options), /Missing/);
      assert.equal((await read("2025"))[0].cohorts[0].first, 1);
    });
