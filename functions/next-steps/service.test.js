import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {createNextStepsService} from "./service.js";
import {memoryStore} from "../approvals/testing/memory-store.js";

const from = "+14055550100";
const mobile = "+14055550101";
const otherMobile = "+14055550102";
const phoneHash = (number) => createHash("sha256").update(number).digest("hex");
const pilot = {mode: "pilot", phoneSha256: phoneHash(mobile)};
const keyword = {accountNumber: from, mobileNumber: "(405) 555-0101",
  occurredAt: "2026-10-14T12:00:00Z", keyword: "Next"};
const form = {submissionId: "f1", personId: "p1", mobileNumbers: [mobile],
  submittedAt: "2026-10-15T12:00:00Z"};
const delivery = {submissionId: "f1", expectedAccountNumber: from,
  sendAfter: "2026-10-14T00:00:00Z", textBody: "We received your form."};

function harness(options = {}) {
  const db = memoryStore();
  const sent = [];
  const service = createNextStepsService({db, getSmsPolicy: () => pilot,
    now: () => Date.parse("2026-11-01T00:00:00Z"), sendText: (message) => {
      sent.push(message);
      return {messageId: "receipt-1"};
    }, ...options});
  return {db, sent, ...service};
}

test("out-of-order delivery and concurrent replays send once", async () => {
  const h = harness();
  assert.deepEqual(await h.recordSubmission(form), {submissionIds: ["f1"]});
  assert.equal((await h.dispatchConfirmation(delivery)).status, "unmatched");
  assert.deepEqual(await h.recordKeyword(keyword), {submissionIds: ["f1"]});
  await h.recordKeyword({...keyword, mobileNumber: mobile});
  await h.recordKeyword({...keyword, occurredAt: "2026-10-14T13:00:00Z"});
  const results = await Promise.all([
    h.dispatchConfirmation(delivery), h.dispatchConfirmation(delivery),
  ]);
  assert.ok(results.some(({status}) => status === "sent"));
  await h.recordSubmission({...form, mobileNumbers: [otherMobile]});
  assert.equal((await h.dispatchConfirmation(delivery)).status, "already_sent");
  assert.deepEqual(h.sent, [{from, to: mobile, textBody: delivery.textBody}]);
  const receipt = h.db.data.get("centralNextStepsSubmissions/f1");
  assert.deepEqual(receipt.mobiles, [mobile]);
  assert.equal(receipt.providerMessageId, "receipt-1");
  assert.equal((await h.db.collection("centralNextStepsKeywordUses")
      .get()).size, 2);
});

test("PCO identity alone routes subsequent and reversed arrivals", async () => {
  for (const reversed of [false, true]) {
    const h = harness();
    const byPerson = {...keyword, pcoPersonId: "p1"};
    const noPhone = {...form, mobileNumbers: []};
    if (reversed) {
      await h.recordSubmission(noPhone);
      assert.deepEqual(await h.recordKeyword(byPerson),
          {submissionIds: ["f1"]});
    } else {
      await h.recordKeyword(byPerson);
      await h.recordSubmission(noPhone);
    }
    assert.equal((await h.dispatchConfirmation(delivery)).status, "sent");
    assert.equal(h.sent[0].to, mobile);
  }
});

test("rejects shared or conflicting candidate numbers", async () => {
  const cases = [
    async (h) => h.recordSubmission({...form, personId: "p2",
      submissionId: "f2"}),
    async (h) => h.recordKeyword({...keyword, pcoPersonId: "p2"}),
    async (h) => h.recordKeyword({...keyword, pcoPersonId: "p1",
      mobileNumber: otherMobile}),
  ];
  for (const conflict of cases) {
    const h = harness();
    await h.recordSubmission(form);
    await h.recordKeyword(keyword);
    await conflict(h);
    assert.equal((await h.dispatchConfirmation(delivery)).status, "ambiguous");
    assert.deepEqual(h.sent, []);
  }
});

test("a linked person cannot override a different form phone", async () => {
  for (const number of [otherMobile, "not a phone number"]) {
    const h = harness();
    await h.recordKeyword({...keyword, pcoPersonId: "p1"});
    await h.recordSubmission({...form, mobileNumbers: [number]});
    assert.equal((await h.dispatchConfirmation(delivery)).status, "ambiguous");
    assert.deepEqual(h.sent, []);
  }
});

test("requires the expected sender and a prior text within range", async () => {
  const h = harness({matchWindowDays: 1});
  await h.recordSubmission(form);
  const ignored = [
    {...keyword, keyword: "CONNECT"},
    {...keyword, occurredAt: "2026-10-14T11:59:59Z"},
    {...keyword, occurredAt: form.submittedAt},
    {...keyword, occurredAt: "2026-10-15T12:00:01Z"},
  ];
  for (const input of ignored) {
    assert.deepEqual(await h.recordKeyword(input), {submissionIds: []});
  }
  await h.recordKeyword({...keyword, accountNumber: "12345"});
  assert.equal((await h.dispatchConfirmation(delivery)).status, "unmatched");
  await h.recordKeyword(keyword);
  assert.equal((await h.dispatchConfirmation(delivery)).status, "sent");
  assert.equal(h.sent.length, 1);
});

