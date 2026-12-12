import test from "node:test";
import assert from "node:assert/strict";
import {findPilotKeywordUse} from "./pilot-keyword.js";

const mobileNumber = "+14055550101";
const accountNumber = "+14055550100";
const at = (minute) => `2026-12-12T12:${minute}:00.000Z`;
const config = {apiKey: "fixture", mobileNumber, accountNumber,
  after: at("00"), before: at("30")};
const row = (minute, text = "next") => ({number: accountNumber, text,
  direction: "IN", contact: {mobile_number: mobileNumber, pco_person_id: 5},
  created_at: at(minute)});
const page = (data, next = null) => ({data, meta: {next_cursor: next}});
const response = (body) => ({ok: true, json: async () => body});

test("uses only scoped GETs and selects the newest earlier exact text",
    async () => {
      const pages = [page([row("31"), row("30"), row("29", "next steps"),
        row("28", " NEXT "), {...row("27"), number: "97000"}], "next/page+"),
      page([row("26", "NeXt"), row("21"), row("00")])];
      let requests = 0;
      const result = await findPilotKeywordUse({...config, accountId: "49",
        fetchImpl: async (href, request) => {
          const url = new URL(href);
          assert.equal(url.origin, "https://api.getclearstream.com");
          assert.equal(url.pathname, "/v1/texts");
          assert.equal(url.searchParams.get("filter[direction]"), "IN");
          assert.equal(url.searchParams.get("filter[mobile_number]"),
              mobileNumber);
          assert.equal(url.searchParams.get("cursor"),
              requests ? "next/page+" : null);
          assert.equal(request.method, "GET");
          assert.equal(request.redirect, "error");
          assert.equal(request.headers["X-Account-Id"], "49");
          return response(pages[requests++]);
        }});
      assert.deepEqual(result, {mobileNumber, accountNumber, keyword: "NEXT",
        occurredAt: at("26"), pcoPersonId: "5"});
      assert.equal(requests, 2);
    });

test("includes the lower bound and stops once outside the pilot window",
    async () => {
      const older = {...row("00"), created_at: "2026-12-12T11:59:00Z"};
      const find = (data) => findPilotKeywordUse({...config,
        fetchImpl: async () => response(page(data, "unused"))});
      assert.equal((await find([row("00"), older])).occurredAt, at("00"));
      assert.equal(await find([older]), null);
    });

test("retains linked identity across repeated uses", async () => {
  const latest = {...row("25"), contact: {mobile_number: mobileNumber}};
  const result = await findPilotKeywordUse({...config,
    fetchImpl: async () => response(page([latest, row("24")]))});
  assert.equal(result.occurredAt, at("25"));
  assert.equal(result.pcoPersonId, "5");
});

test("rejects unscoped records, bad pagination, bad order or ambiguous IDs",
    async () => {
      for (const result of [
        {data: []},
        page([], "unused"),
        page([row("01")], "loop"),
        page([row("01"), row("02")]),
        page([{...row("01"), direction: "OUT"}]),
        page([{...row("01"), contact: {mobile_number: accountNumber}}]),
        page([row("10"), {...row("09"),
          contact: {mobile_number: mobileNumber, pco_person_id: 6}}]),
      ]) {
        await assert.rejects(() => findPilotKeywordUse({...config,
          fetchImpl: async () => response(result)}), /Unexpected Clearstream/);
      }
    });

test("sanitizes provider failures and validates input before accessing history",
    async () => {
      const fail = async () => {
        throw Error(mobileNumber);
      };
      await assert.rejects(() => findPilotKeywordUse({...config,
        fetchImpl: fail}), (e) => !e.message.includes(mobileNumber));
      await assert.rejects(() => findPilotKeywordUse({...config, after: "bad",
        fetchImpl: fail}), /configuration/);
    });
