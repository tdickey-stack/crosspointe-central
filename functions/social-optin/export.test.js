import {test} from "node:test";
import assert from "node:assert/strict";
import {createConsentExport} from "./export.js";

const doc = {status: "confirmed", address: "guest@example.com",
  source: "NEXT", confirmedAt: {toDate: () => new Date(0)}};
async function run(allowed, records, method = "POST", topic = "next") {
  let read = false;
  const db = {collection(name) {
    assert.equal(name, "centralSocialEmailConsents");
    read = true;
    return this;
  }, where(...args) {
    assert.deepEqual(args, ["status", "==", "confirmed"]);
    return this;
  }, select(...args) {
    assert.ok(args.includes("confirmedAt"));
    return this;
  }, async get() {
    return {docs: records.map((item) => ({data: () => item}))};
  }};
  const handler = createConsentExport({db, authorize: async () => allowed});
  const res = {code: 200, set() {}, status(code) {
    this.code = code;
    return this;
  }, json(data) {
    this.data = data;
  }};
  await handler({method, body: {action: "exportConfirmed", topic}}, res);
  return {read, code: res.code, data: res.data};
}

test("consent export requires POST and Integrations admin", async () => {
  for (const args of [[false, [doc]], [true, [doc], "GET"]]) {
    assert.equal((await run(...args)).read, false);
  }
  assert.deepEqual((await run(true, [doc])).data.rows, [
    {address: doc.address, confirmedAt: "1970-01-01T00:00:00.000Z"},
  ]);
});

test("a malformed or suppressed record fails closed", async () => {
  for (const change of [{status: "unsubscribed"}, {address: "a\nb@c.org"},
    {confirmedAt: null}]) {
    assert.equal((await run(true, [{...doc, ...change}])).code, 503);
  }
});

test("separates lists and excludes mobile numbers from NEXT", async () => {
  const rows = [{...doc, mobile: "+14055550101"}, {...doc, topic: "newsletter",
    address: "second@example.org", mobile: "+14055550100", smsConsent: false,
    smsStatus: "skipped"}];
  const result = await run(true, rows, "POST", "newsletter");
  assert.equal(result.data.rows.length, 1);
  assert.equal(result.data.rows[0].smsConsent, false);
  const next = await run(true, rows);
  assert.equal(next.data.rows.length, 1);
  assert.equal(next.data.rows[0].mobile, undefined);
  assert.equal((await run(true, rows, "POST", "other")).read, false);
});
