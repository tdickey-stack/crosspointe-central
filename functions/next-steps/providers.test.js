import test from "node:test";
import assert from "node:assert/strict";
import {readSubmissionEvent, sendClearstreamText} from "./providers.js";

const to = "+14055550101";
const from = "+14055550100";
const stamp = "2026-12-05T19:04:05.000Z";
const api = {apiKey: "test-api", accountId: "2"};

const field = {formId: "123", phoneFieldId: "2"};
function ref(type, id) {
  return {data: {type, id}};
}
function answer(id, fieldId, phone, owner = "4") {
  return {type: "FormSubmissionValue", id, attributes: {display_value: phone},
    relationships: {form_submission: ref("FormSubmission", owner),
      form_field: ref("FormField", fieldId)}};
}
function form() {
  return {data: {type: "FormSubmission", id: "4", attributes: {
    created_at: stamp,
  }, relationships: {form: ref("Form", "123"), person: ref("Person", "5"),
    form_submission_values: {data: [
      ref("FormSubmissionValue", "6").data,
      ref("FormSubmissionValue", "7").data,
    ]}}},
  included: [answer("6", "2", "(405) 555-0101"), answer("7", "3", from),
    answer("8", "2", from, "50")]};
}

test("reads only the target submission and phone field", () => {
  const doc = form();
  const expected = {personId: "5", submissionId: "4", submittedAt: stamp,
    mobileNumbers: [to]};
  assert.equal(readSubmissionEvent(doc, {...field, formId: "99"}), null);
  assert.deepEqual(readSubmissionEvent(doc, field), expected);
  delete doc.data.relationships.form_submission_values;
  assert.deepEqual(readSubmissionEvent(doc, field), expected);
  doc.included = doc.included.filter((value) => value.id !== "6");
  assert.deepEqual(readSubmissionEvent(doc, field).mobileNumbers, []);
});

test("reads PCO's Mobile label for a single submitted number", (t) => {
  t.mock.method(console, "warn", () => {});
  const doc = form();
  const phoneAnswer = doc.included[0].attributes;
  phoneAnswer.display_value = "Mobile: (405) 555-0101";
  assert.deepEqual(readSubmissionEvent(doc, field).mobileNumbers, [to]);
  for (const invalid of ["Mobile:", "Mobile: invalid", "Home: " + to,
    "Mobile: " + to + ", " + from, "Mobile: " + to + "\nMobile: " + from,
    "Mobile: +447000\n111111"]) {
    phoneAnswer.display_value = invalid;
    assert.equal(readSubmissionEvent(doc, field), null);
  }
});

test("rejects referenced answers with missing or conflicting ownership", () => {
  const doc = form();
  doc.included[0].relationships.form_submission.data.id = "99";
  assert.throws(() => readSubmissionEvent(doc, field), {status: 400});
  doc.included.shift();
  assert.throws(() => readSubmissionEvent(doc, field), {status: 400});
});

test("accepts a verified parent or fetch path when form is omitted", () => {
  const doc = form();
  delete doc.data.relationships.form;
  assert.throws(() => readSubmissionEvent(doc, field), {status: 400});
  assert.equal(readSubmissionEvent(doc, {...field, sourceFormId: "123"})
      .submissionId, "4");
  doc.meta = {parent: {type: "Form", id: "123"}};
  assert.equal(readSubmissionEvent(doc, field).submissionId, "4");
  doc.data.relationships.form = ref("Form", "99");
  assert.equal(readSubmissionEvent(doc, {...field, sourceFormId: "123"}), null);
});

test("rejects invalid populated phones only for the target form", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const doc = form();
  doc.included[0].attributes.display_value = "private invalid input";
  assert.equal(readSubmissionEvent(doc, {...field, formId: "9"}), null);
  assert.equal(warn.mock.callCount(), 0);
  assert.equal(readSubmissionEvent(doc, field), null);
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(String(warn.mock.calls[0].arguments), /private/);
  doc.included[0].attributes.display_value = "  ";
  assert.deepEqual(readSubmissionEvent(doc, field).mobileNumbers, []);
  assert.equal(warn.mock.callCount(), 1);
  doc.data.attributes.created_at = "2026-02-30T00:00:00Z";
  assert.throws(() => readSubmissionEvent(doc, field), {status: 400});
});

const queued = {id: 34, status: "QUEUED", from, to};
const send = (fetchImpl) => sendClearstreamText({...api, from, to,
  textBody: "Test message", fetchImpl});

test("sends one scalar recipient with opt-outs enforced", async () => {
  let count = 0;
  const ack = await send(async (url, options) => {
    count++;
    assert.equal(url, "https://api.getclearstream.com/v1/texts");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers["X-Account-Id"], "2");
    assert.deepEqual(JSON.parse(options.body), {from, to,
      text_body: "Test message", override_optouts: false,
      use_default_header: true});
    return {ok: true, json: async () => ({data: queued})};
  });
  assert.deepEqual(ack, {id: "34", status: "QUEUED"});
  assert.equal(count, 1);
});

test("checks the queued receipt and never retries a send", async () => {
  for (const response of [
    {ok: false, status: 422},
    {ok: true, json: async () => ({data: {...queued, skipped: [to]}})},
    {ok: true, json: async () => ({data: {...queued, to: [to]}})},
    {ok: true, json: async () => ({data: {...queued, to: "Mobile: " + to}})},
    {ok: true, json: async () => ({data: {...queued, status: "FAILED"}})},
    {ok: true, json: async () => ({data: {...queued, from: to}})},
    {ok: true, json: async () => ({data: {...queued, id: null}})},
    {ok: true, json: async () => {
      throw new Error(to);
    }},
    null,
  ]) {
    let count = 0;
    await assert.rejects(() => send(async () => {
      count++;
      if (!response) throw new Error(to);
      return response;
    }), (err) => !err.message.includes(to));
    assert.equal(count, 1);
  }
});
