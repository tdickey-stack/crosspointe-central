import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createSocialOptIn} from "./index.js";
import {saveWorkflow, listWorkflows} from
  "../conversations/keyword-workflows.js";

const source = "VISIT";
const account = "42";
const name = "Guest follow-up";
const workflowId = "21";
const revision = 1;
const topic = "workflow";
const version = "workflow-v1";
const query = {topic, source, revision: "1"};
const request = {action: "request", topic, source, revision, version,
  address: "guest@example.org", mobile: "+14055550100", consent: true};
const confirm = (token) => ({action: "confirm", topic, version, token});
const post = {platform: "instagram", mediaId: "55", caption: "Welcome",
  publishedAt: "2026-01-01", url: "https://www.instagram.com/p/Example/"};
const draft = {keyword: source, revision: 0, kind: topic, workflowId,
  workflowChannel: "sms", items: [post], message: "Get connected.",
  workflowName: "Untrusted", url: "https://example.org", active: false};
const catalog = async () => [{id: workflowId, name}];
const env = {REPORTING_CLEARSTREAM_ACCOUNT_ID: account};

async function call(handle, body, code, params = query) {
  const res = {code: 200, set() {}, status(n) {
    this.code = n;
    return this;
  }, json(data) {
    this.data = data;
  }};
  await handle({method: body ? "POST" : "GET", body, query: params,
    headers: {"content-type": "application/json"}, ip: "192.0.2.2"}, res);
  if (!code) return res.code;
  assert.equal(res.code, code);
  return res.data;
}

test("closed workflow links cannot collect data, send or enroll", async () => {
  let attempts = 0;
  const attempt = () => attempts++;
  const handle = createSocialOptIn({env, db: {collection: attempt},
    emailReady: attempt, sendEmail: attempt, automations: {
      list: attempt, matches: attempt, enroll: attempt,
    }});
  assert.deepEqual(await call(handle, null, 200), {enabled: false});
  await call(handle, request, 503);
  await call(handle, confirm("a".repeat(43)), 503);
  assert.equal(attempts, 0);
});

test("invalid or active drafts fail before writes", async () => {
  for (const input of [{...draft, active: true}, {...draft, workflowId: "22"},
    {...draft, workflowChannel: "other"}, {...draft, workflowId: null}]) {
    await assert.rejects(saveWorkflow({input, env, listAutomations: catalog}),
        (e) => [400, 403, 409].includes(e.status));
  }
});

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");
test("bind consent to the saved route and claim one confirmed workflow",
    {skip: !local}, async (t) => {
      const {initializeApp, deleteApp} = await import("firebase-admin/app");
      const {getFirestore} = await import("firebase-admin/firestore");
      const projectId = "demo-follow-" + randomUUID().slice(0, 8);
      const app = initializeApp({projectId}, randomUUID());
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const userRef = db.collection("staff").doc("editor");
      await userRef.set({editor: true});
      const posts = async () => ({clips: [post], unavailable: []});
      const options = {db, env, posts, input: draft, userRef, uid: "editor",
        permissions: (profile) => profile.editor, listAutomations: catalog};
      const {workflow} = await saveWorkflow(options);
      assert.equal(workflow.workflowName, name);
      assert.equal(workflow.workflowAccount, undefined);
      assert.equal(workflow.active, false);
      assert.equal(workflow.url, "https://central.crosspointe.tv/next-step?" +
        "topic=workflow&source=VISIT&revision=1");
      assert.deepEqual((await listWorkflows(options)).workflows, [workflow]);
      await assert.rejects(saveWorkflow(options), /changed/);
      const emails = [];
      const attempts = [];
      const fixture = {...env, KEYWORD_WORKFLOW_ENROLLMENT: "true"};
      const handle = createSocialOptIn({db, env: fixture,
        emailReady: () => true,
        sendEmail: (data) => emails.push(data), automations: {
          list: catalog, matches: async () => true,
          enroll: async (data) => {
            attempts.push(data);
            return {status: "enrolled"};
          },
        }});
      assert.deepEqual(await call(handle, null, 200), {enabled: false});
      await call(handle, request, 503);
      assert.equal(emails.length, 0);
      const ref = db.collection("centralSocialWorkflows").doc(source);
      // Only a test fixture can activate this draft.
      await ref.update({active: true});
      assert.deepEqual(await call(handle, null, 200),
          {enabled: true, channel: "sms", name});
      await call(handle, {...request, consent: false}, 400);
      await call(handle, {...request, workflowId}, 400);
      await call(handle, {...request, revision: 2}, 503);
      assert.equal(emails.length, 0);
      await call(handle, request, 200);
      await call(handle, request, 200);
      assert.equal(emails.length, 1);
      const token = emails[0].text.match(/#confirm=([\w-]{43})/)[1];
      assert.equal(attempts.length, 0);
      await ref.update({revision: 2});
      await call(handle, confirm(token), 503);
      assert.equal(attempts.length, 0);
      await ref.update({revision: 1});
      const result = await Promise.all([
        call(handle, confirm(token)),
        call(handle, confirm(token)),
      ]);
      assert.deepEqual(result.sort(), [200, 503]);
      await call(handle, confirm(token), 503);
      assert.deepEqual(attempts, [{workflowId, mobile: request.mobile,
        address: request.address, confirmed: true}]);
    });
