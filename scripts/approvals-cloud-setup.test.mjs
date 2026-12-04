import assert from "node:assert/strict";
import test from "node:test";
import {mergeCors, mergePolicy, runCloudSetup, validateOrigin} from "./approvals-cloud-setup.mjs";

const PROJECT = "crosspointe-central";
const PROJECT_NUMBER = "37770648166";
const ACCOUNT = `central-approvals@${PROJECT}.iam.gserviceaccount.com`;
const MEMBER = `serviceAccount:${ACCOUNT}`;
const BUCKET = `${PROJECT}.firebasestorage.app`;
const ORIGIN = "https://central.crosspointe.tv";
const PREVIEW = `https://${PROJECT}--approvals-abc123.web.app`;
const PROJECT_POLICY = `https://cloudresourcemanager.googleapis.com/v3/projects/${PROJECT_NUMBER}`;
const ACCOUNT_POLICY = `https://iam.googleapis.com/v1/projects/${PROJECT}/serviceAccounts/${encodeURIComponent(ACCOUNT)}`;
const BUCKET_URL = `https://storage.googleapis.com/storage/v1/b/${BUCKET}`;
const CONDITIONAL = {
  role: "roles/datastore.user", members: [MEMBER],
  condition: {title: "permitted-window", expression: "request.time < timestamp('2027-01-01T00:00:00Z')"},
};

function mockGoogle({accountExists = true, conflicts = false} = {}) {
  const calls = [];
  const reports = [];
  const bucket = {name: BUCKET, projectNumber: PROJECT_NUMBER, metageneration: "5", cors: [
    {origin: ["https://existing.example"], method: ["POST"], responseHeader: ["Authorization"], maxAgeSeconds: 600},
  ]};
  const originalCors = structuredClone(bucket.cors);
  const services = new Map([["transcoder.googleapis.com", "DISABLED"], ["iamcredentials.googleapis.com", "ENABLED"]]);
  const policies = new Map([[PROJECT_POLICY, {
    version: 3, etag: "project-initial-etag", bindings: [CONDITIONAL], auditConfigs: [{service: "storage.googleapis.com"}],
  }]]);
  let conflictIam = conflicts;
  let conflictCors = conflicts;
  function getPolicy(resource) {
    if (!policies.has(resource)) policies.set(resource, {etag: "initial-etag", bindings: []});
    return policies.get(resource);
  }
  const options = {
    getToken: async () => "test-token-never-output",
    emit(report) { reports.push(report); },
    wait: async () => {},
    async fetchImpl(url, request) {
      const {method, headers} = request;
      const body = request.body ? JSON.parse(request.body) : undefined;
      const resource = url.origin + url.pathname;
      calls.push({method, resource, params: url.searchParams, body});
      assert.equal(headers.Authorization, "Bearer test-token-never-output");
      assert.equal(request.redirect, "error");
      if (url.hostname === "serviceusage.googleapis.com") {
        if (url.pathname === "/v1/operations/enable-transcoder") {
          services.set("transcoder.googleapis.com", "ENABLED");
          return Response.json({done: true});
        }
        const api = url.pathname.split("/").at(-1);
        if (api === "transcoder.googleapis.com:enable" && method === "POST") {
          return Response.json({name: "operations/enable-transcoder", done: false});
        }
        assert.equal(method, "GET");
        assert.ok(services.has(api));
        return Response.json({state: services.get(api)});
      }
      if (resource === ACCOUNT_POLICY) {
        assert.equal(method, "GET");
        if (!accountExists) return Response.json({}, {status: 404});
        return Response.json({email: ACCOUNT});
      }
      if (resource === ACCOUNT_POLICY.slice(0, ACCOUNT_POLICY.lastIndexOf("/"))) {
        assert.equal(method, "POST");
        assert.equal(body.accountId, "central-approvals");
        accountExists = true;
        return Response.json({email: ACCOUNT});
      }
      if (resource === BUCKET_URL) {
        if (method === "GET") return Response.json(bucket);
        assert.equal(method, "PATCH");
        assert.deepEqual(Object.keys(body), ["cors"]);
        assert.equal(url.searchParams.get("ifMetagenerationMatch"), bucket.metageneration);
        if (conflictCors) {
          conflictCors = false;
          bucket.metageneration = "6";
          bucket.cors.push({origin: ["https://concurrent.example"], method: ["HEAD"]});
          return Response.json({}, {status: 412});
        }
        bucket.cors = body.cors;
        return Response.json(bucket);
      }
      if (resource.endsWith(":getIamPolicy") || (resource === `${BUCKET_URL}/iam` && method === "GET")) {
        if (url.hostname === "secretmanager.googleapis.com") assert.equal(url.searchParams.get("options.requestedPolicyVersion"), "3");
        else if (url.hostname === "storage.googleapis.com") assert.equal(url.searchParams.get("optionsRequestedPolicyVersion"), "3");
        else {
          assert.equal(method, "POST");
          assert.deepEqual(body, {options: {requestedPolicyVersion: 3}});
        }
        return Response.json(getPolicy(resource.replace(/:getIamPolicy$/, "")));
      }
      if (resource.endsWith(":setIamPolicy") || resource === `${BUCKET_URL}/iam`) {
        const target = resource.replace(/:setIamPolicy$/, "");
        const active = getPolicy(target);
        const next = method === "PUT" ? body : body.policy;
        assert.equal(next.etag, active.etag);
        if (target === PROJECT_POLICY && conflictIam) {
          conflictIam = false;
          active.etag = "project-concurrent-etag";
          active.bindings.push({role: "roles/viewer", members: ["group:concurrent@example.com"]});
          return Response.json({}, {status: 409});
        }
        policies.set(target, next);
        return Response.json(next);
      }
      assert.fail(`Unexpected mock request: ${method} ${resource}`);
    },
  };
  return {options, calls, reports, bucket, originalCors, policies};
}

