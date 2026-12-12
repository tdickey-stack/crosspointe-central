const legacyFormId = "324465";
const numericId = /^[1-9]\d{0,19}$/;
const standard = new Set(Array.from(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡" +
    "ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"));
const extended = new Set(Array.from("^{}\\[~]|€\f"));

export class WorkflowError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function document(db) {
  return db.collection("centralKeywordWorkflowSettings").doc("config");
}

function legacy(env) {
  return {formId: legacyFormId, phoneFieldId: "2303593", keyword: "NEXT",
    accountNumber: "+14053744740",
    message: env.NEXT_STEPS_CONFIRMATION_TEXT || "",
    enabled: Boolean(env.NEXT_STEPS_LIVE_FROM), version: 0,
    activeFrom: env.NEXT_STEPS_LIVE_FROM || null};
}

function workflows(snapshot, env) {
  return {[legacyFormId]: legacy(env), ...snapshot.data()?.workflows};
}

export async function getWorkflow(db, formId, env = process.env) {
  if (!numericId.test(formId)) return null;
  const snapshot = await document(db).get();
  return workflows(snapshot, env)[formId] || null;
}

export async function listWorkflows(db, env = process.env) {
  return Object.values(workflows(await document(db).get(), env))
      .sort((a, b) => a.keyword.localeCompare(b.keyword));
}

function validateMessage(message) {
  if (!message) throw new WorkflowError(400, "Enter a confirmation message.");
  let units = 0;
  for (const ch of message) {
    if (standard.has(ch)) units++;
    else if (extended.has(ch)) units += 2;
    else {
      if (message.length > 335) {
        throw new WorkflowError(400,
            "Shorten the Unicode message to 335 characters or fewer.");
      }
      return;
    }
  }
  if (units > 765) {
    throw new WorkflowError(400,
        "Shorten the message to fit Clearstream's 765-character limit.");
  }
}

function inputText(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function validateWorkflow(raw) {
  const formId = inputText(raw?.formId);
  const phoneFieldId = inputText(raw?.phoneFieldId);
  if (!numericId.test(formId) || !numericId.test(phoneFieldId)) {
    throw new WorkflowError(400,
        "Choose a Planning Center form and its phone question.");
  }
  const accountNumber = inputText(raw.accountNumber);
  if (!/^(?:\+[1-9]\d{6,14}|\d{5,6})$/.test(accountNumber)) {
    throw new WorkflowError(400,
        "Use the full Clearstream number with country code or a shortcode.");
  }
  const keyword = inputText(raw.keyword).toUpperCase();
  if (!/^[A-Z0-9]{1,100}$/.test(keyword)) {
    throw new WorkflowError(400, "Enter a valid Clearstream keyword.");
  }
  const message = inputText(raw.message);
  validateMessage(message);
  if (typeof raw.enabled !== "boolean") {
    throw new WorkflowError(400, "Choose a workflow status.");
  }
  return {formId, phoneFieldId, accountNumber, keyword, message,
    enabled: raw.enabled};
}

export async function saveWorkflow(db, body, env = process.env) {
  const next = validateWorkflow(body?.workflow);
  const expected = body.expectedVersion;
  if (!Number.isSafeInteger(expected) || expected < 0) {
    throw new WorkflowError(400, "A workflow version is required.");
  }
  const ref = document(db);
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const routes = workflows(snapshot, env);
    const previous = routes[next.formId];
    if ((previous?.version ?? 0) !== expected) {
      throw new WorkflowError(409,
          "This workflow changed. Reload it before saving.");
    }
    if (next.enabled && Object.values(routes).some((route) =>
      route.formId !== next.formId && route.enabled &&
      route.keyword === next.keyword && route.accountNumber ===
      next.accountNumber)) {
      throw new WorkflowError(409,
          "This keyword and sending number already have an active workflow.");
    }
    const sameRoute = previous?.enabled && previous.keyword === next.keyword &&
      previous.phoneFieldId === next.phoneFieldId &&
      previous.accountNumber === next.accountNumber;
    const saved = {...next, version: expected + 1, activeFrom: sameRoute ?
      previous.activeFrom : new Date().toISOString()};
    tx.set(ref, {workflows: {
      ...snapshot.data()?.workflows, [next.formId]: saved,
    }});
    return saved;
  });
}
