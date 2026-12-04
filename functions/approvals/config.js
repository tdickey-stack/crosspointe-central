/* eslint-disable max-len */

export const APPROVALS_SERVICE_ACCOUNT = "central-approvals@crosspointe-central.iam.gserviceaccount.com";
const DEFAULT_BASE_URL = "https://central.crosspointe.tv";
const ALLOWED_ORIGIN = /^https:\/\/(?:central\.crosspointe\.tv|crosspointe-central\.web\.app|crosspointe-central--approvals-[a-z0-9-]+\.web\.app)\/?$/i;
// One unquoted mailbox only: no display names, address lists, or header syntax.
const PLAIN_EMAIL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function configError() {
  return Object.assign(new Error("Approval delivery configuration is invalid."), {code: "approvals-config-invalid", status: 503});
}

function recipientEmail(value) {
  if (typeof value !== "string" || /[\r\n]/.test(value)) return null;
  const email = value.trim().toLowerCase();
  if (!PLAIN_EMAIL.test(email) || email.length > 254 || email.split("@")[0].length > 64) return null;
  return email;
}

export function readApprovalsConfig(env = process.env) {
  const deliveryMode = env.CENTRAL_APPROVALS_DELIVERY_MODE === undefined ? "disabled" : env.CENTRAL_APPROVALS_DELIVERY_MODE;
  if (!["disabled", "pilot", "live"].includes(deliveryMode)) throw configError();
  const configuredBaseUrl = env.CENTRAL_APPROVALS_BASE_URL;
  if (deliveryMode === "pilot" && (typeof configuredBaseUrl !== "string" || !configuredBaseUrl.trim())) throw configError();
  const rawBaseUrl = configuredBaseUrl === undefined ? DEFAULT_BASE_URL : configuredBaseUrl;
  if (typeof rawBaseUrl !== "string" || rawBaseUrl.trim() !== rawBaseUrl || !ALLOWED_ORIGIN.test(rawBaseUrl)) throw configError();
  // Validate the raw spelling first: URL normalizes an explicit :443 away.
  const baseUrl = new URL(rawBaseUrl).origin;
  const allowedRecipients = new Set();
  if (deliveryMode === "pilot") {
    const source = env.CENTRAL_APPROVALS_ALLOWED_RECIPIENTS;
    if (typeof source !== "string" || !source.trim()) throw configError();
    for (const entry of source.split(",")) {
      const normalized = recipientEmail(entry);
      if (!normalized) throw configError();
      allowedRecipients.add(normalized);
    }
  }
  return {
    baseUrl,
    deliveryMode,
    assertDeliveryAllowed(value) {
      const email = recipientEmail(value);
      if (deliveryMode === "disabled" || !email || (deliveryMode === "pilot" && !allowedRecipients.has(email))) {
        throw Object.assign(new Error("Approval delivery is not enabled for this recipient."), {code: "approvals-delivery-blocked", status: 503});
      }
      return email;
    },
  };
}