function writes(calls) {
  return calls.filter(({method, resource}) => method !== "GET" && !resource.endsWith(":getIamPolicy"));
}

test("allows only exact HTTPS Central and Approvals Hosting origins", async () => {
  for (const origin of [ORIGIN, `https://${PROJECT}.web.app`, PREVIEW]) assert.equal(validateOrigin(origin), origin);
  for (const origin of [
    "http://central.crosspointe.tv", "https://central.crosspointe.tv/", "https://central.crosspointe.tv#fragment",
    "https://central.crosspointe.tv:443", "https://central.crosspointe.tv.evil.example", "https://*",
    `https://${PROJECT}--another-abc123.web.app`, `https://${PROJECT}--approvals-abc123.web.app/path`,
  ]) assert.throws(() => validateOrigin(origin), /exact HTTPS/);
  await assert.rejects(runCloudSetup({origin: "https://example.com", getToken() { assert.fail("Token requested"); }}), /exact HTTPS/);
});

test("IAM merge preserves conditions, etag, version, audit config and unrelated members", () => {
  const policy = {
    version: 3, etag: "keep", auditConfigs: [{service: "storage.googleapis.com"}], bindings: [
      {role: "roles/viewer", members: ["group:existing@example.com"]},
      CONDITIONAL,
      {role: "roles/logging.logWriter", members: ["serviceAccount:existing@example.com"]},
    ],
  };
  const snapshot = structuredClone(policy);
  const updated = mergePolicy(policy, ["roles/datastore.user", "roles/logging.logWriter"]);
  assert.deepEqual(policy, snapshot);
  assert.equal(updated.etag, policy.etag);
  assert.equal(updated.version, 3);
  assert.deepEqual(updated.auditConfigs, policy.auditConfigs);
  assert.deepEqual(updated.bindings[0], policy.bindings[0]);
  assert.deepEqual(updated.bindings[1], CONDITIONAL);
  assert.deepEqual(updated.bindings[2].members, ["serviceAccount:existing@example.com", MEMBER]);
  assert.deepEqual(updated.bindings[3], {role: "roles/datastore.user", members: [MEMBER]});
  assert.equal(mergePolicy(updated, ["roles/datastore.user", "roles/logging.logWriter"]), updated);
  assert.throws(() => mergePolicy({bindings: []}, ["roles/datastore.user"]), /concurrency token/);
  assert.throws(() => mergePolicy({version: 1, etag: "keep", bindings: [CONDITIONAL]}, ["roles/datastore.user"]), /version 3/);
});

