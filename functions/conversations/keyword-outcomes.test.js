import assert from "node:assert/strict";
import test from "node:test";
import {keywordOutcomes} from "./keyword-outcomes.js";

const workflows = "centralSocialWorkflows";
const email = "centralSocialEmailConsents";
const sms = "centralSocialSmsRequests";
const from = new Date("2026-12-10T06:00:00Z");
const until = new Date("2026-12-11T06:00:00Z");
const period = {from, until};
const request = {source: "NEXT", version: "next-v1", requestedAt: from};
const confirmed = {...request, confirmedAt: from, status: "confirmed"};
const news = {...confirmed, source: "NEWSLETTER", topic: "newsletter",
  version: "newsletter-v1", smsConsent: true};

function fixture(data) {
  const reads = [];
  const db = {collection(collection) {
    const read = {collection, filters: []};
    reads.push(read);
    return {
      where(...filter) {
        read.filters.push(filter);
        return this;
      },
      limit(n) {
        read.limit = n;
        return this;
      },
      select(...fields) {
        read.fields = fields;
        return this;
      },
      async get() {
        let rows = data[collection] || [];
        if (rows instanceof Error) throw rows;
        for (const [field, op, value] of read.filters) {
          if (op === "in") rows = rows.filter((r) => value.includes(r[field]));
          if (op === ">=") rows = rows.filter((r) => r[field] >= value);
          if (op === "<") rows = rows.filter((r) => r[field] < value);
        }
        return {docs: rows.slice(0, read.limit).map((r) => ({
          id: r.id || r.keyword || "private-contact-key",
          data: () => Object.fromEntries(read.fields.map((k) => [k, r[k]])),
        }))};
      },
    };
  }};
  return {db, reads};
}

function outcome(keyword, emails, smsRequests) {
  return {keyword, forms: null, emails, smsRequests};
}

test("reads only projected signup data, never pilot form records", async () => {
  const {db, reads} = fixture({
    [email]: [confirmed, {...news, address: "private@example.org",
      mobile: "private-number", smsStatus: "rejected"}],
    [sms]: [{...request, unavailable: true}],
  });
  assert.deepEqual(await keywordOutcomes(db, period), {
    rows: [outcome("NEWSLETTER", 1, 1), outcome("NEXT", 1, 1)],
    forms: null, emails: 2, smsRequests: 2, partial: false,
  });
  assert.deepEqual(reads, [
    {collection: workflows, fields: ["keyword", "kind"], limit: 501,
      filters: [["kind", "in", ["next", "newsletter"]]]},
    {collection: email, limit: 5001, filters: [
      ["confirmedAt", ">=", from], ["confirmedAt", "<", until]],
    fields: ["source", "version", "topic", "status", "smsConsent"]},
    {collection: sms, limit: 5001, filters: [
      ["requestedAt", ">=", from], ["requestedAt", "<", until]],
    fields: ["source", "version"]},
  ]);
});

test("uses confirmation time and requires confirmed newsletter consent",
    async () => {
      const earlier = new Date(from.getTime() - 1);
      const {db} = fixture({
        [email]: [{...news, requestedAt: earlier},
          {...news, smsConsent: false}, {...news, smsConsent: "yes"},
          {...news, confirmedAt: until}, {...news, confirmedAt: earlier},
          {...news, status: "pending"}, {...news, status: "suppressed"},
          {...news, version: "next-v1"}, {...confirmed, status: "queued"}],
        [sms]: [request, {...request, requestedAt: until},
          {...request, requestedAt: earlier}, {...request, version: "v2"}],
      });
      assert.deepEqual((await keywordOutcomes(db, period)).rows,
          [outcome("NEWSLETTER", 3, 1), outcome("NEXT", 0, 1)]);
    });

test("only accepts default or saved sources for the correct topic",
    async () => {
      const {db} = fixture({
        [workflows]: [{keyword: "JOIN", kind: "next", active: false},
          {keyword: "UPDATES", kind: "newsletter"},
          {keyword: "LINK", kind: "link"},
          {keyword: "FORGED", kind: "next", id: "OTHER"},
          {keyword: "private@example.org", kind: "next"}],
        [email]: [{...confirmed, source: "JOIN"}, {...news, source: "JOIN"},
          {...news, source: "UPDATES"}, {...confirmed, source: "NEWSLETTER"},
          {...news, source: "NEXT"}, {...confirmed, source: "private"}],
        [sms]: ["JOIN", "UPDATES", "LINK", "FORGED", "private@example.org"]
            .map((source) => ({...request, source})),
      });
      assert.deepEqual(await keywordOutcomes(db, period), {
        rows: [outcome("JOIN", 1, 1), outcome("NEWSLETTER", 0, 0),
          outcome("NEXT", 0, 0), outcome("UPDATES", 1, 1)],
        forms: null, emails: 2, smsRequests: 2, partial: false,
      });
    });

test("missing or truncated reads never produce incomplete totals", async () => {
  const error = new Error("private provider error");
  for (const failure of [error, Array(5001).fill(news)]) {
    const {db} = fixture({[email]: failure, [sms]: [request]});
    assert.deepEqual(await keywordOutcomes(db, period), {
      rows: [outcome("NEWSLETTER", null, null), outcome("NEXT", null, 1)],
      forms: null, emails: null, smsRequests: null, partial: true,
    });
  }
  const {db} = fixture({[email]: [news], [sms]: error});
  assert.deepEqual(await keywordOutcomes(db, period), {
    rows: [outcome("NEWSLETTER", 1, 1), outcome("NEXT", 0, null)],
    forms: null, emails: 1, smsRequests: null, partial: true,
  });
  for (const failure of [error, Array(501).fill({kind: "next"})]) {
    const sourceFailure = fixture({[workflows]: failure});
    assert.deepEqual(await keywordOutcomes(sourceFailure.db, period), {
      rows: [], forms: null, emails: null, smsRequests: null, partial: true,
    });
  }
});

test("one keyword can identify a default page and another saved topic",
    async () => {
      const {db} = fixture({
        [workflows]: [{keyword: "NEXT", kind: "newsletter"}],
        [email]: [confirmed, {...news, source: "NEXT"}],
        [sms]: [request],
      });
      assert.deepEqual((await keywordOutcomes(db, period)).rows,
          [outcome("NEWSLETTER", 0, 0), outcome("NEXT", 2, 2)]);
      const missing = fixture({
        [workflows]: [{keyword: "NEXT", kind: "newsletter"}],
        [email]: new Error(), [sms]: [request],
      });
      assert.equal((await keywordOutcomes(missing.db, period)).rows[1]
          .smsRequests, null);
    });
