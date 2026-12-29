/* eslint-disable max-len */
import assert from "node:assert/strict";
import test from "node:test";
import {createTikTokConnection, tikTokSettings} from "./tiktok-connection.js";
import {createReportingStore} from "./store.js";
import {syncCreativeReporting} from "./creative-sync.js";
import {deriveCreativeObservations} from "./creative-model.js";
import {MemoryReportingFirestore as memory} from "./testing/memory-firestore.js";

const actor = {uid: "test-admin"};
const callback = "https://central.crosspointe.tv/scoreboard/tiktok/";
const authorizationUrl = "https://www.tiktok.com/v2/auth/authorize/?" +
  new URLSearchParams({client_key: "sample", scope: "user.insights",
    response_type: "code", redirect_uri: callback});
const settings = {clientId: "123", clientSecret: "fake-private-key",
  grantKey: Buffer.alloc(32, 5).toString("base64"), authorizationUrl};
const accountId = "approved_open-id";
const secretDoc = "centralReportingIntegrations/tiktok";
const now = new Date("2026-12-07T14:15:00Z");
const response = {open_id: accountId, scope: "user.info.basic,user.insights",
  token_type: "Bearer", expires_in: 86400, refresh_token_expires_in: 31536000,
  access_token: "private-token", refresh_token: "private-refresh"};
const month = "2026-11-30";
const fields = "views,likes,comments,shares,new,net";
const daily = Array.from({length: 30}, (_, i) => ({
  date: "2026-11-" + String(i + 1).padStart(2, "0"),
  video_views: 100, likes: 6, comments: 2, shares: 0,
  daily_new_followers: 2, daily_total_followers: -1,
}));

function fixture({app = settings, tokens = response, failRevoke = false,
  renew, metrics = "", time = Date.now()} = {}) {
  const firestore = memory();
  const store = createReportingStore(firestore, () => "2026-12-07");
  const env = {REPORTING_TIKTOK_ADMIN_UID: actor.uid,
    REPORTING_TIKTOK_ACCOUNT_ID: accountId, REPORTING_TIKTOK_METRICS: metrics};
  const calls = [];
  const readSecret = async (name) => {
    assert.equal(name, "REPORTING_TIKTOK_APP");
    return JSON.stringify(app);
  };
  const fetchImpl = async (url, options) => {
    const {pathname, origin} = new URL(url);
    assert.equal(origin, "https://business-api.tiktok.com");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    const data = JSON.parse(options.body);
    calls.push({path: pathname, data});
    assert.equal(data.client_id, app.clientId);
    assert.equal(data.client_secret, app.clientSecret);
    assert.equal(options.method, "POST");
    assert.equal(options.headers["Content-Type"], "application/json");
    if (pathname.endsWith("/refresh_token/")) return renew(data);
    if (pathname.endsWith("/revoke/")) {
      return Response.json({code: failRevoke ? 42 : 0});
    }
    assert.equal(pathname, "/open_api/v1.3/tt_user/oauth2/token/");
    assert.equal(data.auth_code, "test-code");
    assert.equal(data.grant_type, "authorization_code");
    assert.equal(data.redirect_uri, callback);
    return Response.json({code: 0, data: tokens});
  };
  const {admin, withGrant} = createTikTokConnection({firestore, env,
    readSecret, fetchImpl, clock: () => time});
  const action = (operation, body = {}) => admin(actor, {operation, ...body});
  const finish = (state) => action("finish", {state, code: "test-code"});
  const connect = async () => finish((await action("start")).state);
  const sync = (fetch, extra = {}) => syncCreativeReporting({now,
    firestore, store, env, readSecret, fetchImpl: fetch, ...extra});
  const read = (key) => firestore.records.get(
      "centralReportingObservations/creative-tiktok-" + key + "_" + month);
  return {env, firestore, store, read, sync, calls, action, finish, connect,
    withGrant, advance(ms) {
      time += ms;
    }};
}

test("OAuth binds a one-time state and encrypts the grant before returning status", async () => {
  const f = fixture();
  const {url, state} = await f.action("start");
  assert.match(state, /^[\w-]{43}$/);
  assert.equal(new URL(url).searchParams.get("state"), state);
  assert.equal(new URL(url).searchParams.get("disable_auto_auth"), "1");
  assert.ok(!JSON.stringify(f.firestore.records.get(secretDoc)).includes(state));
  await assert.rejects(f.finish("wrong"), /did not match/);
  assert.equal(f.calls.length, 0);
  const result = await f.finish(state);
  assert.equal(result.mode, "check");
  assert.equal(result.accountId, accountId);
  assert.deepEqual(await f.action("status"), result);
  assert.doesNotMatch(JSON.stringify([result, url, [...f.firestore.records]]),
      /private-token|private-refresh|fake-private-key|test-code/);
  await assert.rejects(f.finish(state), /Disconnect/);
  await assert.rejects(f.action("start"), /Disconnect/);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(await f.action("disconnect"), {connected: false, mode: "off"});
  assert.equal(f.calls[1].data.access_token, "private-token");
  assert.equal(await f.withGrant(assert.fail), null);
  await assert.rejects(f.finish(state), /did not match/);
  const later = await f.action("start");
  f.advance(600001);
  await assert.rejects(f.finish(later.state), /did not match/);
});

