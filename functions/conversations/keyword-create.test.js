import test from "node:test";
import assert from "node:assert/strict";
import {createKeywordSetup} from "./keyword-create.js";
import {sermonLink, watchUrl} from "./sermon-latest.js";

const env = {KEYWORD_SMS_CREATION: "true",
  REPORTING_CLEARSTREAM_ACCOUNT_ID: "42"};
const guide = "https://drive.google.com/file/d/" +
  "13FuUH4oLTGUPZSeJrNisjW65Tzz42198/view?usp=sharing";
const next = "https://central.crosspointe.tv/next-step?";
const video = {videoId: "abc123abc12"};
const church = {default: true, type: "longcode", can_send_texts: true,
  number: "+14053744740"};
const request = {action: "createSms", keyword: "GUIDE", revision: 2,
  confirm: "GUIDE"};
const sermon = {...request, keyword: "SERMON", confirm: "SERMON", revision: 0};
const saved = {keyword: "GUIDE", revision: 2, kind: "link", url: guide};
const api = "https://api.getclearstream.com/v1/";

function fixture(options = {}) {
  const state = {calls: [], writes: [], keyReads: 0, reads: 0, claims: 0};
  const db = {collection: (name) => ({doc: (keyword) => ({
    get: async () => {
      assert.equal(name, "centralSocialWorkflows");
      assert.equal(keyword, "GUIDE");
      state.reads++;
      return {data: () => options.saved === undefined ? saved : options.saved};
    },
    create: async (entry) => {
      assert.equal(name, "centralKeywordSmsSetups");
      assert.equal(keyword, entry.keyword);
      state.claims++;
      if (options.unavailable) throw new Error("private");
      if (state.entry) throw Object.assign(new Error("private"), {code: 6});
      state.entry = entry;
    },
    update: async (entry) => {
      assert.equal(name, "centralKeywordSmsSetups");
      if (options.updateFails) throw new Error("private");
      Object.assign(state.entry, entry);
    },
  })})};
  const fetchImpl = async (url, init) => {
    state.calls.push({url, ...init});
    if (url === sermonLink) {
      return Response.redirect(options.redirect || watchUrl(video), 302);
    }
    assert.ok(url.startsWith(api));
    assert.equal(init.redirect, "error");
    assert.equal(init.headers["X-Account-Id"], "42");
    assert.equal(init.headers["X-Api-Key"], "fixture");
    assert.ok(init.signal instanceof AbortSignal);
    if (init.method === "POST") {
      assert.equal(url, api + "keywords");
      assert.equal(state.entry.status, "review");
      state.writes.push(JSON.parse(init.body));
      if (options.post) return options.post();
      return Response.json({data: {id: 815}});
    }
    assert.equal(init.method, "GET");
    assert.equal(init.cache, "no-store");
    if (url.startsWith(api + "keywords?")) {
      const page = Number(new URL(url).searchParams.get("page"));
      const pages = options.pages || [[]];
      if (options.catalog) return options.catalog();
      return Response.json({pages: pages.length, current_page: page,
        data: pages[page - 1]});
    }
    if (url === api + "numbers") {
      if (options.change) options.saved = options.change;
      return Response.json({data: options.numbers || [church]});
    }
    assert.equal(url, api + "keywords/815");
    const [write] = state.writes;
    const item = {name: write.name.toLowerCase(), longcode: church.number,
      opt_in: {enabled: false}, workflow: {
        header: "CrossPointe Church", steps: [{action: {type: "autoresponse",
          text: write.autoresponse_body, setting: "ALWAYS"}}],
      }};
    if (options.modify) options.modify(item);
    return Response.json({data: item});
  };
  const handle = createKeywordSetup({db, fetchImpl, latest: async () => video,
    authorize: options.authorize || (async () => true),
    env: {...env, ...options.env}, apiKey: () => {
      state.keyReads++;
      return options.key ?? "fixture";
    }});
  state.run = async (body = request, method = "POST") => {
    const res = {code: 200, set: () => res, status: (code) => {
      res.code = code;
      return res;
    }, json: (data) => ({code: res.code, data})};
    return handle({body, method}, res);
  };
  return state;
}

