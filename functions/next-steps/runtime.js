import {createNextStepsService, pilotRecipient} from "./service.js";
import {findPilotKeywordUse} from "./pilot-keyword.js";
import {readSubmissionEvent, sendClearstreamText} from "./providers.js";

export const nextStepsFormId = "324465";
export const evaluationCollection = "centralNextStepsEvaluations";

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
  const accountNumber = "+14053744740";
  const accountId = env.REPORTING_CLEARSTREAM_ACCOUNT_ID;
  const liveFrom = () => launchTime(env.NEXT_STEPS_LIVE_FROM);
  const policy = () => ({
    mode: env.NEXT_STEPS_SMS_MODE,
    phoneSha256: env.NEXT_STEPS_PILOT_PHONE_SHA256,
  });
  const service = createNextStepsService({db, getSmsPolicy: policy,
    sendText: (message) =>
      sendClearstreamText({...message, accountId, apiKey: apiKey()})});

  return {
    trackingConfigured: () => Boolean(env.NEXT_STEPS_LIVE_FROM),
    async acceptSubmission(document, sourceFormId) {
      const start = liveFrom();
      if (!start) return;
      const event = readSubmissionEvent(document, {
        formId: nextStepsFormId, phoneFieldId: "2303593", sourceFormId,
      });
      if (!event || Date.parse(event.submittedAt) < Date.parse(start)) return;
      const current = policy();
      if (current.mode === "pilot" && (event.mobileNumbers.length !== 1 ||
          !pilotRecipient(current, event.mobileNumbers[0]))) return;
      await service.recordSubmission(event);
      // Replays recover an interrupted enqueue. The submission owns the claim.
      await db.collection(evaluationCollection).doc(event.submissionId)
          .set({revision: increment(1)}, {merge: true});
    },
    async evaluate(submissionId) {
      const trackingStart = liveFrom();
      if (!trackingStart) return;
      const smsStart = launchTime(env.NEXT_STEPS_SMS_FROM);
      const sendAfter = smsStart && (smsStart > trackingStart ?
        smsStart : trackingStart);
      const textBody = sendAfter ? env.NEXT_STEPS_CONFIRMATION_TEXT || "" : "";
      if (textBody && policy().mode === "pilot") {
        const ref = db.collection("centralNextStepsSubmissions")
            .doc(submissionId);
        const form = (await ref.get()).data();
        const start = Math.max(Date.parse(sendAfter),
            (form?.atMs || 0) - 30 * 86400000);
        if (form && ["pending", "unmatched"].includes(form.status) &&
            form.atMs > start && form.mobiles.length === 1 &&
            pilotRecipient(policy(), form.mobiles[0])) {
          const use = await findPilotKeywordUse({
            apiKey: apiKey(), accountId, accountNumber,
            mobileNumber: form.mobiles[0], after: start, before: form.atMs,
          });
          if (use) await service.recordKeyword(use);
          else if (Date.now() - form.atMs < 300000) {
            // A just-received text can take a moment to enter provider history.
            throw new Error("Awaiting pilot keyword history.");
          }
        }
      }
      const result = await service.dispatchConfirmation({
        submissionId, expectedAccountNumber: accountNumber, textBody, sendAfter,
      });
      // Keep a delivery alive to reconcile an interrupted send claim.
      if (result.status === "in_progress") {
        throw new Error("A Next Steps confirmation is still in progress.");
      }
      return result;
    },
  };
}
