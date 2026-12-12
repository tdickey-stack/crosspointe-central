import test from "node:test";
import assert from "node:assert/strict";
import {parseKeywordUsesCsv} from "./next-steps-keyword-csv.js";

const header = "Keyword,Mobile Number,Date/Time";
const options = {keyword: "NEXT"};

test("selects exact keyword uses and preserves repeated numbers", () => {
  const csv = "\uFEFF\"Subscriber\"," + header + "\r\n" +
    "\"Example, \"\"A\"\"\nB\",\" NEXT \",\"(405) 555-0100\"," +
    "\"12/11/2026, 2:48 PM\"\r\n" +
    "\"Example\",\"nextsteps\",\"555\",\"not a timestamp\"\r\n" +
    "\"Example\",\"next\",\"(405) 555-0100\",\"2026-07-01 09:05:02\"\r\n";
  assert.deepEqual(parseKeywordUsesCsv(csv, options), [
    {mobileNumber: "(405) 555-0100", occurredAt: "2026-12-11T20:48:00.000Z",
      precisionMs: 60000},
    {mobileNumber: "(405) 555-0100", occurredAt: "2026-07-01T14:05:02.000Z"},
  ]);
});

test("handles separate date/time columns and a supplied time zone", () => {
  const csv = "Keyword Used,Phone Number,Date Sent,Time Sent\n" +
    "NEXT,000,3/1/2024,12:00 AM\nNEXT,000,3/1/2024,12:00 PM";
  const uses = parseKeywordUsesCsv(csv,
      {...options, timeZone: "Asia/Kathmandu"});
  assert.deepEqual(uses.map((use) => use.occurredAt), [
    "2024-02-29T18:15:00.000Z", "2024-03-01T06:15:00.000Z",
  ]);
});

test("an explicit offset resolves both occurrences in a DST fold", () => {
  const csv = header + "\nNext,000,2026-11-01T01:10:30.25-05:00\n" +
    "NEXT,000,2026-11-01T01:10:30.25-0600\nNEXT,000,2026-11-01T08:11:00Z";
  const uses = parseKeywordUsesCsv(csv, options);
  assert.deepEqual(uses.map((use) => use.occurredAt), [
    "2026-11-01T06:10:30.250Z", "2026-11-01T07:10:30.250Z",
    "2026-11-01T08:11:00.000Z",
  ]);
});

test("invalid timestamps fail without disclosing the CSV row", () => {
  for (const [stamp, reason] of [
    ["3/8/2026 2:30 AM", /nonexistent local time/],
    ["11/1/2026 1:30 AM", /Ambiguous/],
    ["2/29/2025 9:01 AM", /Invalid keyword timestamp/],
    ["3/8/2026", /Invalid keyword timestamp/],
    ["2026-01-01T12:01:00+02:70", /Invalid keyword timestamp/],
    ["2026-01-01T25:00:00Z", /Invalid keyword timestamp/],
  ]) {
    const csv = header + "\nNEXT,private," + stamp;
    assert.throws(() => parseKeywordUsesCsv(csv, options),
        (err) => reason.test(err.message) && !err.message.includes("private"));
  }
});

test("validates CSV structure and headers without matches", () => {
  const read = (csv) => parseKeywordUsesCsv(csv, options);
  assert.deepEqual(read(header), []);
  assert.throws(() => read(header + "\n\"unclosed"), /Malformed/);
  assert.throws(() => read(header + "\n\"NEXT\"z,1,2"), /Malformed/);
  assert.throws(() => read(header + "\nOTHER,1"), /column count/);
  assert.throws(() => read(header + ",Phone"), /Ambiguous/);
  assert.throws(() => read("Keyword,Date"), /requires/);
  const badZone = {...options, timeZone: "bad"};
  assert.throws(() => parseKeywordUsesCsv(header, badZone), /zone/);
});