test("requires explicit enablement, authorization and exact POST", async () => {
  for (const [options, code] of [
    [{env: {KEYWORD_SMS_CREATION: "1"}}, 403],
    [{authorize: async () => false}, 403],
    [{authorize: async () => {
      throw Object.assign(new Error("private"), {status: 401});
    }}, 401],
    [{authorize: async () => "true"}, 403],
    [{}, 405],
  ]) {
    const f = fixture(options);
    assert.equal((await f.run(request, code === 405 ? "GET" : "POST")).code,
        code);
    assert.equal(f.keyReads + f.reads + f.calls.length + f.claims, 0);
  }
  const f = fixture();
  for (const override of [{action: "save"}, {confirm: "guide"},
    {revision: 0}, {revision: "2"}, {revision: 1.1}, {number: church.number},
    {url: guide}, {active: true}, {keyword: "SERMON", confirm: "SERMON"},
    ...["next", "GO1", "GO_1", "A".repeat(25), "GUIDE/../NEXT"].map(
        (keyword) => ({keyword, confirm: keyword}))]) {
    assert.equal((await f.run({...request, ...override})).code, 400);
  }
  assert.equal(f.keyReads + f.reads + f.calls.length + f.claims, 0);
});

test("rejects missing or changed links, plain text and unsafe data",
    async () => {
      for (const item of [null, {...saved, revision: 3},
        {...saved, keyword: "EXTRA"}, {...saved, kind: "message", url: ""},
        {...saved, kind: "form"}, {...saved, kind: "next", url: next},
        {...saved, url: "https://untrusted.example/"},
        {...saved, kind: "newsletter", url: next +
          "topic=newsletter&source=GUIDE"}]) {
        const f = fixture({saved: item});
        assert.ok([400, 409].includes((await f.run()).code));
        assert.equal(f.keyReads + f.calls.length + f.claims, 0);
      }
      const f = fixture({change: {...saved, revision: 3}});
      assert.equal((await f.run()).code, 409);
      assert.equal(f.writes.length + f.claims, 0);
    });

test("fails closed on config, catalog, number or reservation failures",
    async () => {
      for (const options of [{key: ""}, {env: {REPORTING_CLEARSTREAM_ACCOUNT_ID:
        "42/"}}, {catalog: () => new Response("private", {status: 403})},
      {catalog: () => Response.json({data: []})}, {pages: [[{}]]},
      {pages: [[], []]}, {numbers: []}, {numbers: [church, church]},
      {numbers: [church, {...church, number: "+14055550101"}]},
      {numbers: [{...church, default: 1}]},
      {numbers: [{...church, can_send_texts: false}]},
      {numbers: [{...church, type: "shortcode"}]}, {unavailable: true}]) {
        const f = fixture(options);
        const result = await f.run();
        assert.equal(result.code, 503);
        assert.doesNotMatch(result.data.error, /private/);
        assert.equal(f.writes.length, 0);
        assert.equal(f.entry, undefined);
      }
    });

test("existing names on any number or page block creation", async () => {
  for (const body of [request, sermon]) {
    const f = fixture({pages: [[{name: "NEXT"}],
      [{name: body.keyword.toLowerCase(), number: "+14055550101"}]]});
    const result = await f.run(body);
    assert.equal(result.code, 409);
    assert.equal(result.data.status, "already-exists");
    assert.equal(f.calls.length, 2);
    assert.equal(f.writes.length + f.claims, 0);
  }
});

