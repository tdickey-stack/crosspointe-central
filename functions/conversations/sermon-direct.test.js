import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {directCandidates} from "./sermon-direct.js";
import {accounts, eligibleForReply, sendPrivateReply} from "./sermon-reply.js";
import {guideUrl} from "./social-button.js";

const now = 1800000000000;
const live = {
  SOCIAL_SERMON_DMS: "true",
  SERMON_REPLY_MODE: "live",
  SERMON_REPLY_FROM: new Date(now - 3600000).toISOString(),
};
const pilot = {...live, SERMON_REPLY_MODE: "test",
  SERMON_TEST_FACEBOOK_AUTHOR_ID: "9001",
  SERMON_TEST_INSTAGRAM_AUTHOR_ID: "9002"};
const sermonUrl = "https://www.youtube.com/watch?v=abc123_-XYZ";

function event(platform, fields = {}, message = {}) {
  const id = accounts[platform];
  const fb = platform === "facebook";
  const item = {
    sender: {id: fb ? "9001" : "9002"}, recipient: {id},
    timestamp: now - 1000, message: {mid: "mid.$Ab:12=", text: " seRMon\n",
      ...message}, ...fields,
  };
  return {object: fb ? "page" : "instagram",
    entry: [{id, time: now, messaging: [item]}]};
}

const fb = event("facebook");
const ig = event("instagram");

test("custom DMs use their own switch and require plain exact words", () => {
  const env = {...live, SOCIAL_SERMON_DMS: "false",
    SOCIAL_KEYWORD_REPLIES: "true"};
  const dm = (extra) => event("instagram", {}, {text: " pRaY_2\n", ...extra});
  const matches = directCandidates([fb, dm()], env, now);
  assert.equal(matches.length, 1);
  const [match] = matches;
  assert.equal(match.keyword, "PRAY_2");
  assert.equal(match.authorId, "9002");
  for (const bad of [{text: "PRAY 2"}, {text: "PRAY_2!"}, {text: "ſave"},
    {text: "A".repeat(25)}, {text: "_PRAY"}, {text: "1pray"},
    {is_echo: true}, {is_deleted: true}, {quick_reply: {}},
    {reply_to: {mid: "other"}}, {attachments: [{}]}]) {
    assert.deepEqual(directCandidates(dm(bad), env, now), []);
  }
  const conflict = dm({text: "GUIDE"});
  assert.deepEqual(directCandidates([dm(), conflict, dm()], env, now), []);
  assert.deepEqual(directCandidates(dm(), live, now), []);
  const workflow = {active: true, keyword: "PRAY_2", channels: ["instagram"],
    kind: "message", message: "Prayer team", since: now - 1000};
  const resolved = {...match, workflow};
  assert.ok(!eligibleForReply(match, env, now));
  assert.ok(eligibleForReply(resolved, env, now));
  assert.ok(!eligibleForReply(resolved, live, now));
  assert.ok(!eligibleForReply({...resolved, sermonUrl}, env, now));
  for (const settings of [{active: false}, {since: now}, {since: undefined},
    {keyword: "OTHER"}, {channels: ["facebook"]}, {kind: "newsletter"},
    {kind: "workflow"}]) {
    const changed = {...match, workflow: {...workflow, ...settings}};
    assert.ok(!eligibleForReply(changed, env, now));
  }
});

test("deduplicates across batches by platform, account and message", () => {
  const batch = structuredClone(fb);
  batch.entry[0].messaging.push(null, ...fb.entry[0].messaging);
  batch.entry.unshift(null);
  const result = directCandidates([batch, ig, fb], live, now);
  assert.equal(result.length, 2);
  const [first, second] = result;
  assert.notEqual(first.key, second.key);
  for (const [match, platform, authorId] of [
    [first, "facebook", "9001"], [second, "instagram", "9002"],
  ]) {
    assert.match(match.key, /^[a-f0-9]{64}$/);
    assert.deepEqual(match, {key: match.key, platform, authorId, direct: true,
      keyword: "SERMON", createdTime: now - 1000});
  }
  const another = event("instagram", {}, {mid: "123"});
  const comment = createHash("sha256")
      .update(JSON.stringify(["instagram", accounts.instagram, "123"]))
      .digest("hex");
  const results = directCandidates([ig, another], live, now);
  assert.equal(results.length, 2);
  assert.notEqual(results[1].key, comment);
  const conflict = event("instagram", {sender: {id: "456"}});
  assert.deepEqual(directCandidates([ig, conflict, ig], live, now), []);
});

test("accepts only plain keyword requests to the intended account", () => {
  for (const platform of Object.keys(accounts)) {
    const {object, entry} = event(platform);
    for (const bad of [null, {}, {object, entry: {}}, {object: "other", entry},
      {object, entry: [{...entry[0], id: "wrong"}]},
      {object, entry: [{id: entry[0].id, standby: entry[0].messaging}]}]) {
      assert.deepEqual(directCandidates(bad, live, now), []);
    }
    for (const fields of [{recipient: {id: "1"}}, {recipient: null},
      {sender: null}, {message: null, postback: {title: "SERMON"}},
      ...[undefined, 7, "", "0", "1x", accounts.facebook, accounts.instagram]
          .map((id) => ({sender: {id}}))]) {
      const request = event(platform, fields);
      assert.deepEqual(directCandidates(request, live, now), []);
    }
    for (const message of [{is_echo: true}, {is_deleted: true},
      {is_unsupported: true}, {quick_reply: {}}, {attachments: [{}]},
      {reply_to: {story: {}}}, {referral: {}}, {mid: null}, {mid: 55},
      {mid: " "}, {text: null}, {text: "ſermon"}, {text: "SERMON notes"},
      {text: "SERMON!"}, {text: "OTHER"}]) {
      const request = event(platform, {}, message);
      assert.deepEqual(directCandidates(request, live, now), []);
    }
  }
});

