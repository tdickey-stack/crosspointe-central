import test from "node:test";
import assert from "node:assert/strict";
import {createHash, randomInt} from "node:crypto";
import {initializeApp, deleteApp} from "firebase-admin/app";
import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {createNextStepsRuntime, evaluationCollection} from "./runtime.js";

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");

test("PCO pilot intake looks up NEXT and sends once", {skip: !local},
    async (t) => {
      const id = String(randomInt(10000000, 99999999));
      const app = initializeApp({projectId: "demo-next-steps"}, id);
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const to = "+1202" + id.slice(1);
      const from = "+14053744740";
      const requests = [];
      t.mock.method(global, "fetch", async (url, options) => {
        const endpoint = new URL(url);
        assert.equal(endpoint.origin, "https://api.getclearstream.com");
        assert.equal(endpoint.pathname, "/v1/texts");
        requests.push(options.method);
        if (options.method === "GET") {
          assert.equal(endpoint.searchParams.get("filter[mobile_number]"), to);
          return Response.json({meta: {next_cursor: null}, data: [{
            direction: "IN", number: from, text: "NEXT",
            created_at: "2026-06-04T14:00:00Z",
            contact: {mobile_number: to, pco_person_id: id},
          }]});
        }
        assert.equal(options.method, "POST");
        const body = JSON.parse(options.body);
        assert.equal(body.to, to);
        assert.equal(body.override_optouts, false);
        return Response.json({data: {id: 12345, status: "QUEUED", to, from}});
      });
      const runtime = createNextStepsRuntime({
        db, increment: FieldValue.increment, apiKey: () => "fixture", env: {
          NEXT_STEPS_LIVE_FROM: "2026-04-01T00:00:00Z",
          NEXT_STEPS_SMS_MODE: "pilot",
          NEXT_STEPS_PILOT_PHONE_SHA256: createHash("sha256")
              .update(to).digest("hex"),
          NEXT_STEPS_SMS_FROM: "2026-04-02T00:00:00Z",
          NEXT_STEPS_CONFIRMATION_TEXT: "Thanks for taking a next step.",
        },
      });
      const accept = (submissionId, mobile) => runtime.acceptSubmission({
        data: {type: "FormSubmission", id: submissionId,
          attributes: {created_at: "2026-06-04T14:02:00Z"},
          relationships: {person: {data: {type: "Person", id}},
            form_submission_values: {
              data: [{id: submissionId, type: "FormSubmissionValue"}],
            }}}, included: [{id: submissionId, type: "FormSubmissionValue",
          attributes: {display_value: mobile}, relationships: {form_field: {
            data: {id: "2303593", type: "FormField"},
          }}}],
      }, "324465");
      const outsider = String(Number(id) + 100000000);
      await accept(outsider, "+14055550101");
      assert.equal((await db.collection(evaluationCollection)
          .doc(outsider).get()).exists, false);
      assert.equal((await db.collection("centralNextStepsSubmissions")
          .doc(outsider).get()).exists, false);
      assert.deepEqual(requests, []);
      await accept(id, to);
      const job = db.collection(evaluationCollection).doc(id);
      assert.equal((await job.get()).data().revision, 1);
      assert.equal((await runtime.evaluate(id)).status, "sent");
      await accept(id, to);
      assert.equal((await job.get()).data().revision, 2);
      assert.equal((await runtime.evaluate(id)).status, "already_sent");
      assert.deepEqual(requests, ["GET", "POST"]);
    });
