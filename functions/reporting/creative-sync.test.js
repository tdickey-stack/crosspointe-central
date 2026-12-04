import assert from "node:assert/strict";
import test from "node:test";
import {syncCreativeReporting} from "./creative-sync.js";

const now = new Date("2026-12-04T15:00:00Z");
const unexpected = () => {
  throw Error("Unexpected credential, source or storage access");
};

test("an unconfigured scheduler never opens a source or requests credentials",
    async () => {
      const result = await syncCreativeReporting({env: {}, now,
        readSecret: unexpected, getToken: unexpected, fetchImpl: unexpected,
        store: {saveCreativeSnapshot: unexpected}});
      assert.deepEqual(result, {});
    });

test("one failed provider leaves the other source's save intact", async () => {
  const writes = [];
  const env = {REPORTING_YOUTUBE_CHANNEL_ID: "configured",
    REPORTING_CLEARSTREAM_ACCOUNT_ID: "43",
    REPORTING_CLEARSTREAM_TIME_ZONE: "America/Chicago"};
  let calls = 0;
  await assert.rejects(syncCreativeReporting({env, now, getToken: unexpected,
    readSecret: async (name) => {
      assert.equal(name, "REPORTING_CLEARSTREAM_API_KEY");
      return "test-key";
    },
    fetchImpl: async (url) => {
      calls++;
      assert.equal(url.hostname, "api.getclearstream.com");
      return {ok: true, json: async () => ({
        totals: {uses: {count: 0}},
        meta: {timezone: "America/Chicago",
          start: "2026-11-01T00:00:00-05:00",
          end: "2026-11-30T23:59:59-06:00"},
      })};
    },
    store: {
      async saveCreativeSnapshot(...args) {
        writes.push(args);
        return {added: 1};
      },
    },
  }), /failed for youtube\./);
  assert.equal(calls, 1);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], "clearstream");
  assert.equal(writes[0][2].date, "2026-11-30");
  assert.equal(writes[0][2].values["creative-sms-keyword-uses"], 0);
});
