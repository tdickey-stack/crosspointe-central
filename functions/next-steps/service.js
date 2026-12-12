import {createHash} from "node:crypto";

const dayMs = 86400000;
const claimGraceMs = 10 * 60000;
const legacyForm = "324465";

function digest(...parts) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function phone(value) {
  const number = String(value ?? "").trim().replace(/[\s().-]/g, "");
  if (/^\+1\d{10}$/.test(number) || /^\+[2-9]\d{6,14}$/.test(number)) {
    return number;
  }
  if (/^1\d{10}$/.test(number)) return "+" + number;
  if (/^\d{10}$/.test(number)) return "+1" + number;
  return null;
}

function senderNumber(value) {
  const short = String(value ?? "").trim();
  if (/^\d{5,6}$/.test(short)) return short;
  const from = phone(value);
  if (!from) throw new Error("Invalid SMS account number.");
  return from;
}

function idText(value) {
  if (value === null || value === undefined || value === "") return null;
  const id = String(value).trim();
  if (!/^[\w-]{1,150}$/.test(id)) throw new Error("Invalid source ID.");
  return id;
}

function instant(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.getTime();
  }
  const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i;
  if (typeof value !== "string" || !iso.test(value)) {
    throw new Error("A zoned source timestamp is required.");
  }
  const at = Date.parse(value);
  const date = value.slice(0, 10);
  const midnight = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(at) || midnight.toISOString().slice(0, 10) !== date) {
    throw new Error("Invalid source timestamp.");
  }
  return at;
}

function within(collection, start, end) {
  return collection.where("atMs", ">=", start).where("atMs", "<=", end);
}

export function pilotRecipient(policy, mobile) {
  if (policy?.mode !== "pilot" || typeof policy.phoneSha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(policy.phoneSha256)) return false;
  const canonical = phone(mobile);
  if (!canonical) return false;
  return createHash("sha256").update(canonical).digest("hex") ===
    policy.phoneSha256;
}

