import test from "node:test";
import assert from "node:assert/strict";
import {reviewSmsDelete, deleteNativeKeyword} from "./native-keyword.js";

const item = (id, number = "+14053744740") => ({id, name: "guide",
  longcode: number, archived_at: null, opt_in: {enabled: false, lists: []},
  workflow: {steps: [{action: {type: "autoresponse", text: "hello"}},
    {action: {type: "future_type"}}]}});
const config = {apiKey: "secret", accountId: "12", keyword: "GUIDE"};
function provider(items, options = {}) {
  const calls = [];
  const fetchImpl = async (url, request) => {
    calls.push({url, method: request.method});
    assert.ok(url.startsWith("https://api.getclearstream.com/v1/keywords"));
    if (request.method === "DELETE") {
      if (options.timeout) throw Error("timeout");
      return Response.json(options.response || {deleted: true, name: "guide"});
    }
    if (url.includes("?")) {
      return Response.json({data: items.map(({id, name}) => ({id, name})),
        current_page: 1, pages: 1, total: items.length, count: items.length,
        limit: 100});
    }
    const id = Number(url.split("/").pop());
    return Response.json({data: items.find((value) => value.id === id)});
  };
  return {fetchImpl, calls};
}

test("review resolves each same-name keyword to fresh details", async () => {
  const providerMock = provider([item(1), item(2, "+15555555555")]);
  const rows = await reviewSmsDelete({...config,
    fetchImpl: providerMock.fetchImpl});
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].steps, ["autoresponse", "other"]);
  assert.equal(rows[1].number, "+15555555555");
  assert.match(rows[0].version, /^[\w-]{43}$/);
});

test("delete verifies the selection and issues one DELETE", async () => {
  const p = provider([item(1)]);
  const [row] = await reviewSmsDelete({...config, fetchImpl: p.fetchImpl});
  const result = await deleteNativeKeyword({...config, ...row,
    fetchImpl: p.fetchImpl,
    beforeDelete: async () => {
      assert.ok(!p.calls.some((call) => call.method === "DELETE"));
    }});
  assert.deepEqual(result, {status: "deleted"});
  assert.equal(p.calls.filter((call) => call.method === "DELETE").length, 1);
});

test("a changed workflow blocks deletion before reservation", async () => {
  const original = provider([item(1)]);
  const [row] = await reviewSmsDelete({...config,
    fetchImpl: original.fetchImpl});
  const altered = item(1);
  altered.workflow.steps[0].action.text = "changed";
  const p = provider([altered]);
  await assert.rejects(deleteNativeKeyword({...config, ...row,
    fetchImpl: p.fetchImpl,
    beforeDelete: async () => assert.fail("must not reserve")}), {status: 409});
  assert.equal(p.calls.filter((call) => call.method === "DELETE").length, 0);
});

test("uncertain delete response is never retried", async () => {
  for (const options of [{timeout: true},
    {response: {deleted: true, name: "OTHER"}}]) {
    const p = provider([item(1)], options);
    const [row] = await reviewSmsDelete({...config, fetchImpl: p.fetchImpl});
    assert.deepEqual(await deleteNativeKeyword({...config, ...row,
      fetchImpl: p.fetchImpl,
      beforeDelete: async () => {}}), {status: "verify-manually"});
    assert.equal(p.calls.filter((call) => call.method === "DELETE").length, 1);
  }
});

test("a provider edit during authorization cancels before DELETE", async () => {
  const value = item(1);
  const p = provider([value]);
  const [row] = await reviewSmsDelete({...config, fetchImpl: p.fetchImpl});
  let released = false;
  await assert.rejects(deleteNativeKeyword({...config, ...row,
    fetchImpl: p.fetchImpl, beforeDelete: async () => {
      value.workflow.steps.pop();
      return async () => {
        released = true;
      };
    }}), {status: 409});
  assert.equal(released, true);
  assert.ok(!p.calls.some((call) => call.method === "DELETE"));
});
