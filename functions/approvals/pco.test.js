/* eslint-disable require-jsdoc, max-len */
import assert from "node:assert/strict";
import test from "node:test";
import {buildCreativeApprovalSource} from "./pco.js";

const answer = (field, value, submission = "123") => ({type: "FormSubmissionValue", attributes: {value}, relationships: {form_field: {data: {id: field}}, form_submission: {data: {id: submission}}}});
function document() {
  return {data: {id: "123", type: "FormSubmission", attributes: {created_at: "2026-12-03T12:00:00Z"}, relationships: {form: {data: {id: "1138857"}}}}, included: [answer("9771025", "Christmas request"), answer("9000255", "Create a poster"), answer("private-medical", "Sensitive person details"), answer("9000255", "Different submission private", "999"), {type: "Person", attributes: {email: "personal@example.com", medical_notes: "Private"}}]};
}
test("PCO source imports allowlisted creative answers only and rejects unrelated forms/submissions", () => {
  const doc = document();
  const result = buildCreativeApprovalSource(doc);
  assert.equal(result.title, "Christmas request");
  assert.match(result.brief, /Create a poster/);
  assert.equal(JSON.stringify(result).includes("Sensitive"), false);
  assert.equal(JSON.stringify(result).includes("personal@example.com"), false);
  assert.equal(JSON.stringify(result).includes("Different submission"), false);
  doc.data.relationships.form.data.id = "other";
  assert.equal(buildCreativeApprovalSource(doc), null);
});
test("PCO source rejects invalid timestamps and bounds every source field", () => {
  const doc = document();
  doc.included.push(answer("9000265", "x".repeat(100000)));
  const result = buildCreativeApprovalSource(doc);
  assert.ok(result.brief.length <= 20000);
  assert.ok(result.title.length <= 160);
  doc.data.attributes.created_at = "not-a-date";
  assert.equal(buildCreativeApprovalSource(doc), null);
});