test("only verified saved links create a single always-on reply", async () => {
  const newsletter = {SOCIAL_OPTIN_NEWSLETTER_ENABLED: "true",
    SOCIAL_OPTIN_EMAIL_ENABLED: "true", SOCIAL_OPTIN_NEWSLETTER_LIST_ID: "13",
    SOCIAL_OPTIN_SMS_LIST_ID: "12"};
  for (const [kind, url] of [["link", guide], ["link", "https://crosspointe.tv/"],
    ["form", "https://crosspointetv.churchcenter.com/people/forms/32"],
    ["sermon", watchUrl(video)], ["next", next + "source=GUIDE"],
    ["newsletter", next + "topic=newsletter&source=GUIDE"]]) {
    const f = fixture({saved: {...saved, kind, url},
      env: kind === "newsletter" ? newsletter : {}});
    assert.deepEqual(await f.run(),
        {code: 200, data: {status: "verified", keyword: "GUIDE"}});
    assert.deepEqual(f.calls.map((c) => c.method), ["GET", "GET", "POST",
      "GET"]);
    assert.deepEqual(f.writes, [{name: "GUIDE", number: church.number,
      enable_opt_in: 0, enable_autoresponse: 1,
      autoresponse_header: "CrossPointe Church",
      autoresponse_setting: "ALWAYS",
      autoresponse_body: "Here is your CrossPointe link: " + url}]);
    assert.equal(f.entry.status, "verified");
    assert.equal(f.entry.revision, 2);
  }
});

test("SERMON uses only the deployed permanent link after verification",
    async () => {
      const bad = fixture({redirect: "https://example.org/"});
      assert.equal((await bad.run(sermon)).code, 503);
      assert.equal(bad.claims + bad.writes.length, 0);
      const f = fixture();
      assert.equal((await f.run(sermon)).data.status, "verified");
      assert.equal(f.reads, 0);
      assert.equal(f.entry.revision, 0);
      assert.equal(f.writes.length, 1);
      assert.equal(f.writes[0].autoresponse_body,
          "Watch the latest sermon here: " + sermonLink);
      const link = f.calls.find((c) => c.url === sermonLink);
      assert.equal(link.headers, undefined);
    });

test("concurrent requests and stale catalog replays cannot duplicate setup",
    async () => {
      for (const body of [request, sermon]) {
        const f = fixture();
        const results = await Promise.all([f.run(body), f.run(body)]);
        assert.deepEqual(results.map((v) => v.code).sort(), [200, 409]);
        assert.equal((await f.run(body)).code, 409);
        assert.equal(f.writes.length, 1);
        assert.equal(f.entry.status, "verified");
      }
    });

test("ambiguous results keep the review lock across retries", async () => {
  for (const options of [{post: () => {
    throw new Error("private");
  }}, {post: () => new Response("private", {status: 500})},
  {post: () => Response.json({data: {id: "../private"}})},
  {updateFails: true}, ...[
    (item) => item.opt_in.enabled = true,
    (item) => item.workflow.header = "private",
    (item) => item.workflow.steps.push({action: {type: "add_to_list"}}),
    (item) => item.workflow.steps[0].action.setting = "ONCE",
    (item) => item.workflow.steps[0].action.text = "private",
    (item) => item.longcode = "+14055550101",
  ].map((modify) => ({modify}))]) {
    const f = fixture(options);
    const first = await f.run();
    assert.equal(first.code, 503);
    assert.equal(first.data.status, "verify-manually");
    assert.doesNotMatch(JSON.stringify(first), /private/);
    assert.equal(f.entry.status, "review");
    const retry = await f.run();
    assert.equal(retry.code, 409);
    assert.equal(retry.data.status, "verify-manually");
    assert.equal(f.writes.length, 1);
  }
});

test("an enrollment draft cannot be published as an SMS autoresponse",
    async () => {
      const f = fixture({saved: {...saved, kind: "workflow"}});
      assert.equal((await f.run()).code, 400);
      assert.equal(f.writes.length + f.calls.length, 0);
    });
