import test from "node:test";
import assert from "node:assert/strict";
import {memoryStore} from "../approvals/testing/memory-store.js";
import {getWorkflow, listWorkflows, saveWorkflow} from "./workflows.js";
import {createWorkflowAdmin} from "./admin.js";

const env = {NEXT_STEPS_LIVE_FROM: "2026-04-01T00:00:00Z",
  NEXT_STEPS_CONFIRMATION_TEXT: "Thanks!"};
const draft = {formId: "2", phoneFieldId: "3", accountNumber: "+14053744740",
  keyword: "visit", enabled: true, message: "Thanks for visiting!"};

test("legacy mapping, route uniqueness and concurrent editor versions",
    async () => {
      const db = memoryStore();
      const [original] = await listWorkflows(db, env);
      assert.equal(original.version, 0);
      assert.equal(original.message, env.NEXT_STEPS_CONFIRMATION_TEXT);
      const create = (workflow) =>
        saveWorkflow(db, {workflow, expectedVersion: 0}, env);
      await assert.rejects(create({...draft, keyword: "next"}), {status: 409});
      const saved = await create(draft);
      assert.equal(saved.keyword, "VISIT");
      assert.equal(saved.version, 1);
      const edited = await saveWorkflow(db, {
        workflow: {...saved, message: "We received it."}, expectedVersion: 1,
      }, env);
      assert.equal(edited.activeFrom, saved.activeFrom);
      await assert.rejects(create(draft), {status: 409});
      assert.equal((await getWorkflow(db, "2", env)).message,
          "We received it.");
      await create({...original, enabled: false});
      assert.equal((await getWorkflow(db, original.formId, env)).enabled,
          false);
    });

test("only an Integrations admin can save and enable a form's phone question",
    async () => {
      const db = memoryStore();
      let permission = "view";
      const handler = createWorkflowAdmin({
        db, env, permissionFor: () => permission,
        catalog: async (kind) => kind === "fields" ?
          {fields: [{id: "3", name: "Mobile"}]} :
          {keywords: [{keyword: "VISIT", accountNumber: draft.accountNumber}]},
      });
      const res = {
        set() {},
        status(n) {
          this.code = n;
          return this;
        },
        json(body) {
          this.body = body;
        },
      };
      const save = (workflow) => handler({method: "POST",
        body: {workflow, expectedVersion: 0}}, res);
      await save(draft);
      assert.equal(res.code, 403);
      permission = "admin";
      await save({...draft, phoneFieldId: "9"});
      assert.equal(res.code, 400);
      await save({...draft, enabled: "true"});
      assert.equal(res.code, 400);
      await save({...draft, keyword: "MISSING"});
      assert.equal(res.code, 400);
      await save({...draft, message: "😄".repeat(170)});
      assert.equal(res.code, 400);
      await save(draft);
      assert.equal(res.code, 200);
      permission = "none";
      await handler({method: "GET"}, res);
      assert.equal(res.code, 403);
    });
