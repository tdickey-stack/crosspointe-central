/* eslint-disable require-jsdoc, max-len */
import assert from "node:assert/strict";
import test from "node:test";
import {createApprovalsHandler} from "./handler.js";
import {memoryStore} from "./testing/memory-store.js";

function fixture(overrides = {}) {
  const calls = [];
  const actor = {uid: "guest", email: "guest@example.com", guest: true, canCreate: false};
  const firestore = memoryStore();
  const handler = createApprovalsHandler({firestore, access: {verifyRequest: async () => actor, requestCode: async () => ({ok: true})}, service: {execute: async (verified, command) => {
    calls.push({verified, command}); return {ok: true};
  }, list: async () => ({preferences: {email: true, pumble: false}})}, ...overrides});
  const run = async (request = {}) => {
    const response = {headers: {}, set(key, value) {
      this.headers[key] = value; return this;
    }, status(value) {
      this.statusCode = value; return this;
    }, json(value) {
      this.body = value; return this;
    }};
    await handler({method: "POST", path: "/api/approvals", headers: {}, is: () => true, body: {action: "createPackage"}, ...request}, response);
    return response;
  };
  return {run, calls, actor};
}

test("HTTP boundary uses verified actor and rejects origins, oversized input, non-JSON and unsupported methods", async () => {
  const f = fixture();
  await f.run({body: {action: "createPackage", actor: {canCreate: true, isAdmin: true}}});
  assert.deepEqual(f.calls[0].verified, f.actor);
  assert.equal((await f.run({headers: {origin: "https://attacker.example"}})).statusCode, 403);
  assert.equal((await f.run({rawBody: Buffer.alloc(512 * 1024 + 1)})).statusCode, 413);
  assert.equal((await f.run({is: () => false})).statusCode, 400);
  assert.equal((await f.run({method: "DELETE"})).statusCode, 405);
  assert.equal((await f.run({body: {packageId: "../private"}})).statusCode, 400);
});

test("unauthenticated requests cannot reach commands, guest cannot disable email for Pumble", async () => {
  const f = fixture({access: {verifyRequest: async () => {
    throw Object.assign(new Error("Sign in"), {status: 401});
  }}});
  const response = await f.run();
  assert.equal(response.statusCode, 401);
  assert.equal(f.calls.length, 0);
  const guest = fixture();
  assert.equal((await guest.run({body: {action: "setPreferences", email: false, pumble: true}})).statusCode, 400);
  assert.equal(guest.calls.length, 0);
});

test("API keeps errors bounded and attaches delivery failures only to manager detail", async () => {
  let issueReads = 0;
  let manager = false;
  const f = fixture({service: {get: async () => ({canManage: manager, package: {id: "pkg"}})}, notifications: {issues: async () => {
    issueReads++; return ["failed"];
  }}});
  let response = await f.run({method: "GET", query: {packageId: "pkg"}});
  assert.equal(issueReads, 0);
  assert.equal(response.headers["Cache-Control"], "no-store");
  manager = true;
  response = await f.run({method: "GET", query: {packageId: "pkg"}});
  assert.deepEqual(response.body.package.deliveryIssues, ["failed"]);
  assert.equal(issueReads, 1);
});
