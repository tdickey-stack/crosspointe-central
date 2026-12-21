import test from "node:test";
import assert from "node:assert/strict";
import {setupSermonText} from "./sermon-text.js";
import {sermonLink, watchUrl} from "./sermon-latest.js";

const video = {videoId: "abc123abc12"};
const church = {default: true, type: "longcode", can_send_texts: true,
  number: "+14053744740"};

function plan({subscribe = false, names = [], number = church,
  target = watchUrl(video)} = {}) {
  const writes = [];
  const fetchImpl = async (url, init) => {
    if (url === sermonLink) {
      assert.equal(init.headers, undefined);
      assert.equal(init.redirect, "manual");
      return Response.redirect(target, 302);
    }
    assert.equal(new URL(url).origin, "https://api.getclearstream.com");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers["X-Account-Id"], "42");
    if (init.method === "POST") {
      assert.equal(new URL(url).pathname, "/v1/keywords");
      writes.push(JSON.parse(init.body));
      return Response.json({data: {id: 824}});
    }
    if (url.endsWith("/keywords/824")) {
      return Response.json({data: {name: "sermon", longcode: church.number,
        opt_in: {enabled: subscribe}, workflow: {
          header: "CrossPointe Church", steps: [{action: {
            type: "autoresponse", text: writes[0].autoresponse_body,
            setting: "ALWAYS",
          }}],
        }}});
    }
    if (url.endsWith("/numbers")) return Response.json({data: [number]});
    return Response.json({data: names.map((name, i) => ({id: i + 1, name})),
      total: names.length, count: names.length,
      pages: 1, current_page: 1});
  };
  return {writes, run: (apply) => setupSermonText({apply, fetchImpl,
    latest: async () => video, accountId: "42", apiKey: "mock"})};
}

test("read-only plan and existing keywords never create a workflow",
    async () => {
      const initial = plan();
      assert.equal((await initial.run()).status, "available");
      assert.deepEqual(initial.writes, []);
      const existing = plan({names: ["next", "sermon"]});
      assert.equal((await existing.run(true)).status, "already-exists");
      assert.deepEqual(existing.writes, []);
    });

test("SMS setup needs the exact deployed link and approved default number",
    async () => {
      for (const f of [plan({target: "https://example.org/"}),
        plan({number: {...church, number: "+14055554740"}})]) {
        await assert.rejects(f.run(true));
        assert.deepEqual(f.writes, []);
      }
      const f = plan({names: ["NEXT", "NEWSLETTER"]});
      assert.equal((await f.run(true)).status, "verified");
      assert.deepEqual(f.writes, [{name: "SERMON", number: church.number,
        enable_opt_in: 0, enable_autoresponse: 1,
        autoresponse_header: "CrossPointe Church",
        autoresponse_body: "Watch the latest sermon here: " + sermonLink,
        autoresponse_setting: "ALWAYS"}]);
    });

test("unexpected opt-in status requires review without retry", async () => {
  const f = plan({subscribe: true});
  assert.equal((await f.run(true)).status, "verify-manually");
  assert.equal(f.writes.length, 1);
});
