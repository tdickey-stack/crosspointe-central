/* eslint-disable require-jsdoc */

const textsEndpoint = "https://api.getclearstream.com/v1/texts";
const malformed = () => errorWithStatus("Malformed provider event.", 400);

function errorWithStatus(message, status) {
  return Object.assign(new Error(message), {status});
}

function id(value) {
  if (Number.isSafeInteger(value) && value > 0) return String(value);
  return typeof value === "string" && /^[1-9]\d*$/.test(value) ? value : null;
}

function mobile(value) {
  if (typeof value !== "string") return null;
  const number = value.trim().replace(/[().\s-]/g, "");
  if (/^\d{10}$/.test(number)) return "+1" + number;
  if (/^1\d{10}$/.test(number)) return "+" + number;
  if (/^\+1\d{10}$|^\+[2-9]\d{6,14}$/.test(number)) return number;
  return null;
}

function submissionMobile(value) {
  if (typeof value !== "string") return null;
  const display = value.trim();
  if (/[\r\n]/.test(display)) return null;
  // PCO's phone question can render a single number as "Mobile: (405) ...".
  return mobile(display.replace(/^Mobile:[ \t]*/i, ""));
}

function sender(value) {
  if (typeof value === "string" && /^\d{5,6}$/.test(value)) return value;
  return mobile(value);
}

function providerHeaders(apiKey, accountId) {
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("Invalid Clearstream API configuration.");
  }
  if (accountId == null || accountId === "") return {"X-Api-Key": apiKey};
  if (!id(accountId)) throw new Error("Invalid Clearstream account ID.");
  return {"X-Api-Key": apiKey, "X-Account-Id": id(accountId)};
}

const calendarClock = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d/;
const zoneSuffix = /(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const zonedTimestamp = new RegExp(calendarClock.source + zoneSuffix.source);

function instant(value) {
  const date = typeof value === "string" && zonedTimestamp.exec(value);
  if (!date) throw malformed();
  const day = new Date(date[1]);
  const millis = Date.parse(value);
  if (!Number.isFinite(millis) || !Number.isFinite(day.getTime()) ||
      day.toISOString().slice(0, 10) !== date[1]) throw malformed();
  return new Date(millis).toISOString();
}


export function readSubmissionEvent(apiDocument,
    {phoneFieldId, formId, sourceFormId}) {
  const field = id(phoneFieldId);
  const form = id(formId);
  if (!field || !form) {
    throw errorWithStatus("Invalid Planning Center form configuration.", 500);
  }
  const item = apiDocument?.data;
  const rel = item?.relationships;
  const submissionId = id(item?.id);
  if (item?.type !== "FormSubmission" || !submissionId) throw malformed();
  const formRefs = [];
  if (rel?.form !== undefined) formRefs.push(rel.form?.data);
  if (apiDocument.meta?.parent !== undefined) {
    formRefs.push(apiDocument.meta.parent);
  }
  if (sourceFormId !== undefined) {
    formRefs.push({type: "Form", id: sourceFormId});
  }
  if (!formRefs.length ||
      formRefs.some((p) => p?.type !== "Form" || !id(p.id))) throw malformed();
  if (formRefs.some((p) => id(p.id) !== form)) return null;
  const person = rel?.person?.data;
  const personId = id(person?.id);
  if (person?.type !== "Person" || !personId) throw malformed();
  const submittedAt = instant(item.attributes?.created_at);
  const refs = rel.form_submission_values?.data;
  if (refs !== undefined && !Array.isArray(refs)) throw malformed();
  if (!Array.isArray(apiDocument.included) && refs?.length !== 0) {
    throw malformed();
  }
  const linked = new Set();
  for (const ref of refs || []) {
    if (ref?.type !== "FormSubmissionValue" || !id(ref.id)) throw malformed();
    linked.add(id(ref.id));
  }
  const numbers = new Set();
  for (const answer of apiDocument.included || []) {
    if (answer?.type !== "FormSubmissionValue") continue;
    const owner = answer.relationships?.form_submission?.data;
    if (refs) {
      if (!linked.has(id(answer.id))) continue;
      if (owner && (owner.type !== "FormSubmission" ||
          id(owner.id) !== submissionId)) throw malformed();
      linked.delete(id(answer.id));
    } else if (owner?.type !== "FormSubmission" ||
        id(owner.id) !== submissionId) {
      continue;
    }
    const question = answer.relationships?.form_field?.data;
    if (question?.type !== "FormField" || !id(question.id)) throw malformed();
    if (id(question.id) !== field) continue;
    const raw = answer.attributes?.display_value;
    if (raw == null || (typeof raw === "string" && !raw.trim())) continue;
    const number = submissionMobile(raw);
    if (!number) {
      // A permanently unusable answer should not cause a retry of the PCO
      // delivery or turn an explicitly supplied number into a blank answer.
      console.warn("Next Steps ignored a submission with an invalid phone.");
      return null;
    }
    numbers.add(number);
  }
  if (linked.size) throw malformed();
  return {submissionId, personId, submittedAt, mobileNumbers: [...numbers]};
}


// A scalar "to" makes Clearstream reject opted-out recipients. A transport
// error can follow acceptance so a caller must never replay this dispatch.
// https://api-docs.clearstream.io/#send-a-text
export async function sendClearstreamText({apiKey, accountId, from, to,
  textBody, fetchImpl = fetch}) {
  const source = sender(from);
  const destination = mobile(to);
  const headers = providerHeaders(apiKey, accountId);
  if (!source || !destination || typeof textBody !== "string" ||
      !textBody.trim()) throw new Error("Invalid single-text configuration.");
  let response;
  try {
    response = await fetchImpl(textsEndpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: {...headers, "Content-Type": "application/json"},
      body: JSON.stringify({to: destination, from: source, text_body: textBody,
        use_default_header: true, override_optouts: false}),
    });
  } catch {
    throw new Error("Clearstream text acceptance is unknown.");
  }
  if (!response.ok) throw new Error("Clearstream rejected the text request.");
  let receipt;
  try {
    receipt = (await response.json()).data;
  } catch {
    throw new Error("Clearstream returned an unreadable receipt.");
  }
  if (!id(receipt?.id) || receipt.status !== "QUEUED" ||
      mobile(receipt.to) !== destination || sender(receipt.from) !== source ||
      (receipt.skipped !== undefined && (!Array.isArray(receipt.skipped) ||
      receipt.skipped.length !== 0))) {
    throw new Error("Clearstream did not confirm the single-text request.");
  }
  return {id: id(receipt.id), status: receipt.status};
}
