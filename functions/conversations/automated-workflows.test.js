import assert from "node:assert/strict";
import test from "node:test";
import {createAutomatedWorkflows} from "./automated-workflows.js";

const api = "https://api.getclearstream.com/v1/";
const mobile = "+14055550100";
const address = "guest@example.org";
const input = {mobile, address, confirmed: true, workflowId: "12"};
const subscriber = {mobile_number: mobile, email: " Guest@Example.ORG ",
  status: "ACTIVE", email_status: "ACTIVE",
  opted_out_at: null, deleted_at: null};
const workflow = {id: 12, name: "Welcome", header: "private", mobile, address};
const first = {current_page: 1, pages: 1, count: 1, total: 1, data: [workflow]};
const catalogUrl = api + "workflows?limit=100&page=1";
const subscriberUrl = api + "subscribers/" + mobile;
const enrollmentUrl = api + "workflows/12/subscribers";

function fixture(options = {}) {
  const calls = [];
  const provider = createAutomatedWorkflows({
    env: {KEYWORD_WORKFLOW_ENROLLMENT: "true"},
    apiKey: () => " key ", accountId: "42", ...options.config,
    fetchImpl: async (url, init) => {
      calls.push({url, ...init});
      if (url === enrollmentUrl) {
        if (options.post) return options.post();
        return new Response(null, {status: 204});
      }
      if (url === subscriberUrl) {
        return options.lookup ? options.lookup() :
          Response.json({data: subscriber});
      }
      if (options.catalog) return options.catalog(calls.length);
      return Response.json(first);
    },
  });
  return {calls, ...provider};
}

test("catalog projects only workflow IDs and names, across every page",
    async () => {
      const f = fixture({config: {env: {}}, catalog: (page) =>
        Response.json({...first, current_page: page, pages: 2, total: 2,
          data: page === 1 ? [workflow] : [{id: 8, name: "  Care  "}]})});
      assert.deepEqual(await f.list(), [
        {id: "8", name: "Care"}, {id: "12", name: "Welcome"},
      ]);
      assert.deepEqual(f.calls.map((c) => c.url),
          [catalogUrl, api + "workflows?limit=100&page=2"]);
      for (const call of f.calls) {
        assert.equal(call.method, "GET");
        assert.equal(call.redirect, "error");
        assert.equal(call.cache, "no-store");
        assert.ok(call.signal instanceof AbortSignal);
        assert.deepEqual(call.headers, {"X-Account-Id": "42",
          "X-Api-Key": "key"});
      }
      const empty = fixture({catalog: () => Response.json({current_page: 1,
        pages: 0, data: [], total: 0, count: 0})});
      assert.deepEqual(await empty.list(), []);
    });

test("rejects incomplete, invalid or changing catalogs", async () => {
  for (const patch of [{current_page: 2}, {pages: -1}, {pages: 0},
    {count: 2}, {total: 2}, {data: null}, {data: [], pages: 2, count: 0},
    {data: [{name: "Welcome", id: "12"}]}, {data: [{name: "", id: 12}]},
    {data: [{name: mobile, id: 12}]}, {data: [{name: address, id: 12}]},
    {pages: 2, total: 2}, {pages: 2, total: 3}]) {
    const f = fixture({catalog: (call) => Response.json({...first, ...patch,
      ...(call % 2 === 0 && patch.pages === 2 ?
        {current_page: 2, total: 2} : {})})});
    await assert.rejects(f.list(),
        {message: "Clearstream automated workflows unavailable."});
    assert.deepEqual(await f.enroll(input), {status: "unavailable"});
    assert.ok(f.calls.every((c) => c.url.includes("/workflows?")));
  }
});

test("disabled gate, incomplete consent or invalid input cannot write",
    async () => {
      for (const gate of [undefined, true, "TRUE", "1", "false"]) {
        const f = fixture({config: {env: {KEYWORD_WORKFLOW_ENROLLMENT: gate}}});
        assert.equal(await f.matches(input), false);
        assert.deepEqual(await f.enroll(input), {status: "disabled"});
        assert.equal(f.calls.length, 0);
      }
      const f = fixture();
      for (const confirmed of [undefined, false, 1, "true"]) {
        assert.deepEqual(await f.enroll({...input, confirmed}),
            {status: "unconfirmed"});
      }
      for (const override of [{mobile: "4055550100"}, {mobile: "+155555"},
        {mobile: "+04445551000"}, {mobile: mobile + "/lists"},
        {mobile: "+1234567890123456"}, {address: null}, {address: "invalid"},
        {address: address + "\n"}, {address: "guest@@example.org"}]) {
        assert.equal(await f.matches({...input, ...override}), false);
        assert.deepEqual(await f.enroll({...input, ...override}),
            {status: "unavailable"});
      }
      for (const workflowId of [12, "0", "001", "12/..", "9007199254740992"]) {
        assert.deepEqual(await f.enroll({...input, workflowId}),
            {status: "unavailable"});
      }
      assert.equal(f.calls.length, 0);
    });