test("tracking only and pre-launch matches are terminal", async () => {
  const cases = [{textBody: "  "}, {sendAfter: null},
    {sendAfter: form.submittedAt}, {sendAfter: "2026-10-15T12:00:01Z"}];
  for (const settings of cases) {
    const h = harness();
    await h.recordKeyword(keyword);
    await h.recordSubmission(form);
    const result = await h.dispatchConfirmation({...delivery, ...settings});
    assert.equal(result.status, "matched_no_sms");
    const replay = await h.dispatchConfirmation(delivery);
    assert.equal(replay.status, "matched_no_sms");
    assert.deepEqual(h.sent, []);
  }
  const h = harness();
  await h.recordKeyword(keyword);
  await h.recordSubmission(form);
  assert.equal((await h.dispatchConfirmation({...delivery,
    sendAfter: keyword.occurredAt})).status, "sent");
});

test("missing or nonpilot policy suppresses a match permanently", async () => {
  const disabled = [null, {}, {mode: "public", phoneSha256: pilot.phoneSha256},
    {mode: "pilot", phoneSha256: "bad"}, {mode: "pilot", phoneSha256: ""},
    {mode: "pilot", phoneSha256: phoneHash(otherMobile)}];
  for (const initial of disabled) {
    let policy = initial;
    const h = harness({getSmsPolicy: () => policy});
    await h.recordSubmission(form);
    await h.recordKeyword(keyword);
    assert.deepEqual(await h.dispatchConfirmation(delivery),
        {status: "matched_no_sms"});
    policy = pilot;
    assert.deepEqual(await h.dispatchConfirmation(delivery),
        {status: "matched_no_sms"});
    assert.deepEqual(h.sent, []);
  }
});

test("changing the pilot after the claim stops the provider call", async () => {
  let checks = 0;
  const h = harness({getSmsPolicy: () => {
    checks++;
    return checks === 1 ? pilot : {mode: "off"};
  }});
  await h.recordSubmission(form);
  await h.recordKeyword(keyword);
  assert.deepEqual(await h.dispatchConfirmation(delivery),
      {status: "matched_no_sms"});
  assert.equal(checks, 2);
  assert.deepEqual(await h.dispatchConfirmation(delivery),
      {status: "matched_no_sms"});
  assert.deepEqual(h.sent, []);
});

test("unknown provider acceptance prevents automatic resend", async () => {
  let attempts = 0;
  const h = harness({sendText: async () => {
    attempts++;
    throw new Error("Timed out waiting for provider response");
  }});
  await h.recordKeyword(keyword);
  await h.recordSubmission(form);
  for (let i = 0; i < 2; i++) {
    assert.equal((await h.dispatchConfirmation(delivery)).status, "uncertain");
  }
  assert.equal(attempts, 1);
});

test("stale claims become uncertain and are never reclaimed", async () => {
  const h = harness({now: () => new Date("2026-10-15T13:00:01Z")});
  await h.recordSubmission(form);
  const ref = h.db.doc("centralNextStepsSubmissions/f1");
  await ref.update({status: "sending",
    claimedAtMs: Date.parse(form.submittedAt)});
  assert.equal((await h.dispatchConfirmation(delivery)).status, "uncertain");
  assert.deepEqual(h.sent, []);
});

test("scopes evidence to the original form, keyword and sender", async () => {
  const h = harness();
  const route = {formId: "100", phoneFieldId: "44", accountNumber: from,
    activeFrom: delivery.sendAfter, keyword: "SERVE", enabled: true};
  const another = {...route, formId: "101"};
  await h.recordSubmission(form, route);
  await h.recordSubmission({...form, submissionId: "f2"}, another);
  await h.recordKeyword(keyword);
  assert.equal((await h.dispatchConfirmation(delivery)).status, "unmatched");
  const use = {...keyword, keyword: "SERVE"};
  assert.deepEqual(await h.recordKeyword({...use, accountNumber: "12345"},
      route), {submissionIds: []});
  assert.deepEqual(await h.recordKeyword({...use, occurredAt:
    "2026-10-13T23:59:00Z"}, route), {submissionIds: []});
  assert.deepEqual(await h.recordKeyword(use, route), {submissionIds: ["f1"]});
  assert.deepEqual(await h.recordKeyword(use, another), {submissionIds: []});
  assert.equal((await h.dispatchConfirmation({...delivery, submissionId: "f2"}))
      .status, "unmatched");
  assert.equal((await h.dispatchConfirmation(delivery)).status, "sent");
  await assert.rejects(h.recordSubmission(form, another), /Conflicting/);
  assert.equal(h.sent.length, 1);
});

test("legacy untagged evidence matches the original NEXT form", async () => {
  const h = harness();
  await h.recordKeyword(keyword);
  for (const record of h.db.data.values()) {
    delete record.keyword;
    delete record.formId;
  }
  await h.recordSubmission(form);
  assert.equal((await h.dispatchConfirmation(delivery)).status, "sent");
  assert.equal((await h.dispatchConfirmation(delivery)).status, "already_sent");
});

test("a failed final settings read releases the unsent claim", async () => {
  const h = harness();
  await h.recordSubmission(form);
  await h.recordKeyword(keyword);
  await assert.rejects(h.dispatchConfirmation({...delivery,
    recheckWorkflow: async () => {
      throw new Error("Temporary read failure");
    },
  }), /Temporary read failure/);
  assert.equal(h.sent.length, 0);
  const result = await h.dispatchConfirmation({...delivery,
    recheckWorkflow: async () => ({message: "Updated wording"})});
  assert.equal(result.status, "sent");
  assert.equal(h.sent[0].textBody, "Updated wording");
});