test("CORS additions keep existing entries and preserve headers for overlapping GET rules", () => {
  const existing = [
    {origin: [ORIGIN, "https://existing.example"], method: ["GET", "POST"], responseHeader: ["Authorization"], maxAgeSeconds: 123},
    {origin: ["https://elsewhere.example"], method: ["HEAD"], responseHeader: ["Content-Type"]},
  ];
  const updated = mergeCors(existing, ORIGIN);
  assert.deepEqual(updated.slice(-existing.length), existing);
  assert.deepEqual(updated[0], {
    origin: [ORIGIN], method: ["GET"], responseHeader: ["Authorization", "Range", "Accept-Ranges", "Content-Range"], maxAgeSeconds: 123,
  });
  assert.deepEqual(updated[1], {
    origin: [ORIGIN], method: ["HEAD"], responseHeader: ["Range", "Accept-Ranges", "Content-Range"], maxAgeSeconds: 3600,
  });
  assert.equal(mergeCors(updated, ORIGIN), updated);
  assert.deepEqual(mergeCors([], PREVIEW)[0].method, ["GET", "HEAD"]);
});

test("default mode reads policies and prints only intended changes", async () => {
  const {options, calls, reports} = mockGoogle();
  const plan = await runCloudSetup({...options, origin: PREVIEW});
  assert.equal(plan.projectNumber, PROJECT_NUMBER);
  assert.equal(plan.createServiceAccount, false);
  assert.deepEqual(plan.apisToEnable, ["transcoder.googleapis.com"]);
  assert.equal(plan.iamGrants.length, 11);
  assert.ok(plan.iamGrants.every(({member}) => member === MEMBER));
  assert.deepEqual(plan.corsRulesToAdd[0].origin, [PREVIEW]);
  assert.ok(calls.some(({method, resource}) => method === "POST" && resource === `${ACCOUNT_POLICY}:getIamPolicy`));
  assert.equal(writes(calls).length, 0);
  assert.deepEqual(reports, [{phase: "plan", mode: "read-only", ...plan}]);
  assert.doesNotMatch(JSON.stringify(reports), /project-initial-etag|permitted-window|test-token-never-output|existing\.example/);
});

test("apply requests are opt-in, preserve concurrent writes, and become no-ops on rerun", async () => {
  const {options, calls, reports, bucket, originalCors, policies} = mockGoogle({accountExists: false, conflicts: true});
  await runCloudSetup({...options, apply: "true"});
  assert.equal(writes(calls).length, 0);
  assert.equal(reports[0].createServiceAccount, true);
  let writesAtPlan;
  const pending = await runCloudSetup({...options, apply: true, emit(report) {
    if (report.phase === "plan") writesAtPlan = writes(calls).length;
    reports.push(report);
  }});
  assert.equal(writesAtPlan, 0);
  assert.equal(pending.createServiceAccount, false);
  assert.deepEqual(pending.apisToEnable, []);
  assert.deepEqual(pending.iamGrants, []);
  assert.deepEqual(pending.corsRulesToAdd, []);
  assert.equal(reports.at(-1).phase, "verification");
  const applied = writes(calls);
  const projectWrites = applied.filter(({resource}) => resource === `${PROJECT_POLICY}:setIamPolicy`);
  assert.deepEqual(projectWrites.map(({body}) => body.policy.etag), ["project-initial-etag", "project-concurrent-etag"]);
  assert.ok(policies.get(PROJECT_POLICY).bindings.some(({members}) => members.includes("group:concurrent@example.com")));
  assert.ok(policies.get(PROJECT_POLICY).bindings.some(({condition}) => condition?.title === CONDITIONAL.condition.title));
  assert.deepEqual(applied.filter(({method}) => method === "PATCH").map(({params}) => params.get("ifMetagenerationMatch")), ["5", "6"]);
  assert.deepEqual(bucket.cors[0].origin, [ORIGIN]);
  assert.deepEqual(bucket.cors[1], originalCors[0]);
  assert.deepEqual(bucket.cors[2].origin, ["https://concurrent.example"]);
  await runCloudSetup({...options, apply: true});
  assert.equal(writes(calls).length, applied.length);
});
