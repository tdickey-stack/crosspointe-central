import test from "node:test";
import assert from "node:assert/strict";
import {createSocialOptIn, suppressEmail} from "./index.js";

const day = 86400000;
const start = 1800000000000;
const version = "next-v1";
const base = {action: "request", version, source: "NEXT"};
const email = {...base, sms: false, email: true, address: "Test@Example.org"};
const sms = {...base, sms: true, email: false, mobile: "(405) 555-0100"};
const both = {...sms, email: true, address: email.address};
const configured = {
  SOCIAL_OPTIN_EMAIL_ENABLED: "true",
  SOCIAL_OPTIN_SMS_ENABLED: "true",
  REPORTING_CLEARSTREAM_ACCOUNT_ID: "57",
  SOCIAL_OPTIN_SMS_LIST_ID: "81",
};
const pending = "centralSocialOptInPending";
const confirmed = "centralSocialEmailConsents";
const headers = {"content-type": "application/json; charset=utf-8",
  "origin": "https://central.crosspointe.tv"};

// Serialize commits and enforce Firestore's reads-before-writes rule.
function fixture(overrides = {}) {
  const docs = new Map();
  const mail = [];
  const calls = [];
  let at = start;
  let queue = Promise.resolve();
  const db = {
    collection: (name) => ({
      doc: (id) => name + "/" + id,
      where: (field, op, value) => ({name, field, op, value}),
    }),
    runTransaction(callback) {
      const transaction = queue.then(async () => {
        const writes = new Map();
        const result = await callback({
          async get(ref) {
            assert.equal(writes.size, 0);
            if (typeof ref === "object") {
              assert.equal(ref.op, "==");
              return {docs: [...docs].filter(([path, data]) =>
                path.startsWith(ref.name + "/") &&
                data[ref.field] === ref.value)
                  .map(([path, data]) => ({ref: path, data: () => data}))};
            }
            return {exists: docs.has(ref), data: () => docs.get(ref)};
          },
          create(ref, data) {
            assert.equal(docs.has(ref), false);
            writes.set(ref, data);
          },
          update(ref, data) {
            assert.ok(docs.has(ref));
            writes.set(ref, {...docs.get(ref), ...data});
          },
          set: (ref, data) => writes.set(ref, data),
        });
        writes.forEach((data, ref) => docs.set(ref, data));
        return result;
      });
      queue = transaction.catch(() => {});
      return transaction;
    },
  };
  const env = {...configured};
  const handler = createSocialOptIn({env, db, apiKey: () => "fixture-only",
    now: () => at, sendEmail: async (msg) => mail.push(msg),
    fetchImpl: async (url, options) => {
      calls.push({url, options});
      return {ok: true};
    }, ...overrides});
  const run = async (body, options) => {
    const res = {
      code: 200,
      set(key, value) {
        this[key] = value;
      },
      status(code) {
        this.code = code;
        return this;
      },
      json(payload) {
        this.payload = payload;
      },
    };
    await handler({body, method: body ? "POST" : "GET", headers,
      ip: "192.0.2.45", ...options}, res);
    assert.match(res["Cache-Control"], /no-store/);
    return {status: res.code, data: res.payload};
  };
  return {db, run, docs, calls, mail, env, advance: (ms) => at += ms,
    rows: (name) => [...docs].filter(([key]) => key.startsWith(name + "/"))
        .map(([, data]) => data),
    confirm: (index = 0) => ({action: "confirm", token:
      mail[index].text.match(/#confirm=([A-Za-z0-9_-]{43})\s/)[1]})};
}

test("both channels default off and require readiness", async () => {
  let reads = 0;
  const f = fixture({env: {}, apiKey: () => ++reads,
    emailReady: () => ++reads});
  assert.deepEqual(await f.run(), {status: 200,
    data: {sms: false, email: false, version}});
  assert.equal((await f.run(both)).status, 503);
  assert.equal(reads + f.docs.size + f.calls.length + f.mail.length, 0);
  const fail = () => {
    throw new Error("private config");
  };
  for (const overrides of [
    {apiKey: fail, emailReady: fail},
    {apiKey: () => "", sendEmail: null},
    {apiKey: () => "a\r\nb", emailReady: () => false},
    ...["", "0", "1,2", "-1", "1.2", "99007199254740991"].map((val) => ({
      env: {...configured, SOCIAL_OPTIN_SMS_LIST_ID: val,
        SOCIAL_OPTIN_EMAIL_ENABLED: "1"}})),
    {env: {...configured, REPORTING_CLEARSTREAM_ACCOUNT_ID: undefined,
      SOCIAL_OPTIN_EMAIL_ENABLED: "TRUE"}},
  ]) {
    assert.deepEqual((await fixture(overrides).run()).data,
        {sms: false, email: false, version});
  }
  assert.deepEqual((await fixture().run()).data,
      {sms: true, email: true, version});
});

test("rejects unsafe requests before persistence or either send", async () => {
  const f = fixture();
  for (const [options, expected] of [
    [{method: "PUT"}, 405], [{rawBody: Buffer.alloc(2049)}, 413],
    [{headers: {...headers, origin: "https://example.org"}}, 403],
    [{headers: {"content-type": "text/plain"}}, 415],
    [{headers: {}}, 415],
  ]) {
    assert.equal((await f.run(both, options)).status, expected);
  }
  for (const invalid of [
    {}, [], {action: "confirm", token: "abc"}, {...email, mobile: ""},
    {...sms, address: email.address}, {...sms, lists: [1]},
    {...email, email: "true"}, {...sms, sms: 1},
    {...base, sms: false, email: false}, {...both, action: "join"},
    {...both, version: "old"}, {...both, source: null},
    ...["next", "A B", "A", "N".repeat(25), ["NEXT"]]
        .map((source) => ({...both, source})),
    ...["123", "1+4055550100", "phone", "+012345678", null,
      "+141555501009", "1234567890\n", "+1234567891011121"]
        .map((mobile) => ({...both, mobile})),
    ...["test@", "a@b", "a..b@test.org", "c@-a.org", "A <a@test.org>",
      "a@b.org,c@d.org", "a@b.org\r\nBcc: test@c.org", ["a@b.org"], null]
        .map((address) => ({...both, address})),
  ]) {
    assert.equal((await f.run(invalid)).status, 400);
  }
  assert.equal(f.docs.size + f.calls.length + f.mail.length, 0);
});

test("SMS requests exactly one configured list without raw PII", async () => {
  const f = fixture();
  assert.deepEqual((await f.run({...sms, source: "JOIN_2"})).data,
      {sms: "requested", email: "skipped"});
  assert.equal(f.mail.length, 0);
  assert.equal(f.calls.length, 1);
  const [{url, options}] = f.calls;
  assert.equal(url, "https://api.getclearstream.com/v1/subscribers");
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers["X-Account-Id"], "57");
  assert.equal(options.headers["X-Api-Key"], "fixture-only");
  assert.deepEqual(JSON.parse(options.body), {
    mobile_number: "+14055550100", lists: [81], double_optin: true,
    override_optouts: false, overwrite_attributes: false,
  });
  assert.deepEqual(f.rows("centralSocialSmsRequests"), [{version,
    source: "JOIN_2", requestedAt: new Date(start), accountId: "57",
    listId: "81"}]);
  assert.doesNotMatch(JSON.stringify([...f.docs]),
      /4055550100|192\.0\.2\.45|fixture-only/);
  await f.run({...sms, mobile: "+442079460000"});
  assert.equal(JSON.parse(f.calls[1].options.body).mobile_number,
      "+442079460000");
});

test("email confirmation needs a valid POST and is idempotent", async () => {
  const f = fixture();
  assert.deepEqual((await f.run(email)).data,
      {sms: "skipped", email: "requested"});
  assert.equal(f.calls.length, 0);
  assert.equal(f.mail.length, 1);
  assert.equal(f.mail[0].to, "test@example.org");
  assert.ok(f.mail[0].text.includes(
      "https://central.crosspointe.tv/next-step#confirm="));
  const action = f.confirm();
  assert.ok(!JSON.stringify([...f.docs]).includes(action.token));
  assert.equal(f.rows(pending)[0].expiresAt.getTime(), start + day);
  assert.equal((await f.run({...action, address: "other@host.org"}))
      .status, 400);
  assert.equal((await f.run({...action, token: "x".repeat(43)})).status, 400);
  await f.run(action, {method: "GET"});
  f.env.SOCIAL_OPTIN_EMAIL_ENABLED = "false";
  assert.equal((await f.run(action)).status, 503);
  assert.deepEqual(f.rows(confirmed), []);
  f.env.SOCIAL_OPTIN_EMAIL_ENABLED = "true";
  f.advance(10000);
  assert.deepEqual(await f.run(action), {status: 200, data: {confirmed: true}});
  f.advance(5000);
  assert.deepEqual(await f.run(action), {status: 200, data: {confirmed: true}});
  assert.deepEqual(f.rows(confirmed), [{status: "confirmed", version,
    address: "test@example.org", source: "NEXT",
    requestedAt: new Date(start), confirmedAt: new Date(start + 10000)}]);
  assert.deepEqual(f.rows(pending), [{status: "confirmed", version,
    expiresAt: new Date(start + day)}]);
});

test("expired tokens fail even if database TTL cleanup lags", async () => {
  const f = fixture();
  await f.run(email);
  f.advance(day);
  assert.equal((await f.run(f.confirm())).status, 400);
  assert.deepEqual(f.rows(confirmed), []);
  await f.run(email);
  assert.equal(f.mail.length, 2);
  assert.notEqual(f.mail[0].text, f.mail[1].text);
});

test("never overwrite prior email consent or a suppression", async () => {
  for (const status of ["confirmed", "suppressed", "synced", "unsubscribed"]) {
    const f = fixture();
    const first = await f.run(email);
    const path = confirmed + "/" + f.rows(pending)[0].contact;
    f.docs.set(path, {status});
    assert.equal((await f.run(f.confirm())).status, 400);
    f.advance(day);
    assert.deepEqual(await f.run(email), first);
    assert.equal(f.mail.length, 1);
    assert.deepEqual(f.docs.get(path), {status});
  }
});

test("concurrent requests reserve normalized contacts once", async () => {
  const f = fixture();
  const results = await Promise.all([f.run(both), f.run({...both,
    mobile: "+14055550100", address: "test@example.org", source: "JOIN"},
  {ip: "203.0.113.10"})]);
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(results[0].data, {sms: "requested", email: "requested"});
  assert.equal(f.calls.length, 1);
  assert.equal(f.mail.length, 1);
  f.advance(day);
  await f.run(sms);
  assert.equal(f.calls.length, 2);
});

test("network limits cover equivalent IPs and spoofed forwarding", async () => {
  for (const [ip, related] of [["192.0.2.1", "::ffff:192.0.2.55"],
    ["2001:db8:0:1::1", "2001:db8:0:1:3:4:5:6"]]) {
    const f = fixture();
    for (let i = 0; i < 20; i++) {
      assert.equal((await f.run(email, {ip, headers: {...headers,
        "x-forwarded-for": "203.0." + i + ".1"}})).status, 200);
    }
    assert.equal((await f.run(sms, {ip: related})).status, 429);
    assert.equal(f.calls.length, 0);
    assert.equal((await f.run(email, {ip: "203.0.113.2"})).status, 200);
    f.advance(600000);
    assert.equal((await f.run(sms, {ip: related})).status, 200);
    assert.equal(f.calls.length, 1);
  }
});

test("ambiguous failures do not retry or leak messages", async () => {
  let attempts = 0;
  const fail = async () => {
    attempts++;
    throw new Error("private test@example.org");
  };
  const f = fixture({sendEmail: fail, fetchImpl: fail});
  assert.deepEqual((await f.run(both)).data,
      {sms: "unavailable", email: "unavailable"});
  assert.deepEqual((await f.run(both)).data,
      {sms: "unavailable", email: "unavailable"});
  assert.equal(attempts, 2);
  const down = fixture({db: {runTransaction: fail}});
  const res = await down.run(both);
  assert.equal(res.status, 503);
  assert.doesNotMatch(JSON.stringify(res), /private|example/);
  assert.equal(down.calls.length + down.mail.length, 0);
});

test("channels fail independently without disclosing opt-outs", async () => {
  for (const status of [400, 409, 422, 401, 429, 503]) {
    const f = fixture({fetchImpl: async () => ({ok: false, status})});
    assert.deepEqual((await f.run(both)).data, {email: "requested",
      sms: [400, 409, 422].includes(status) ? "requested" : "unavailable"});
    assert.equal(f.mail.length, 1);
  }
  const f = fixture({emailReady: () => false});
  assert.deepEqual((await f.run(both)).data,
      {sms: "requested", email: "unavailable"});
  assert.equal(f.mail.length + f.rows(pending).length, 0);
  assert.doesNotMatch(JSON.stringify([...f.docs]), /example\.org/);
});

const topic = "newsletter";
const newsletter = {...both, topic, version: "newsletter-v1",
  source: "UPDATES", sms: false};
const withSms = {...newsletter, sms: true};
const confirmNewsletter = (f, index) => ({...f.confirm(index), topic});

function newsletterFixture(overrides) {
  const f = fixture(overrides);
  f.env.SOCIAL_OPTIN_NEWSLETTER_ENABLED = "true";
  f.env.SOCIAL_OPTIN_NEWSLETTER_LIST_ID = "98765";
  return f;
}

test("newsletter gates are independent and list-specific", async () => {
  const query = {topic};
  const off = {email: false, sms: false, version: newsletter.version};
  assert.deepEqual((await fixture().run(null, {query})).data, off);
  const f = newsletterFixture();
  assert.deepEqual((await f.run(null, {query})).data,
      {...off, email: true, sms: true});
  assert.equal((await f.run(null, {query: {topic: "other"}})).status, 400);
  for (const change of [
    {SOCIAL_OPTIN_NEWSLETTER_LIST_ID: "81"},
    {SOCIAL_OPTIN_NEWSLETTER_LIST_ID: undefined},
    {SOCIAL_OPTIN_NEWSLETTER_LIST_ID: "81,98765"},
    {SOCIAL_OPTIN_SMS_LIST_ID: ""},
    {SOCIAL_OPTIN_NEWSLETTER_ENABLED: "1"},
    {SOCIAL_OPTIN_EMAIL_ENABLED: "false"},
    {REPORTING_CLEARSTREAM_ACCOUNT_ID: ""},
  ]) {
    const disabled = newsletterFixture();
    Object.assign(disabled.env, change);
    assert.deepEqual((await disabled.run(null, {query})).data, off);
    assert.equal((await disabled.run(newsletter)).status, 503);
    assert.equal(disabled.docs.size, 0);
  }
  f.env.SOCIAL_OPTIN_SMS_ENABLED = "false";
  assert.deepEqual((await f.run(null, {query})).data, {...off, email: true});
  assert.equal((await f.run(withSms)).status, 503);
  assert.equal(f.docs.size, 0);
});

test("newsletter requires both contacts and explicit choices", async () => {
  const f = newsletterFixture();
  for (const change of [
    {email: false}, {sms: "false"}, {sms: undefined}, {version},
    {address: ""}, {mobile: null}, {mobile: "123"}, {source: "lower"},
    {topic: "NEXT"}, {topic: undefined}, {listId: 98765}, {action: "join"},
  ]) {
    assert.equal((await f.run({...newsletter, ...change})).status, 400);
  }
  assert.equal(f.calls.length + f.mail.length + f.docs.size, 0);
});

test("newsletter email alone is confirmed for manual review only", async () => {
  const f = newsletterFixture({apiKey: () => ""});
  const result = await f.run(newsletter);
  assert.deepEqual(result.data, {email: "requested", sms: "skipped"});
  assert.equal(f.calls.length + f.rows(confirmed).length, 0);
  assert.equal(f.mail.length, 1);
  assert.ok(f.mail[0].text.includes("/next-step?topic=newsletter#confirm="));
  assert.match(f.mail[0].text, /did not request text/);
  assert.deepEqual((await f.run(confirmNewsletter(f))).data,
      {confirmed: true, sms: "skipped"});
  assert.deepEqual(f.rows(confirmed), [{topic, address: "test@example.org",
    mobile: "+14055550100", source: "UPDATES", status: "confirmed",
    requestedAt: new Date(start), confirmedAt: new Date(start),
    version: newsletter.version, listId: "98765", accountId: "57",
    smsConsent: false, smsStatus: "skipped"}]);
  assert.equal(f.calls.length, 0);
  assert.doesNotMatch(JSON.stringify(f.rows(pending)), /example|4055550100/);
});

test("NEXT and newsletter link tokens may never cross topics", async () => {
  const f = newsletterFixture();
  await f.run(email);
  await f.run({...withSms, source: "NEXT"});
  await f.run({...withSms, source: "OTHER"});
  assert.equal(f.mail.length, 2);
  assert.equal((await f.run(confirmNewsletter(f))).status, 400);
  assert.equal((await f.run(f.confirm(1))).status, 400);
  assert.equal((await f.run({...confirmNewsletter(f, 1), sms: true}))
      .status, 400);
  assert.equal(f.calls.length + f.rows(confirmed).length, 0);
  assert.deepEqual((await f.run(f.confirm())).data, {confirmed: true});
  assert.equal(f.calls.length, 0);
  f.advance(day);
  assert.equal((await f.run(confirmNewsletter(f, 1))).status, 400);
  assert.equal(f.calls.length, 0);
});

test("only verified newsletter and SMS consent trigger one POST", async () => {
  const f = newsletterFixture();
  assert.deepEqual((await f.run(withSms)).data,
      {email: "requested", sms: "requested"});
  assert.equal(f.calls.length + f.rows(confirmed).length, 0);
  const action = confirmNewsletter(f);
  await Promise.all([f.run(action), f.run(action), f.run(action)]);
  assert.deepEqual((await f.run(action)).data,
      {confirmed: true, sms: "requested"});
  assert.equal(f.calls.length, 1);
  const [{url, options}] = f.calls;
  assert.equal(url, "https://api.getclearstream.com/v1/subscribers");
  assert.equal(options.headers["X-Account-Id"], "57");
  assert.equal(options.method, "POST");
  assert.deepEqual(JSON.parse(options.body), {mobile_number: "+14055550100",
    lists: [98765], email: "test@example.org", double_optin: true,
    override_optouts: false, overwrite_attributes: false});
  const [row] = f.rows(confirmed);
  assert.equal(row.smsStatus, "requested");
  assert.equal(row.smsConsent, true);
  await f.run({...withSms, address: "second@example.org"});
  await f.run(confirmNewsletter(f, 1));
  assert.equal(f.calls.length, 1);
  assert.equal(f.rows(confirmed)[1].smsStatus, "throttled");
});

test("newsletter rechecks the approved account, list and flags", async () => {
  const f = newsletterFixture();
  await f.run(withSms);
  const action = confirmNewsletter(f);
  for (const change of [
    {REPORTING_CLEARSTREAM_ACCOUNT_ID: "100"},
    {SOCIAL_OPTIN_NEWSLETTER_LIST_ID: "202"},
    {SOCIAL_OPTIN_NEWSLETTER_ENABLED: "false"},
  ]) {
    const original = {...f.env};
    Object.assign(f.env, change);
    assert.equal((await f.run(action)).status, 503);
    Object.assign(f.env, original);
  }
  assert.equal(f.calls.length + f.rows(confirmed).length, 0);
  f.env.SOCIAL_OPTIN_SMS_ENABLED = "false";
  assert.deepEqual((await f.run(action)).data,
      {confirmed: true, sms: "unavailable"});
  f.env.SOCIAL_OPTIN_SMS_ENABLED = "true";
  await f.run(action);
  assert.equal(f.calls.length, 0);
  assert.equal(f.rows(confirmed)[0].smsStatus, "unavailable");
});

test("newsletter provider failures are recorded without retries", async () => {
  for (const [status, expected] of [[0, "unknown"], [429, "unavailable"],
    [503, "unknown"], [422, "rejected"]]) {
    let attempts = 0;
    const f = newsletterFixture({fetchImpl: async () => {
      attempts++;
      if (!status) throw new Error("private test@example.org");
      return {ok: false, status};
    }});
    await f.run(withSms);
    const response = await f.run(confirmNewsletter(f));
    assert.deepEqual(response.data, {confirmed: true,
      sms: status === 422 ? "requested" : "unavailable"});
    assert.deepEqual(await f.run(confirmNewsletter(f)), response);
    assert.equal(attempts, 1);
    assert.equal(f.rows(confirmed)[0].smsStatus, expected);
  }
});

test("suppression removes pending PII only for that topic", async () => {
  const f = newsletterFixture();
  const address = email.address;
  assert.equal(await suppressEmail(f.db, address, "bad"), false);
  assert.equal(await suppressEmail(f.db, "bad", topic), false);
  assert.equal(f.docs.size, 0);
  await f.run(withSms);
  assert.equal(await suppressEmail(f.db, address, topic), true);
  const marker = f.rows(confirmed)[0];
  assert.equal(marker.status, "suppressed");
  assert.equal(await suppressEmail(f.db, "TEST@EXAMPLE.ORG", topic), true);
  assert.deepEqual(f.rows(confirmed)[0], marker);
  assert.equal((await f.run(confirmNewsletter(f))).status, 400);
  assert.doesNotMatch(JSON.stringify([...f.docs]), /example\.org|4055550100/);
  f.advance(day);
  await f.run(withSms);
  assert.equal(f.mail.length, 1);
  assert.equal(f.calls.length, 0);
  await f.run(email);
  assert.equal(f.mail.length, 2);
  assert.equal((await f.run(f.confirm(1))).status, 200);
  assert.equal(await suppressEmail(f.db, address, "next"), true);
  assert.doesNotMatch(JSON.stringify([...f.docs]), /example\.org/);
  assert.equal(f.rows(confirmed).length, 2);
});

test("late provider completion never resurrects a suppression", async () => {
  const f = newsletterFixture({fetchImpl: async () => {
    await suppressEmail(f.db, email.address, topic);
    return {ok: true};
  }});
  await f.run(withSms);
  await f.run(confirmNewsletter(f));
  assert.equal(f.rows(confirmed)[0].status, "suppressed");
  assert.doesNotMatch(JSON.stringify([...f.docs]), /example\.org|4055550100/);
});

test("shared network request cap leaves confirmation capacity", async () => {
  const f = newsletterFixture();
  for (let i = 0; i < 20; i++) await f.run(newsletter);
  assert.equal((await f.run(newsletter)).status, 429);
  assert.equal((await f.run(confirmNewsletter(f))).status, 200);
  for (let i = 0; i < 19; i++) await f.run(confirmNewsletter(f));
  assert.equal((await f.run(confirmNewsletter(f))).status, 429);
});

test("a later submission cannot add SMS to an existing link", async () => {
  const f = newsletterFixture();
  await f.run(newsletter);
  await f.run({...withSms, mobile: "+14055550111"});
  assert.equal(f.mail.length, 1);
  assert.deepEqual((await f.run(confirmNewsletter(f))).data,
      {confirmed: true, sms: "skipped"});
  assert.equal(f.calls.length, 0);
  assert.equal(f.rows(confirmed)[0].mobile, "+14055550100");
});

test("stale disclosures invalidate a pending newsletter link", async () => {
  const f = newsletterFixture();
  await f.run(withSms);
  f.rows(pending)[0].version = "newsletter-v0";
  assert.equal((await f.run(confirmNewsletter(f))).status, 400);
  assert.equal(f.rows(confirmed).length + f.calls.length, 0);
});

test("a repeat signup cannot change a confirmed mobile or opt in to SMS",
    async () => {
      const f = newsletterFixture();
      await f.run(newsletter);
      await f.run(confirmNewsletter(f));
      const prior = structuredClone(f.rows(confirmed));
      const result = await f.run({...withSms, mobile: "4055550101"});
      assert.deepEqual(result.data, {email: "requested", sms: "requested"});
      assert.deepEqual(f.rows(confirmed), prior);
      assert.equal(f.mail.length, 1);
      assert.equal(f.calls.length, 0);
    });
