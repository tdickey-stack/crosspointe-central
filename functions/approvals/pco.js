/* eslint-disable max-len */

export const CREATIVE_REQUEST_FORM_ID = "1138857";
const FIELDS = {
  "9000148": "Ministry", "9771025": "Request name", "9000149": "Due date",
  "9000182": "Request type", "9000187": "Number of copies", "9000189": "Double sided",
  "9000195": "Page flip", "9000191": "Paper size", "9000192": "Paper type",
  "9000197": "Folding requested", "9000201": "Fold type", "9000229": "Webpage URL",
  "9000231": "Requested web update", "9000236": "Requested web addition",
  "9000244": "Writing brief", "9000249": "Event name", "9000273": "Off-site event",
  "9000246": "Event date", "9000255": "Design brief", "9000265": "Video brief",
  "9000270": "Off-site filming",
};
const relation = (resource, name) => String(resource?.relationships?.[name]?.data?.id || "");
const text = (value, max = 5000) => typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value).trim().slice(0, max) : "";
// Only known creative-brief fields cross the boundary. Person details, opaque
// attachment URLs, and raw provider responses never enter the approval brief.
export function buildCreativeApprovalSource(document) {
  const resource = document?.data;
  if (resource?.type !== "FormSubmission" || relation(resource, "form") !== CREATIVE_REQUEST_FORM_ID || !/^\d+$/.test(String(resource.id))) return null;
  const submittedAtMs = Date.parse(resource.attributes?.created_at);
  if (!Number.isFinite(submittedAtMs)) return null;
  const answers = new Map();
  for (const item of document.included || []) {
    if (item.type !== "FormSubmissionValue" || relation(item, "form_submission") && relation(item, "form_submission") !== String(resource.id)) continue;
    const fieldId = relation(item, "form_field");
    if (!Object.hasOwn(FIELDS, fieldId)) continue;
    const value = text(item.attributes?.display_value ?? item.attributes?.value);
    if (value) answers.set(fieldId, [answers.get(fieldId), value].filter(Boolean).join("\n").slice(0, 5000));
  }
  const brief = Object.entries(FIELDS).filter(([id]) => answers.has(id)).map(([id, label]) => `${label}: ${answers.get(id)}`).join("\n\n").slice(0, 20000);
  return {id: `pco_${CREATIVE_REQUEST_FORM_ID}_${resource.id}`, formId: CREATIVE_REQUEST_FORM_ID,
    submissionId: String(resource.id), submittedAtMs,
    title: text(answers.get("9771025") || answers.get("9000249") || "Creative request", 160), brief,
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(answers.get("9000149") || "") ? answers.get("9000149") : ""};
}
