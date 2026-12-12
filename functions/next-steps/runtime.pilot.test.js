import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {memoryStore} from "../approvals/testing/memory-store.js";
import {createNextStepsRuntime} from "./runtime.js";
import {createNextStepsService} from "./service.js";

const pilot = "+14055550100";
const other = "+14055550101";
const sender = "+14053744740";
const start = "2025-04-01T00:00:00Z";
const useTime = "2025-04-03T12:00:00Z";
const formTime = "2025-04-03T12:04:00Z";

function submission(mobiles) {
  const answers = mobiles.map((number, i) => ({id: String(i + 1),
    type: "FormSubmissionValue", attributes: {display_value: number},
    relationships: {form_field: {data: {id: "2303593", type: "FormField"}}}}));
  return {data: {id: "93", type: "FormSubmission",
    attributes: {created_at: formTime}, relationships: {person: {
      data: {id: "35", type: "Person"}}, form_submission_values: {
      data: answers.map(({type, id}) => ({type, id})),
    }}}, included: answers};
}

async function populate(db, mobile, id) {
  const service = createNextStepsService({db});
  await service.recordKeyword({accountNumber: sender, mobileNumber: mobile,
    occurredAt: useTime, keyword: "NEXT", pcoPersonId: id});
  await service.recordSubmission({submissionId: id, personId: id,
    submittedAt: formTime, mobileNumbers: [mobile]});
}

test("the deployed worker sends the configured copy only to the pilot",
    async (t) => {
      const db = memoryStore();
      const env = {NEXT_STEPS_LIVE_FROM: start, NEXT_STEPS_SMS_FROM: start,
        NEXT_STEPS_PILOT_PHONE_SHA256: createHash("sha256")
            .update(pilot).digest("hex"),
        NEXT_STEPS_CONFIRMATION_TEXT: "Tyler's selected confirmation."};
      const runtime = createNextStepsRuntime({db, env, apiKey: () => "fake"});
      const sends = [];
      const lookups = [];
      t.mock.method(global, "fetch", async (url, options) => {
        const endpoint = new URL(url);
        assert.equal(endpoint.origin, "https://api.getclearstream.com");
        assert.equal(endpoint.pathname, "/v1/texts");
        if (options.method === "GET") {
          const mobile = endpoint.searchParams.get("filter[mobile_number]");
          lookups.push(mobile);
          assert.equal(mobile, pilot);
          assert.equal(endpoint.searchParams.get("filter[direction]"), "IN");
          return Response.json({data: [{direction: "IN", number: sender,
            text: "NEXT", created_at: useTime, contact: {mobile_number: pilot,
              pco_person_id: "35"}}], meta: {next_cursor: null}});
        }
        assert.equal(options.method, "POST");
        const body = JSON.parse(options.body);
        sends.push(body);
        return Response.json({data: {id: "101", status: "QUEUED",
          to: body.to, from: body.from}});
      });
      await populate(db, pilot, "p1");
      assert.equal((await runtime.evaluate("p1")).status, "matched_no_sms");
      env.NEXT_STEPS_SMS_MODE = "pilot";
      assert.equal((await runtime.evaluate("p1")).status, "matched_no_sms");
      await populate(db, other, "p2");
      assert.equal((await runtime.evaluate("p2")).status, "matched_no_sms");
      assert.deepEqual(lookups, []);
      const pilotDb = memoryStore();
      const pilotRuntime = createNextStepsRuntime({db: pilotDb, env,
        apiKey: () => "fake", increment: (n) => n});
      t.mock.method(console, "warn", () => {});
      for (const mobiles of [[], [" "], [other], [pilot, other],
        [pilot, "not a phone"]]) {
        await pilotRuntime.acceptSubmission(submission(mobiles), "324465");
        assert.equal(pilotDb.data.size, 0);
      }
      await pilotRuntime.acceptSubmission(submission([pilot]), "324465");
      assert.equal((await pilotDb.collection("centralNextStepsKeywordUses")
          .get()).size, 0);
      assert.equal((await pilotRuntime.evaluate("93")).status, "sent");
      assert.equal((await pilotRuntime.evaluate("93")).status, "already_sent");
      assert.deepEqual(lookups, [pilot]);
      assert.equal(sends.length, 1);
      assert.equal(sends[0].to, pilot);
      assert.equal(sends[0].text_body, env.NEXT_STEPS_CONFIRMATION_TEXT);
      assert.equal(sends[0].override_optouts, false);
    });