test("credentials and catalog failures stay private and stop before lookup",
    async () => {
      for (const config of [{apiKey: () => ""}, {accountId: "12.3"},
        {accountId: ""}, {apiKey: () => {
          throw new Error("private");
        }}]) {
        const f = fixture({config});
        await assert.rejects(f.list(),
            {message: "Clearstream automated workflows unavailable."});
        assert.equal(await f.matches(input), false);
        assert.deepEqual(await f.enroll(input), {status: "unavailable"});
        assert.equal(f.calls.length, 0);
      }
      for (const catalog of [() => new Response("private", {status: 429}),
        () => new Response("private"), () => {
          throw new Error("private");
        }]) {
        const f = fixture({catalog});
        await assert.rejects(f.list(),
            {message: "Clearstream automated workflows unavailable."});
        assert.deepEqual(await f.enroll(input), {status: "unavailable"});
        assert.deepEqual(f.calls.map((c) => c.url), [catalogUrl, catalogUrl]);
      }
      const f = fixture();
      assert.deepEqual(await f.enroll({...input, workflowId: "8"}),
          {status: "unavailable"});
      assert.deepEqual(f.calls.map((c) => c.url), [catalogUrl]);
    });

test("exact active mobile and email are checked before each enrollment",
    async () => {
      for (const override of [{mobile_number: "+14055550101"},
        {email: "guest+alias@example.org"}, {email: null}, {status: "OPTOUT"},
        {status: "INACTIVE"}, {status: "active"}, {email_status: "INACTIVE"},
        {email_status: "OPTOUT"}, {email_status: undefined},
        {opted_out_at: "2026-01-01"},
        {deleted_at: "2026-01-01"}]) {
        let contact = subscriber;
        const f = fixture({lookup: () => Response.json({data: contact})});
        assert.equal(await f.matches(input), true);
        contact = {...subscriber, ...override};
        assert.equal(await f.matches(input), false);
        assert.deepEqual(await f.enroll(input), {status: "unconfirmed"});
        assert.deepEqual(f.calls.map((c) => c.url),
            [subscriberUrl, subscriberUrl, catalogUrl, subscriberUrl]);
      }
    });

test("missing subscriber or failed lookup never creates a subscriber",
    async () => {
      for (const status of [404, 403, 500]) {
        const f = fixture({lookup: () => new Response("private", {status})});
        assert.equal(await f.matches(input), false);
        assert.deepEqual(await f.enroll(input),
            {status: status === 404 ? "unconfirmed" : "unavailable"});
        assert.ok(f.calls.every((call) => call.method === "GET"));
      }
    });

test("only posts membership with repeat prevention after fresh checks",
    async () => {
      const f = fixture();
      assert.equal(await f.matches(input), true);
      assert.deepEqual(await f.enroll(input), {status: "enrolled"});
      assert.deepEqual(f.calls.map((c) => [c.method, c.url]), [
        ["GET", subscriberUrl], ["GET", catalogUrl], ["GET", subscriberUrl],
        ["POST", enrollmentUrl],
      ]);
      const post = f.calls.at(-1);
      assert.equal(post.redirect, "error");
      assert.deepEqual(post.headers, {"X-Account-Id": "42", "X-Api-Key": "key",
        "Content-Type": "application/json"});
      assert.deepEqual(JSON.parse(post.body),
          {mobile_number: mobile, prevent_repeats: true});
    });

test("any non-204 response or ambiguous POST stays unknown without retry",
    async () => {
      for (const post of [() => new Response("private"),
        () => new Response(null, {status: 422}),
        () => new Response(null, {status: 500}), () => {
          throw new Error("private");
        }]) {
        const f = fixture({post});
        assert.deepEqual(await f.enroll(input), {status: "unknown"});
        assert.deepEqual(f.calls.map((c) => c.method), ["GET", "GET", "POST"]);
      }
    });