test("requires opt-in, fresh message time and matching active tester", () => {
  assert.equal(directCandidates([fb, ig], pilot, now).length, 2);
  for (const settings of [{SOCIAL_SERMON_DMS: undefined},
    {SOCIAL_SERMON_DMS: true}, {SERMON_REPLY_MODE: "off"},
    {SERMON_REPLY_FROM: "invalid"},
    {SERMON_REPLY_FROM: new Date(now).toISOString()},
    {SERMON_REPLY_FROM: new Date(now - 86400000).toISOString()},
    {SERMON_TEST_FACEBOOK_AUTHOR_ID: "9002",
      SERMON_TEST_INSTAGRAM_AUTHOR_ID: "9001"}]) {
    assert.deepEqual(directCandidates([fb, ig], {...pilot, ...settings}, now),
        []);
  }
  for (const platform of Object.keys(accounts)) {
    for (const timestamp of [undefined, now + 60001, now - 900001,
      String(now), [now], now / 1000]) {
      const request = event(platform, {timestamp});
      assert.deepEqual(directCandidates(request, live, now), []);
    }
  }
});

test("both scoped recipients use the linked Page without comment lookups",
    async () => {
      const calls = [];
      const context = {env: live, now: () => now, deadline: now + 10000,
        fetchImpl: async (url, init) => {
          calls.push({url, init});
          return Response.json({message_id: "sent"});
        }};
      for (const match of directCandidates([fb, ig], live, now)) {
        const result = await sendPrivateReply({...match, sermonUrl}, "token",
            context);
        assert.deepEqual(result, {status: "accepted"});
      }
      assert.equal(calls.length, 2);
      for (const [i, {url, init}] of calls.entries()) {
        assert.equal(url, "https://graph.facebook.com/v27.0/62276858269/messages");
        assert.equal(init.method, "POST");
        assert.equal(init.headers.Authorization, "Bearer token");
        const body = JSON.parse(init.body);
        assert.deepEqual(body.recipient, {id: i === 0 ? "9001" : "9002"});
        assert.equal(body.messaging_type, i === 0 ? "RESPONSE" : undefined);
        const text = "Here’s the full sermon you requested from " +
          "CrossPointe Church:";
        assert.deepEqual(body.message, i === 0 ? {
          attachment: {type: "template", payload: {
            template_type: "button", text, buttons: [
              {type: "web_url", title: "Watch sermon", url: sermonUrl},
            ],
          }},
        } : {text: text + "\n" + sermonUrl});
      }
    });

test("GUIDE keeps its tracked URL and label, plain replies stay text only",
    async () => {
      const env = {...live, SOCIAL_KEYWORD_REPLIES: "true"};
      const channels = ["facebook", "instagram"];
      const link = "https://central.crosspointe.tv/k/" + "a".repeat(24) +
        "/" + "b".repeat(24);
      const text = "Enjoy your booklet!";
      const sent = [];
      const context = {env, now: () => now, deadline: now + 10000,
        fetchImpl: async (_, init) => {
          sent.push(JSON.parse(init.body).message);
          return Response.json({message_id: "ok"});
        }};
      for (const platform of channels) {
        for (const keyword of ["GUIDE", "HELLO"]) {
          const [match] = directCandidates(event(platform, {}, {text: keyword}),
              env, now);
          const guide = keyword === "GUIDE";
          const workflow = {active: true, keyword, channels, since: now - 2000,
            kind: guide ? "link" : "message", url: guide ? guideUrl : "",
            message: guide ? text : "Welcome!"};
          await sendPrivateReply({...match, workflow}, "token",
              {...context, link: guide ? link : undefined});
        }
      }
      assert.deepEqual(sent, [
        {attachment: {type: "template", payload: {
          template_type: "button", text,
          buttons: [{type: "web_url", title: "Open booklet", url: link}],
        }}},
        {text: "Welcome!"}, {text: text + "\n" + link}, {text: "Welcome!"},
      ]);
    });

test("rechecks eligibility, destination and shared test budget before sending",
    async () => {
      const [match] = directCandidates(ig, pilot, now);
      for (const fields of [{keyword: "OTHER"}, {commentId: "123"},
        {mediaId: "123"}, {workflow: {since: 0}}, {direct: false}]) {
        assert.ok(!eligibleForReply({...match, ...fields}, pilot, now));
      }
      const claims = [];
      const context = {env: pilot, now: () => now, deadline: now + 10000,
        claimTest: async (platform) => {
          claims.push(platform);
          return false;
        }};
      const send = (url, overrides = {}) => sendPrivateReply(
          {...match, sermonUrl: url}, "token", {...context, ...overrides});
      assert.equal((await send()).status, "unconfigured");
      assert.equal((await send(sermonUrl + "&x")).status, "unconfigured");
      const disabled = {...pilot, SOCIAL_SERMON_DMS: "false"};
      assert.equal((await send(sermonUrl, {env: disabled})).status, "expired");
      assert.equal((await send(sermonUrl)).status, "test_used");
      assert.deepEqual(claims, ["instagram"]);
      let clock = now;
      const delayed = await send(sermonUrl, {claimTest: async () => {
        clock += 10000;
        return true;
      }, now: () => clock});
      assert.equal(delayed.status, "expired");
    });
