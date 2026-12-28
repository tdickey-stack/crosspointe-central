import {test} from "node:test";
import assert from "node:assert/strict";
import {createBibleHandler} from "../functions/bible-handler.js";

const query = {version: "ESV", book: "JHN", chapter: "3"};
const req = {method: "GET", headers: {host: "central.crosspointe.tv"}, query};
async function send(handler, request = req) {
  const res = {
    headers: {}, set(k, v) { this.headers[k] = v; },
    status(status) { this.code = status; return this; },
    json(body) { this.body = JSON.parse(JSON.stringify(body)); },
  };
  await handler(request, res);
  assert.match(res.headers["Cache-Control"], /no-store/);
  return res;
}
test("limits method, host, origin, chapter and version before provider calls", async () => {
  let calls = 0;
  const handler = createBibleHandler({load: () => calls++});
  for (const patch of [{version: "NIV"}, {chapter: "22"}, {chapter: "3.1"},
    {book: "__proto__"}, {chapter: ["1"]}, {book: "JUD", chapter: "2"}]) {
    assert.equal((await send(handler, {...req, query: {...query, ...patch}})).code, 400);
  }
  assert.equal((await send(handler, {...req, method: "POST"})).code, 405);
  for (const headers of [{host:"example.com"}, {...req.headers, "sec-fetch-site":"cross-site"}]) {
    assert.equal((await send(handler, {...req, headers})).code, 403);
  }
  assert.equal(calls, 0);
});
test("coalesces in-flight reads, allows fresh retries and excludes private fields", async () => {
  let calls = 0;
  const handler = createBibleHandler({load: async (params) => {
    calls++;
    assert.deepEqual(params, {...query, chapter: 3});
    return {verses:[{number:1,text:"fixture"}], copyright:"notice", trackingId:"abc", secret:"private"};
  }});
  const [a, b] = await Promise.all([send(handler), send(handler)]);
  assert.equal(calls, 1);
  assert.equal(a.code, 200);
  assert.deepEqual(a.body,b.body);
  assert.equal(a.body.secret, undefined);
  assert.equal(a.body.trackingId, undefined);
  await send(handler);
  assert.equal(calls, 2);
});
test("safe errors and throttling", async () => {
  for (const [code, expected] of [["ESV_DISPLAY_LIMIT",422], ["PROVIDER_LIMIT",429],
    ["VERSION_UNAVAILABLE",503], ["UNKNOWN",502]]) {
    const handler = createBibleHandler({load: () => {throw Object.assign(Error("private"), {code});}});
    const res = await send(handler);
    assert.equal(res.code, expected);
    assert.doesNotMatch(JSON.stringify(res.body), /private/);
  }
  assert.equal((await send(createBibleHandler({allow:()=>false}))).code,429);
});
test("concurrent readers on church Wi-Fi share the same upstream quota slot", async () => {
  let used = 0;
  const handler = createBibleHandler({
    allow: () => ++used === 1,
    load: async () => ({verses: [{number: 1, text: "fixture"}]}),
  });
  const results = await Promise.all(Array.from({length: 120}, () => send(handler)));
  assert.equal(used, 1);
  assert.ok(results.every((r) => r.code === 200));
});

test("non-cleared providers cannot be requested through the public endpoint", async () => {
  let calls = 0;
  const handler = createBibleHandler({load: () => calls++});
  for (const version of ["KJV", "NKJV", "NLT", "CSB", "NET"]) {
    const result = await send(handler, {...req, query: {...query, version}});
    assert.equal(result.code, 400);
  }
  assert.equal(calls, 0);
});