// Each identity has two single-field time indexes. Reversed deliveries can
// find the other event within one window, without scanning a church roster.
export function createNextStepsService({db, sendText, now = Date.now,
  matchWindowDays = 30, getSmsPolicy = () => null}) {
  if (!Number.isSafeInteger(matchWindowDays) || matchWindowDays < 1 ||
      matchWindowDays > 365) throw new Error("Invalid match window.");
  const windowMs = matchWindowDays * dayMs;
  const uses = db.collection("centralNextStepsKeywordUses");
  const forms = db.collection("centralNextStepsSubmissions");
  const identities = db.collection("centralNextStepsIdentities");
  const mobileIdentity = (mobile) => identities.doc(digest("phone", mobile));
  const personIdentity = (id) => identities.doc(digest("pco", id));

  function routes(mobiles, personId) {
    const refs = mobiles.map(mobileIdentity);
    if (personId) refs.push(personIdentity(personId));
    return refs;
  }

  // A known disagreement stays visible even after old events leave the window.
  function noteOwner(tx, snapshot, personId) {
    if (!personId) return;
    const previous = snapshot.data();
    if (!previous) {
      tx.set(snapshot.ref, {personId, shared: false});
    } else if (previous.personId !== personId && !previous.shared) {
      tx.update(snapshot.ref, {shared: true});
    }
  }

  async function recordKeyword({accountNumber, mobileNumber, pcoPersonId,
    occurredAt, keyword}, workflow) {
    const selected = workflow?.keyword ?? "NEXT";
    const formId = workflow?.formId ?? legacyForm;
    const from = senderNumber(accountNumber);
    if (String(keyword).trim().toUpperCase() !== selected ||
        (workflow && (!workflow.enabled || workflow.accountNumber !== from))) {
      return {submissionIds: []};
    }
    const mobile = phone(mobileNumber);
    if (!mobile) throw new Error("Invalid keyword mobile number.");
    const atMs = instant(occurredAt);
    if (workflow && atMs < instant(workflow.activeFrom)) {
      return {submissionIds: []};
    }
    const personId = idText(pcoPersonId);
    const useRef = uses.doc(digest(selected, from, mobile, atMs));
    const indexed = await db.runTransaction(async (tx) => {
      const [existing, owner] = await Promise.all([
        tx.get(useRef), tx.get(mobileIdentity(mobile)),
      ]);
      if (existing.exists &&
          (existing.data().formId ?? legacyForm) !== formId) {
        return [];
      }
      const linkedId = existing.data()?.personId ?? personId;
      const record = {atMs, mobile, from, personId: linkedId,
        formId, keyword: selected};
      if (!existing.exists || existing.data().personId !== linkedId) {
        tx.set(useRef, record);
      }
      noteOwner(tx, owner, personId);
      const refs = routes([mobile], linkedId);
      for (const ref of refs) {
        tx.set(ref.collection("keywordUses").doc(useRef.id), record);
      }
      return refs;
    });
    const snapshots = await Promise.all(indexed.map((ref) =>
      within(ref.collection("submissions"), atMs + 1, atMs + windowMs).get()));
    const ids = snapshots.flatMap((snap) => snap.docs.filter((doc) => {
      const stored = doc.data();
      return (stored.formId ?? legacyForm) === formId &&
        (stored.keyword ?? "NEXT") === selected &&
        (!stored.accountNumber || stored.accountNumber === from);
    }).map((doc) => doc.id));
    return {submissionIds: [...new Set(ids)].sort()};
  }

  async function recordSubmission({submissionId, personId, submittedAt,
    mobileNumbers = []}, workflow) {
    const id = idText(submissionId);
    if (!id) throw new Error("A submission ID is required.");
    const person = idText(personId);
    const atMs = instant(submittedAt);
    if (!Array.isArray(mobileNumbers)) throw new Error("Invalid mobile list.");
    const distinctMobiles = new Set(mobileNumbers.map(phone).filter(Boolean));
    const mobiles = [...distinctMobiles].sort();
    const suppliedMobile = mobileNumbers.some((v) => String(v ?? "").trim());
    const route = workflow ? {formId: workflow.formId,
      phoneFieldId: workflow.phoneFieldId, keyword: workflow.keyword,
      accountNumber: workflow.accountNumber, activeFrom: workflow.activeFrom} :
      {};
    const formRef = forms.doc(id);
    await db.runTransaction(async (tx) => {
      const previous = await tx.get(formRef);
      if (previous.exists) {
        if ((previous.data().formId ?? legacyForm) !==
            (route.formId ?? legacyForm) || previous.data().atMs !== atMs ||
            previous.data().personId !== person) {
          throw new Error("Conflicting source submission.");
        }
        // Profile details can change between deliveries. Keep the original.
        return;
      }
      const owners = await Promise.all(mobiles.map((mobile) =>
        tx.get(mobileIdentity(mobile))));
      tx.set(formRef, {...route, atMs, personId: person, mobiles,
        suppliedMobile, status: "pending"});
      for (const owner of owners) noteOwner(tx, owner, person);
      for (const ref of routes(mobiles, person)) {
        tx.set(ref.collection("submissions").doc(id), {...route, atMs});
      }
    });
    return {submissionIds: [id]};
  }

  async function findMatch(tx, form, from) {
    const first = Math.max(form.atMs - windowMs,
        form.activeFrom ? instant(form.activeFrom) : -Infinity);
    const snapshots = await Promise.all(routes(form.mobiles, form.personId)
        .map((ref) => tx.get(within(ref.collection("keywordUses"),
            first, form.atMs - 1))));
    const byMobile = new Map();
    for (const snapshot of snapshots) {
      for (const doc of snapshot.docs) {
        const use = doc.data();
        if (use.from !== from ||
            (use.formId ?? legacyForm) !== (form.formId ?? legacyForm) ||
            (use.keyword ?? "NEXT") !== (form.keyword ?? "NEXT")) continue;
        if (use.personId && form.personId && use.personId !== form.personId) {
          return {status: "ambiguous"};
        }
        const previous = byMobile.get(use.mobile);
        if (!previous || previous.atMs < use.atMs) {
          byMobile.set(use.mobile, {...use, id: doc.id});
        }
      }
    }
    if (byMobile.size === 0) return {status: "unmatched"};
    if (byMobile.size > 1) return {status: "ambiguous"};
    const [use] = byMobile.values();
    if ((form.suppliedMobile || form.mobiles.length) &&
        !form.mobiles.includes(use.mobile)) {
      return {status: "ambiguous"};
    }
    const owner = (await tx.get(mobileIdentity(use.mobile))).data();
    if (owner?.shared || (owner?.personId && form.personId &&
        owner.personId !== form.personId)) return {status: "ambiguous"};
    return {status: "matched", use};
  }

  async function dispatchConfirmation({submissionId, expectedAccountNumber,
    textBody = "", sendAfter, workflowActive = true, recheckWorkflow}) {
    const id = idText(submissionId);
    if (!id) throw new Error("A submission ID is required.");
    const ref = forms.doc(id);
    const from = senderNumber(expectedAccountNumber);
    const launchMs = sendAfter == null ? Infinity : instant(sendAfter);
    let body = textBody.trim();
    const claim = await db.runTransaction(async (tx) => {
      const form = (await tx.get(ref)).data();
      if (!form) throw new Error("Submission has not been recorded.");
      if (form.status === "sent") return {status: "already_sent"};
      if (["uncertain", "matched_no_sms", "workflow_inactive"]
          .includes(form.status)) {
        return {status: form.status};
      }
      const at = Number(now());
      if (form.status === "sending") {
        if (at < form.claimedAtMs + claimGraceMs) {
          return {status: "in_progress"};
        }
        tx.update(ref, {status: "uncertain"});
        return {status: "uncertain"};
      }
      if (!workflowActive ||
          (form.accountNumber && form.accountNumber !== from)) {
        tx.update(ref, {status: "workflow_inactive"});
        return {status: "workflow_inactive"};
      }
      const match = await findMatch(tx, form, from);
      if (match.status !== "matched") {
        if (match.status !== form.status) {
          tx.update(ref, {status: match.status});
        }
        return {status: match.status};
      }
      const evidence = {matchedMobile: match.use.mobile,
        keywordUseId: match.use.id, matchedAtMs: at};
      if (!body || !Number.isFinite(at) || at < form.atMs ||
          form.atMs < launchMs || match.use.atMs < launchMs ||
          !pilotRecipient(getSmsPolicy(), match.use.mobile)) {
        tx.update(ref, {...evidence, status: "matched_no_sms"});
        return {status: "matched_no_sms"};
      }
      tx.update(ref, {...evidence, status: "sending", claimedAtMs: at});
      return {status: "sending", to: match.use.mobile, claimedAtMs: at};
    });
    if (claim.status !== "sending") return claim;
    if (recheckWorkflow) {
      let current;
      try {
        current = await recheckWorkflow();
      } catch (error) {
        // No provider request has started. Release this claim for a retry.
        await db.runTransaction(async (tx) => {
          const form = (await tx.get(ref)).data();
          if (form.status === "sending" &&
              form.claimedAtMs === claim.claimedAtMs) {
            tx.update(ref, {status: "pending"});
          }
        });
        throw error;
      }
      if (!current) {
        await ref.update({status: "workflow_inactive"});
        return {status: "workflow_inactive"};
      }
      body = current.message.trim();
    }
    // Recheck the recipient after the asynchronous Firestore commit, directly
    // before the provider call. A disabled pilot consumes this submission.
    if (!body || !pilotRecipient(getSmsPolicy(), claim.to)) {
      await ref.update({status: "matched_no_sms"});
      return {status: "matched_no_sms"};
    }
    // Provider acceptance can precede a timeout or a failed Firestore write.
    // Replays of a claimed send never call the provider a second time.
    let result;
    try {
      result = await sendText({from, to: claim.to, textBody: body});
    } catch {
      await ref.update({status: "uncertain"});
      return {status: "uncertain"};
    }
    const providerMessageId = result?.messageId ?? result?.id ?? null;
    await ref.update({status: "sent", sentAtMs: Number(now()),
      providerMessageId});
    return {status: "sent"};
  }

  return {recordKeyword, recordSubmission, dispatchConfirmation};
}
