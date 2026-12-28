import {test} from "node:test";
import assert from "node:assert/strict";
import {reserveEsvRequest, reserveWindow} from "../functions/bible-quota.js";
import {readChapter} from "../functions/bible-providers.js";

test("Crossway windows hold across boundaries, then expire", () => {
  for (const [field, cap, width, seconds] of [
    ["minute", 60, 1, 60], ["hour", 1000, 60, 3600], ["day", 5000, 900, 86400],
  ]) {
    const state = {[field]: [{at: 0, count: cap - 1}]};
    const last = reserveWindow(state, 900);
    assert.ok(last);
    assert.equal(reserveWindow(last, seconds * 1000), null);
    assert.ok(reserveWindow(last, (seconds + width) * 1000));
  }
});
test("shared transaction uses only time buckets and no identifiers", async () => {
  let state = {};
  const db = {doc: path => path, runTransaction: fn => fn({
    get: async () => ({data: () => state}),
    set: (ref, value) => {
      assert.equal(ref, "centralProviderLimits/crossway");
      state = value;
    },
  })};
  for (let i = 0; i < 60; i++) assert.equal(await reserveEsvRequest(db), true);
  assert.equal(await reserveEsvRequest(db), false);
  assert.deepEqual(Object.keys(state), ["minute","hour","day"]);
});
test("missing or exhausted quota never calls Crossway", async () => {
  let calls = 0;
  for (const reserve of [undefined, async () => false, async () => {throw Error();}]) {
    await assert.rejects(readChapter({book:"JHN", chapter:3, version:"ESV",
      esvKey:"fixture", reserve, fetchImpl: () => calls++}));
  }
  assert.equal(calls, 0);
});
