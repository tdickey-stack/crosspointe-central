import assert from "node:assert/strict";
import test from "node:test";
import {createReportingStore} from "./store.js";
import {
  MemoryReportingFirestore as memoryReportingFirestore,
} from "./testing/memory-firestore.js";

const date = "2026-11-30";
const metricId = "creative-yt-net";
const values = (value) => ({date, values: {[metricId]: value}});

test("native sync supersedes a tracker cell and preserves edits", async () => {
  const db = memoryReportingFirestore();
  const store = createReportingStore(db);
  const put = (source, id, value) =>
    store.saveCreativeSnapshot(source, id, values(value));
  assert.deepEqual(await put("sheet", "tracker", -2), {added: 1});
  assert.deepEqual(await put("youtube", "church", -2), {changed: 1});
  assert.deepEqual(await put("sheet", "tracker", 6), {preserved: 1});
  assert.deepEqual(await put("youtube", "church", -2), {skipped: 1});
  assert.deepEqual(await put("youtube", "other", 6), {preserved: 1});
  const edit = {metricId, date, value: 0, expectedRevision: 2,
    source: "manual"};
  await store.save([edit],
      {uid: "editor"}, async () => ({edit: true}));
  assert.deepEqual(await put("youtube", "church", -5), {preserved: 1});
  assert.deepEqual(await put("sheet", "tracker", 3), {preserved: 1});
  const path = "centralReportingObservations/" + metricId + "_" + date;
  assert.equal(db.records.get(path).value, 0);
  assert.equal(db.records.get(path + "/history/2").source, "YouTube Analytics");
});

test("Creative sources only write their own valid inputs", async () => {
  const db = memoryReportingFirestore();
  const store = createReportingStore(db);
  for (const [source, figures] of [
    ["ga4", {"creative-web-users": 5, [metricId]: 7}],
    ["sheet", {"creative-web-users": 5, "creative-yt-engagement": 12}],
    ["sheet", {offering: 1}],
    ["facebook", {"creative-fb-follows": -1}],
  ]) {
    await assert.rejects(store.saveCreativeSnapshot(source, "church",
        {date, values: figures}));
  }
  const midMonth = {...values(4), date: "2026-11-15"};
  await assert.rejects(
      store.saveCreativeSnapshot("youtube", "church", midMonth),
      /last day of the reporting month/);
  assert.equal(db.records.size, 0);
});

test("manual entries require a fully elapsed month, including at month end",
    async () => {
      const store = createReportingStore(memoryReportingFirestore(),
          () => "2026-12-31");
      for (const date of ["2026-12-31", "2027-01-31"]) {
        const entry = {metricId, date, value: -2, expectedRevision: 0,
          source: "manual"};
        await assert.rejects(store.save([entry], {uid: "editor"},
            async () => ({edit: true})), /completed calendar month/);
      }
    });

test("protecting a metric leaves other tracker figures eligible to sync",
    async () => {
      const db = memoryReportingFirestore();
      const store = createReportingStore(db);
      await store.updatePlacement({
        metricId: "creative-web-users", expectedRevision: 0, featured: false,
        boards: ["Creative", "Stewardship"],
      }, {uid: "manager"}, async () => ({manage: true, financeEdit: true}));
      assert.deepEqual(await store.saveCreativeSnapshot("sheet", "tracker", {
        date, values: {"creative-web-users": 7, "creative-fb-views": 82},
      }), {added: 1, preserved: 1});
    });
