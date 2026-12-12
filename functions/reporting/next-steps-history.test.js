/* eslint-disable require-jsdoc */

import assert from "node:assert/strict";
import test from "node:test";
import {matchNextStepsHistory} from "./next-steps-history.js";

const phoneA = "+14055550101";
const phoneB = "+14055550102";
const first = "2026-10-15T12:00:00Z";
const before = "2026-10-14T12:00:00Z";
const later = "2026-10-15T12:30:00Z";
const last = "2026-10-31T12:00:00Z";

function use(mobileNumber, occurredAt, pcoPersonId) {
  return {mobileNumber, occurredAt, pcoPersonId};
}

function form(id, personId, createdAt, ...mobileNumbers) {
  return {id, personId, createdAt, mobileNumbers};
}

test("matches the first later submission and counts repeats per phone", () => {
  const keywordUses = [use(phoneA, last), use("(405) 555-0101", first),
    use("1-405-555-0102", first, "p")];
  const submissions = [form("older", "p", before, phoneA),
    form("tied-b", "p", later, phoneA), form("last", "p", last),
    form("tied-a", "p", later), form("tied-a", "p", later)];
  const result = matchNextStepsHistory({keywordUses, submissions});
  assert.deepEqual(result, matchNextStepsHistory({
    keywordUses: keywordUses.reverse(),
    submissions: submissions.reverse()}));
  assert.deepEqual(result.summary, {keywordUseCount: 3, distinctTexters: 2,
    matchedTexters: 2, matchedPeople: 1, unmatchedTexters: 0,
    ambiguousTexters: 0, priorOnlyTexters: 0, invalidKeywordUses: 0,
    invalidSubmissions: 0});
  assert.deepEqual(result.rows[0], {mobileNumber: phoneA, personId: "p",
    firstKeywordAt: "2026-10-15T12:00:00.000Z", keywordUseCount: 2,
    status: "matched", reason: "mobile_number", submissionId: "tied-a",
    submittedAt: "2026-10-15T12:30:00.000Z"});
  assert.equal(result.rows[1].reason, "person_id");
});

test("shared or reassigned numbers and conflicting IDs stay ambiguous", () => {
  for (const [keywordUses, submissions] of [
    [[use(phoneA, first)],
      [form(1, "a", before, phoneA), form(2, "b", later, phoneA)]],
    [[use(phoneA, first, "a")],
      [form(1, "a", later), form(2, "b", later, phoneA)]],
    [[use(phoneA, first, "a"), use(phoneA, last, "b")], [form(1, "a", later)]],
  ]) {
    const {rows, summary} = matchNextStepsHistory({keywordUses, submissions});
    assert.equal(summary.ambiguousTexters, 1);
    assert.equal(summary.matchedPeople, 0);
    assert.equal(summary.unmatchedTexters, 0);
    assert.equal(rows[0].status, "ambiguous");
    assert.equal(rows[0].personId, null);
    assert.equal(rows[0].submissionId, null);
  }
});

test("distinguishes earlier, same-time and missing evidence", () => {
  const {rows, summary} = matchNextStepsHistory({keywordUses: [
    use(phoneA, first, 1), use(phoneB, first, 2),
    use("+44 20 7946 0123", first), use("4055550103", first, 3)],
  submissions: [form("a", 1, before),
    form("b", 2, "2026-10-15T07:00:00-05:00")]});
  assert.deepEqual(rows.map((row) => row.reason), ["only_earlier_submissions",
    "same_time_order_unknown", "no_submission_observed", "no_identity"]);
  assert.equal(rows[3].mobileNumber, "+442079460123");
  assert.equal(summary.priorOnlyTexters, 1);
  assert.equal(summary.unmatchedTexters, 4);
  assert.ok(rows.every((row) => row.status === "unmatched"));
  assert.ok(rows.every((row) => !row.submissionId));
});

test("lookback retains earlier conflicts and excludes future evidence", () => {
  const {rows, summary} = matchNextStepsHistory({asOf: later, lookbackDays: 1,
    keywordUses: [use(phoneA, before, "a"), use(phoneA, first, "b"),
      use(phoneB, "2026-10-14T12:30:00Z"), use(phoneB, later),
      use(phoneB, last, "c")],
    submissions: [form("a", "b", later), form("b", "c", last, phoneB),
      form("c", "d", later, phoneB)]});
  assert.equal(summary.keywordUseCount, 3);
  const byPhone = new Map(rows.map((row) => [row.mobileNumber, row]));
  assert.equal(byPhone.get(phoneA).status, "ambiguous");
  assert.equal(byPhone.get(phoneB).submissionId, "c");
});

test("minute-only texts establish order at the next minute boundary", () => {
  const minuteUse = {...use(phoneA, first, "p"), precisionMs: 60000};
  const insideMinute = form(1, "p", "2026-10-15T12:00:40Z");
  const boundary = form(2, "p", "2026-10-15T12:01:00Z");
  const compare = (keywordUses, submissions) =>
    matchNextStepsHistory({keywordUses, submissions}).rows[0];
  assert.equal(compare([minuteUse], [insideMinute]).reason,
      "same_time_order_unknown");
  assert.equal(compare([minuteUse], [boundary, insideMinute]).submissionId,
      "2");
  const exactUse = use(phoneA, "2026-10-15T12:00:30Z", "p");
  assert.equal(compare([exactUse, minuteUse], [insideMinute]).submissionId,
      "1");
});

test("invalid records are counted and cannot generate matches", () => {
  const {summary, rows} = matchNextStepsHistory({keywordUses: [
    use("405-555-0101 ext 1", first), use(null, first),
    use(phoneA, "2026-10-15"), use(phoneA, "2026-02-31T12:00:00Z"),
    use("+1", first), use("+1 405 555 0101", first)],
  submissions: [form("a", null, later, phoneA),
    form("b", "p", "invalid", phoneA)]});
  assert.equal(summary.invalidKeywordUses, 5);
  assert.equal(summary.invalidSubmissions, 2);
  assert.equal(summary.matchedPeople, 0);
  assert.equal(rows.length, 1);
});

test("rejects invalid windows and conflicting duplicate submissions", () => {
  const options = {keywordUses: [], submissions: []};
  for (const override of [{lookbackDays: 2}, {asOf: "missing"},
    {asOf: first, lookbackDays: 0}, {asOf: first, lookbackDays: 2.5}]) {
    assert.throws(() => matchNextStepsHistory({...options, ...override}));
  }
  assert.throws(() => matchNextStepsHistory({...options,
    submissions: [form(1, "a", later), form(1, "b", later)]}), /Conflicting/);
});