test("rejects unsafe authorization URLs and revoked or mismatched identity", async () => {
  for (const value of [authorizationUrl.replace("www.", "fake."),
    authorizationUrl + "&scope=user.insights",
    authorizationUrl.replace("user.insights", "user.insights,video.publish"),
    authorizationUrl.replace("central.crosspointe", "external.example"),
    authorizationUrl + "&client_secret=hidden", authorizationUrl + "#other"]) {
    const f = fixture({app: {...settings, authorizationUrl: value}});
    await assert.rejects(f.action("start"), /authorization URL/);
    assert.equal(f.calls.length, 0);
  }
  for (const override of [{open_id: "wrong"}, {scope: "user.insights,video.publish"},
    {expires_in: 0}, {scope: "user.info.basic"}, {refresh_token: null}]) {
    const f = fixture({tokens: {...response, ...override}});
    await assert.rejects(f.connect(), /read-only/);
    assert.equal(f.calls[1].path, "/open_api/v1.3/tt_user/oauth2/revoke/");
    assert.equal((await f.action("status")).connected, false);
  }
  const f = fixture({failRevoke: true});
  await f.connect();
  assert.equal((await f.action("disconnect")).revokeFailed, true);
  assert.equal(await f.withGrant(assert.fail), null);
});

test("rotated grants persist before reading, honor original expiry and serialize requests", async () => {
  let generation = 0;
  const f = fixture({time: now.getTime(), renew: (body) => {
    assert.equal(body.grant_type, "refresh_token");
    assert.equal(body.refresh_token, generation ? "new-refresh-1" : response.refresh_token);
    generation++;
    return Response.json({code: 0, data: {...response,
      access_token: "new-token-" + generation, refresh_token: "new-refresh-" + generation}});
  }});
  const first = await f.connect();
  await f.withGrant(async (value) => {
    assert.equal(value, response.access_token);
    await assert.rejects(f.withGrant(assert.fail), /busy/);
    await assert.rejects(f.action("disconnect"), /busy/);
  });
  f.advance(86400000);
  await assert.rejects(f.withGrant(() => {
    throw Error("metrics failed");
  }), /metrics failed/);
  await f.withGrant((token) => assert.equal(token, "new-token-1"));
  f.advance(86400000);
  await f.withGrant((token) => assert.equal(token, "new-token-2"));
  assert.equal(generation, 2);
  assert.equal((await f.action("status")).expiresAt, first.expiresAt);
  f.advance(365 * 86400000);
  await assert.rejects(f.withGrant(assert.fail), /expired/);
  assert.equal(generation, 2);
});

test("lost refresh responses do not replay a potentially invalid token", async () => {
  const f = fixture({metrics: "views", renew() {
    throw Error("sensitive");
  }});
  await f.connect();
  f.advance(86400000);
  await assert.rejects(f.withGrant(assert.fail), /authorization failed/);
  await assert.rejects(f.withGrant(assert.fail), /Reconnect/);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(await f.action("status"), {connected: false, mode: "off", revokeFailed: true});
});

test("only approved TikTok fields replace the tracker, preserving staff edits and deriving engagement", async () => {
  const f = fixture({metrics: "views,comments,shares,new,net"});
  await f.connect();
  const key = (id) => "creative-tiktok-" + id;
  await f.store.saveCreativeSnapshot("sheet", "tracker", {date: month,
    values: {[key("views")]: 50, [key("likes")]: 90, [key("comments")]: 28}});
  await f.store.save([{metricId: key("comments"), date: month, value: 30,
    source: "staff", expectedRevision: 1}], {uid: "editor"}, async () => ({edit: true}));
  const fetch = (url, options) => {
    assert.equal(url.searchParams.get("business_id"), accountId);
    assert.equal(options.headers["Access-Token"], response.access_token);
    return Response.json({code: 0, data: {metrics: daily}});
  };
  const result = await f.sync(fetch);
  assert.equal(result.tiktok.status, "synced");
  assert.equal(f.read("views").value, 3000);
  assert.equal(f.read("views").source, "TikTok Accounts Insights");
  assert.equal(f.read("likes").source, "Communications KPI Tracker");
  assert.equal(f.read("comments").value, 30);
  assert.equal(f.read("net").value, -30);
  assert.equal(f.read("new").value, 60);
  assert.equal(f.read("shares").value, 0);
  assert.equal(deriveCreativeObservations(fields.split(",").map(f.read))[0].value, 4);
  assert.deepEqual((await f.sync(fetch)).tiktok.observations, {skipped: 4, preserved: 1});
  await assert.rejects(f.store.saveCreativeSnapshot("tiktok", accountId, {date: month,
    values: {"creative-fb-views": 23}}), /editable measure/);
  await f.action("disconnect");
  assert.equal((await f.sync(assert.fail)).tiktok.status, "disconnected");
});

