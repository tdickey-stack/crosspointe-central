import {createNextStepsService, pilotRecipient} from "./service.js";
import {findPilotKeywordUse} from "./pilot-keyword.js";
import {readSubmissionEvent, sendClearstreamText} from "./providers.js";
import {getWorkflow} from "./workflows.js";

export const nextStepsFormId = "324465";
export const evaluationCollection = "centralNextStepsEvaluations";
const legacyAccountNumber = "+14053744740";

function launchTime(value) {
  if (!value) return null;
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(value) ||
      !Number.isFinite(Date.parse(value))) {
    throw new Error("Next Steps launch times require an ISO date with offset.");
  }
  return new Date(value).toISOString();
}

export function createNextStepsRuntime({db, increment, apiKey,
  env = process.env}) {
  const accountId = env.REPORTING_CLEARSTREAM_ACCOUNT_ID;
  const liveFrom = () => launchTime(env.NEXT_STEPS_LIVE_FROM);
  const resolve = (formId) => getWorkflow(db, formId, env);
  const policy = () => ({
    mode: env.NEXT_STEPS_SMS_MODE,
    phoneSha256: env.NEXT_STEPS_PILOT_PHONE_SHA256,
  });
  const service = createNextStepsService({db, getSmsPolicy: policy,
    sendText: (message) =>
      sendClearstreamText({...message, accountId, apiKey: apiKey()})});

  function sameRoute(form, workflow) {
    // Before workflows were configurable, all stored records were for NEXT.
    return workflow?.enabled &&
      (form.formId ?? nextStepsFormId) === workflow.formId &&
      (form.phoneFieldId ?? "2303593") === workflow.phoneFieldId &&
      (form.keyword ?? "NEXT") === workflow.keyword &&
      (form.accountNumber ?? legacyAccountNumber) === workflow.accountNumber &&
      (!form.activeFrom || Date.parse(form.activeFrom) ===
        Date.parse(workflow.activeFrom)) &&
      form.atMs >= Date.parse(workflow.activeFrom);
  }

  return {
    getWorkflow: resolve,
    trackingConfigured: () => Boolean(env.NEXT_STEPS_LIVE_FROM),
    async acceptSubmission(document, sourceFormId, workflow) {
      const start = liveFrom();
      if (!start) return;
      if (workflow === undefined) workflow = await resolve(sourceFormId);
      if (!workflow?.enabled || workflow.formId !== sourceFormId) return;
      const event = readSubmissionEvent(document, {
        formId: workflow.formId, phoneFieldId: workflow.phoneFieldId,
        sourceFormId,
      });
      const earliest = Math.max(Date.parse(start),
          Date.parse(workflow.activeFrom));
      if (!event || !(Date.parse(event.submittedAt) >= earliest) ||
          event.mobileNumbers.length !== 1 ||
          !pilotRecipient(policy(), event.mobileNumbers[0])) return;
      await service.recordSubmission(event, workflow);
      // Replays recover an interrupted enqueue. The submission owns the claim.
      await db.collection(evaluationCollection).doc(event.submissionId)
          .set({revision: increment(1)}, {merge: true});
    },
    async evaluate(submissionId) {
      const trackingStart = liveFrom();
      if (!trackingStart) return;
      const ref = db.collection("centralNextStepsSubmissions")
          .doc(submissionId);
      const form = (await ref.get()).data();
      if (!form) throw new Error("Submission has not been recorded.");
      if (form.status === "sent") return {status: "already_sent"};
      if (["workflow_inactive", "matched_no_sms", "uncertain"]
          .includes(form.status)) {
        return {status: form.status};
      }
      const formId = form.formId ?? nextStepsFormId;
      const workflow = await resolve(formId);
      const accountNumber = form.accountNumber ?? legacyAccountNumber;
      const active = Boolean(sameRoute(form, workflow));
      const smsStart = launchTime(env.NEXT_STEPS_SMS_FROM);
      const sendAfter = active && smsStart ? new Date(Math.max(
          Date.parse(smsStart), Date.parse(trackingStart),
          Date.parse(workflow.activeFrom))).toISOString() : null;
      const pilot = form.mobiles?.length === 1 &&
        pilotRecipient(policy(), form.mobiles[0]);
      const textBody = sendAfter && pilot ? workflow.message : "";
      if (textBody) {
        const start = Math.max(Date.parse(sendAfter),
            form.atMs - 30 * 86400000);
        if (["pending", "unmatched"].includes(form.status) &&
            form.atMs > start) {
          const use = await findPilotKeywordUse({
            apiKey: apiKey(), accountId, accountNumber,
            keyword: workflow.keyword,
            mobileNumber: form.mobiles[0], after: start, before: form.atMs,
          });
          if (use) await service.recordKeyword(use, workflow);
          else if (Date.now() - form.atMs < 300000) {
            // A just-received text can take a moment to enter provider history.
            throw new Error("Awaiting pilot keyword history.");
          }
        }
      }
      const result = await service.dispatchConfirmation({
        submissionId, expectedAccountNumber: accountNumber, textBody, sendAfter,
        workflowActive: active, recheckWorkflow: async () => {
          const current = await resolve(formId);
          return sameRoute(form, current) ? current : null;
        },
      });
      // Keep a delivery alive to reconcile an interrupted send claim.
      if (result.status === "in_progress") {
        throw new Error("A Next Steps confirmation is still in progress.");
      }
      return result;
    },
  };
}
