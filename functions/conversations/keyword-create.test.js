import test from "node:test";
import assert from "node:assert/strict";
import {createKeywordLink} from "./keyword-activity.js";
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
const saved = {keyword: "GUIDE", revision: 2, kind: "link", url: guide,
  message: "Here is your guide!"};
const api = "https://api.getclearstream.com/v1/";

function fixture(options = {}) {
  const state = {calls: [], writes: [], keyReads: 0, reads: 0, claims: 0};
  const db = {collection: (name) => ({doc: (keyword) => ({
    get: async () => {
      if (name === "centralKeywordSmsSetups") {
        return {data: () => state.entry};
      }
      assert.equal(name, "centralSocialWorkflows");
      assert.equal(keyword, "GUIDE");
      state.reads++;
      return {data: () => options.saved === undefined ? saved : options.saved};
    },
    set: (entry) => {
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
  let pending = Promise.resolve();
  db.runTransaction = (work) => {
    const transaction = pending.then(() => work({
      get: (ref) => ref.get(), set: (ref, value) => ref.set(value),
    }));
    pending = transaction.catch(() => {});
    return transaction;
  };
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
      if (options.catalog) return options.catalog(page);
      return Response.json({pages: pages.length, current_page: page,
        count: pages[page - 1].length, total: pages.flat().length,
        data: pages[page - 1].map((entry, i) =>
          ({id: page * 100 + i, ...entry}))});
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
    uploads: options.uploads || (async () => [video]),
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
  state.visit = async (path = "/k/GUIDE-2", method = "GET") => {
    const res = {set(key, value) {
      this[key] = value;
      return this;
    }, status(code) {
      this.code = code;
      return this;
    }, end() {}};
    await createKeywordLink(db)({path, method}, res);
    return res;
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
    {url: guide}, {shortenLink: 1}, {shortenLink: "false"},
    {shortenLink: true, url: guide}, {...sermon, shortenLink: true},
    {active: true}, {keyword: "SERMON", confirm: "SERMON"},
    ...["next", "GO1", "GO_1", "A".repeat(25), "GUIDE/../NEXT"].map(
        (keyword) => ({keyword, confirm: keyword}))]) {
    assert.equal((await f.run({...request, ...override})).code, 400);
  }
  assert.equal(f.keyReads + f.reads + f.calls.length + f.claims, 0);
});

test("rejects missing or changed links, empty replies and unsafe data",
    async () => {
      for (const item of [null, {...saved, revision: 3},
        {...saved, keyword: "EXTRA"},
        {...saved, kind: "message", url: "", message: ""},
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

test("SMS creation rechecks access after provider reads", async () => {
  const f = fixture({authorize: async () => f.calls.length === 0});
  assert.equal((await f.run()).code, 403);
  assert.ok(f.calls.length > 0);
  assert.equal(f.claims, 0);
  assert.deepEqual(f.writes, []);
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
    assert.deepEqual(await f.run({...request, shortenLink: false}),
        {code: 200, data: {status: "verified", keyword: "GUIDE"}});
    assert.deepEqual(f.calls.map((c) => c.method), ["GET", "GET", "POST",
      "GET"]);
    assert.deepEqual(f.writes, [{name: "GUIDE", number: church.number,
      enable_opt_in: 0, enable_autoresponse: 1,
      autoresponse_header: "CrossPointe Church",
      autoresponse_setting: "ALWAYS",
      autoresponse_body: saved.message + " " + url}]);
    assert.equal(f.entry.shortDestinations, undefined);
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

test("message-only SMS and links use trimmed saved text within 320 characters",
    async () => {
      const draft = {...saved, kind: "message", url: "", smsOnly: true,
        message: "  Welcome to CrossPointe!  "};
      const f = fixture({saved: draft});
      assert.equal((await f.run()).data.status, "verified");
      assert.equal(f.writes[0].autoresponse_body, draft.message.trim());
      const url = "https://crosspointe.tv/" + "x".repeat(100);
      const message = "a".repeat(320 - url.length - 1);
      const link = fixture({saved: {...saved, url, message}});
      assert.equal((await link.run()).data.status, "verified");
      assert.equal(link.writes[0].autoresponse_body, message + " " + url);
      for (const item of [
        {...saved, url, message: message + "!"},
        {...draft, url: guide}, {...draft, message: "a".repeat(241)},
        {...draft, message: "line\nbreak"}, {...draft, message: "<strong>"},
        {...draft, message: "visit example.org"},
        {...saved, message: "https://example.org"},
        {...saved, message: undefined}, {...saved, message: "   "},
      ]) {
        const invalid = fixture({saved: item});
        assert.equal((await invalid.run()).code, 400);
        assert.equal(invalid.calls.length + invalid.claims, 0);
      }
      const changed = fixture({change: {...saved, message: "Another message"}});
      assert.equal((await changed.run()).code, 409);
      assert.equal(changed.claims + changed.writes.length, 0);
    });

test("inconsistent catalogs never reach number lookup or create", async () => {
  const page = {pages: 1, total: 1, current_page: 1, count: 1,
    data: [{id: 42, name: "NEXT"}]};
  for (const catalog of [
    () => ({...page, count: undefined}), () => ({...page, total: undefined}),
    () => ({...page, total: 2}), () => ({...page, count: 2}),
    () => ({...page, limit: 0}),
    () => ({...page, data: [{id: -1, name: "NEXT"}]}),
    () => ({...page, data: [{id: 3, name: "BAD NAME"}]}),
    () => ({...page, data: [{id: 4, name: "NEXT", archived_at: "yesterday"}]}),
    (current) => ({...page, pages: 2, current_page: current, total: 2}),
    (current) => ({...page, pages: 2, current_page: current, total: 1 + current,
      data: [{id: current, name: "NEXT"}]}),
    (current) => ({...page, pages: 3 - current, current_page: current,
      total: 2, data: [{id: current, name: "NEXT"}]}),
  ]) {
    for (const body of [request, sermon]) {
      const f = fixture({catalog: (page) => Response.json(catalog(page))});
      assert.equal((await f.run(body)).code, 503);
      assert.ok(f.calls.every((c) => c.url.startsWith(api + "keywords?")));
      assert.equal(f.claims, 0);
    }
  }
});

function nativeReadback(item) {
  const step = item.workflow.steps[0];
  delete step.action.setting;
  item.autoresponse = {setting: null};
  item.opt_in.lists = [];
  step.should_pause = false;
  Object.assign(step.action, {
    send_only_first_use: null, send_only_multiple_use: null,
    send_only_new_subscriber: null, send_only_existing_subscriber: null,
  });
}

test("SERMON and saved replies verify unrestricted native workflow readback",
    async () => {
      for (const body of [sermon, request]) {
        const f = fixture({modify: nativeReadback});
        assert.equal((await f.run(body)).data.status, "verified");
        assert.equal(f.entry.status, "verified");
        assert.equal(f.writes.length, 1);
      }
    });

test("missing, restricted or contradictory readback requires manual review",
    async () => {
      for (const change of [
        (item, step) => delete step.should_pause,
        (item, step) => step.should_pause = true,
        (item, step) => step.conditions = [{type: "first_use"}],
        (item, step) => delete step.action.send_only_first_use,
        (item, step) => step.action.send_only_multiple_use = true,
        (item, step) => step.action.send_only_existing_subscriber = true,
        (item, step) => step.action.send_only_new_subscriber = true,
        (item) => delete item.opt_in.lists,
        (item) => item.opt_in.lists.push({id: 1}),
        (item, step) => {
          step.action.setting = "ALWAYS";
          item.autoresponse.setting = "ONCE";
        },
        (item, step) => {
          item.autoresponse.setting = "ALWAYS";
          step.action.send_only_first_use = true;
        },
      ]) {
        const f = fixture({modify: (item) => {
          nativeReadback(item);
          change(item, item.workflow.steps[0]);
        }});
        assert.equal((await f.run()).data.status, "verify-manually");
        assert.equal(f.entry.status, "review");
        assert.equal((await f.run()).code, 409);
        assert.equal(f.writes.length, 1);
      }
    });

test("recheck saved sermons before live SMS creation", async () => {
  const f = fixture({saved: {...saved, kind: "sermon", url: watchUrl(video)},
    uploads: async () => []});
  assert.equal((await f.run({...request, shortenLink: true})).code, 400);
  assert.equal(f.writes.length + f.claims, 0);
});

const shortened = {...request, shortenLink: true};
const shortUrl = "https://central.crosspointe.tv/k/GUIDE-2";

test("a confirmed short link pins the full form and preserves custom text",
    async () => {
      const url = "https://crosspointetv.churchcenter.com/people/forms/32" +
        "?campaign=" + "x".repeat(300) + "#signup";
      const form = {...saved, kind: "form", url};
      const options = {saved: form};
      const f = fixture(options);
      assert.equal((await f.run(shortened)).data.status, "verified");
      assert.equal(f.writes[0].autoresponse_body,
          saved.message + " " + shortUrl);
      options.saved = {...form, revision: 3, url: "https://crosspointe.tv/"};
      for (const method of ["GET", "HEAD"]) {
        const res = await f.visit(new URL(shortUrl).pathname, method);
        assert.equal(res.code, 302);
        assert.equal(res.Location, url);
        assert.equal(res["Referrer-Policy"], "no-referrer");
      }
      assert.equal((await f.visit("/k/GUIDE", "POST")).code, 405);
      assert.equal((await f.visit("/k/GUIDE/extra")).code, 404);
      const full = fixture({saved: form});
      const result = await full.run({...request, shortenLink: false});
      assert.equal(result.code, 400);
      assert.equal(full.writes.length, 0);
      const stale = fixture({saved: form});
      assert.equal((await stale.run()).code, 409);
      assert.equal(stale.calls.length, 0);
    });

test("shortening never masks a destination change or alters short URLs",
    async () => {
      const change = {...saved, url: "https://crosspointe.tv/another-long-url"};
      const f = fixture({change});
      assert.equal((await f.run(shortened)).code, 409);
      assert.equal(f.writes.length + f.claims, 0);
      for (const url of ["https://crosspointe.tv/", shortUrl + "MORE"]) {
        const full = fixture({saved: {...saved, url}});
        assert.equal((await full.run(shortened)).data.status, "verified");
        assert.equal(full.writes[0].autoresponse_body,
            saved.message + " " + url);
        assert.equal((await full.visit()).code, 404);
      }
    });

test("uncertain delivery keeps the redirect, without allowing unsafe targets",
    async () => {
      const f = fixture({post: () => new Response(null, {status: 500})});
      assert.equal((await f.run(shortened)).data.status, "verify-manually");
      assert.equal((await f.visit()).Location, guide);
      assert.equal((await f.run(shortened)).data.status, "verify-manually");
      assert.equal(f.writes.length, 1);
      for (const url of [shortUrl, "https://example.org/", "javascript:x",
        "https://crosspointe.tv/?access_token=example"]) {
        f.entry.shortDestinations[2] = url;
        assert.equal((await f.visit()).code, 404);
      }
    });

test("a deletion during upload verification prevents the SMS reservation",
    async () => {
      const options = {saved: {...saved, kind: "sermon", url: watchUrl(video)},
        uploads: async () => {
          options.saved = {deleted: true, revision: 3};
          return [video];
        }};
      const f = fixture(options);
      assert.equal((await f.run(shortened)).code, 409);
      assert.equal(f.writes.length + f.claims, 0);
    });