test("denied follower-only imports fail safely, while activity can still sync", async () => {
  const f = fixture({metrics: "new"});
  await f.connect();
  const fetch = (url) => url.searchParams.get("fields").includes("daily_new_followers") ?
    Response.json({code: 40001, message: "sensitive"}) :
    Response.json({code: 0, data: {metrics: daily}});
  await assert.rejects(f.sync(fetch), /failed for tiktok\./);
  assert.equal(f.read("new"), undefined);
  f.env.REPORTING_TIKTOK_METRICS = fields;
  const {tiktok} = await f.sync(fetch);
  assert.equal(tiktok.status, "partial");
  assert.equal(f.read("likes").value, 180);
  assert.deepEqual(tiktok.failedMetrics, ["creative-tiktok-new", "creative-tiktok-net"]);
  for (const bad of ["views,likes,likes", "views,net,other", "likes,"]) {
    assert.throws(() => tikTokSettings({...f.env, REPORTING_TIKTOK_METRICS: bad}));
  }
});

test("no TikTok reads before pinning, and changing the account blocks imports but permits disconnect", async () => {
  const f = fixture();
  delete f.env.REPORTING_TIKTOK_ACCOUNT_ID;
  assert.equal((await f.connect()).mode, "off");
  assert.deepEqual(await f.sync(assert.fail), {});
  f.env.REPORTING_TIKTOK_ACCOUNT_ID = "another";
  await assert.rejects(f.sync(assert.fail), /failed for tiktok/);
  delete f.env.REPORTING_TIKTOK_ACCOUNT_ID;
  f.env.REPORTING_TIKTOK_METRICS = "views";
  assert.equal((await f.action("status")).mode, "off");
  assert.equal((await f.action("disconnect")).connected, false);
  assert.equal(f.calls.at(-1).data.access_token, response.access_token);
});

test("check mode compares the current tracker and verification leaves all Scoreboard values alone", async () => {
  const f = fixture();
  await f.connect();
  const headings = [
    "Month", "Website users", "Web sessions", "Central users", "Delivered ƒ",
    "Unique opens ƒ", "Open rate ƒ", "SMS opt-ins", "Keyword uses", "Top keywords by uses",
    "FB follows", "FB interactions", "FB views", "FB engagement ƒ", "IG follows",
    "IG interactions", "IG views", "IG engagement ƒ", "YT views", "YT likes",
    "YT shares", "YT comments", "YT interactions ƒ", "YT engagement ƒ", "YT gained",
    "YT lost", "YT net", "Website views", "Central views", "TikTok views", "TikTok likes",
    "TikTok comments", "TikTok shares", "TikTok engagement ƒ", "TikTok new followers",
    "TikTok net followers",
  ];
  const row = Array(36).fill("");
  Object.assign(row, {0: "2026-11-01", 29: 900, 30: 180, 31: 60, 32: 0, 34: 60, 35: -30});
  const fetch = async (url) => {
    const host = new URL(url).hostname;
    if (host === "sheets.googleapis.com") {
      return Response.json({range: "'Monthly history'!A4:AJ500",
        majorDimension: "ROWS", values: [headings, row]});
    }
    if (host === "analyticsdata.googleapis.com") return new Response("", {status: 403});
    assert.equal(host, "business-api.tiktok.com");
    return Response.json({code: 0, data: {metrics: daily}});
  };
  const options = {getToken: () => async () => "test"};
  f.env.REPORTING_CREATIVE_SHEET_ID = "test-sheet";
  const {tiktok} = await f.sync(fetch, options);
  assert.equal(tiktok.mode, "check");
  assert.equal(tiktok.status, "needs review");
  assert.deepEqual(tiktok.comparison[0], {metric: "creative-tiktok-views",
    tracker: 900, tiktok: 3000, status: "different"});
  assert.equal(f.read("views").value, 900);
  assert.equal(f.read("net").source, "Communications KPI Tracker");
  row[29] = 3000;
  Object.assign(f.env, {REPORTING_CREATIVE_VERIFY_MONTH: "2026-11",
    REPORTING_TIKTOK_METRICS: fields, REPORTING_GA4_WEBSITE_PROPERTY_ID: "22",
    REPORTING_GA4_CENTRAL_PROPERTY_ID: "33"});
  const report = await f.sync(fetch, options);
  assert.equal(report.readStatus, "failed");
  assert.equal(report.tiktok.status, "matched");
  assert.equal(f.read("views").value, 900);
});
