import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {EventEmitter} from "node:events";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {CREATIVE_YOUTUBE_CHANNEL_ID} from "../functions/reporting/creative-youtube.js";
import {authorize, setupYouTube} from "../functions/scripts/setup-creative-youtube.mjs";

const clientId = "123-test.apps.googleusercontent.com";
const clientSecret = "mock-desktop-client-secret";
const refreshToken = "mock-offline-token";
const scopes = "https://www.googleapis.com/auth/youtube.readonly " +
  "https://www.googleapis.com/auth/yt-analytics.readonly";
const secretNames = ["REPORTING_YOUTUBE_CLIENT_SECRET", "REPORTING_YOUTUBE_REFRESH_TOKEN"];

test("loopback authorization uses offline PKCE and rejects unmatched callbacks", async () => {
  class Listener extends EventEmitter {
    listen(port, host) {
      assert.equal(port, 0);
      assert.equal(host, "127.0.0.1");
      queueMicrotask(() => this.emit("listening"));
    }
    address() {
      return {port: 45321};
    }
    close() {}
    closeAllConnections() {}
  }
  let handle;
  const createListener = (handler) => {
    handle = handler;
    return new Listener();
  };
  const send = (url) => {
    const {host, pathname, search} = new URL(url);
    const response = new EventEmitter();
    response.writeHead = (status, headers) => Object.assign(response, {status, headers});
    response.end = () => queueMicrotask(() => response.emit("finish"));
    handle({url: pathname + search, method: "GET", headers: {host}}, response);
    return response;
  };
  let opened;
  const local = new Promise((done) => {
    opened = done;
  });
  const result = authorize(clientId, {timeoutMs: 4000, createListener, showUrl: (message) => {
    assert.doesNotMatch(message, /googleusercontent|code_challenge|state/);
    opened(message.match(/http:\/\/127\.0\.0\.1:\d+\/start/)[0]);
  }});
  const start = await Promise.race([local, result]);
  const redirect = send(start);
  assert.equal(redirect.status, 302);
  const google = new URL(redirect.headers.Location);
  assert.equal(google.origin, "https://accounts.google.com");
  assert.equal(google.searchParams.get("client_id"), clientId);
  assert.equal(google.searchParams.get("scope"), scopes);
  assert.equal(google.searchParams.get("access_type"), "offline");
  assert.equal(google.searchParams.get("prompt"), "consent");
  assert.equal(google.searchParams.get("code_challenge_method"), "S256");
  const callback = new URL(google.searchParams.get("redirect_uri"));
  callback.search = "state=foreign&error=access_denied";
  assert.equal(send(callback).status, 400);
  callback.search = new URLSearchParams({state: google.searchParams.get("state"), code: "mock-code"});
  const received = send(callback);
  assert.equal(received.status, 200);
  assert.equal(received.headers["Cache-Control"], "no-store");
  const grant = await result;
  assert.equal(grant.code, "mock-code");
  assert.equal(grant.redirectUri, google.searchParams.get("redirect_uri"));
  assert.equal(createHash("sha256").update(grant.verifier).digest("base64url"),
      google.searchParams.get("code_challenge"));
});

function mockGoogle({channelId = CREATIVE_YOUTUBE_CHANNEL_ID, failAnalytics = false} = {}) {
  return async (url, options) => {
    assert.equal(options.redirect, "error");
    const request = new URL(url);
    if (request.origin === "https://oauth2.googleapis.com") {
      assert.equal(options.body.get("client_secret"), clientSecret);
      if (options.body.get("grant_type") === "authorization_code") {
        assert.equal(options.body.get("code_verifier"), "mock-verifier");
        return Response.json({refresh_token: refreshToken, scope: scopes});
      }
      assert.equal(options.body.get("refresh_token"), refreshToken);
      return Response.json({access_token: "mock-access-token"});
    }
    assert.equal(options.headers.Authorization, "Bearer mock-access-token");
    if (request.origin === "https://youtube.googleapis.com") {
      assert.equal(request.searchParams.get("mine"), "true");
      return Response.json({items: [{id: channelId}]});
    }
    assert.equal(request.origin, "https://youtubeanalytics.googleapis.com");
    assert.equal(request.searchParams.get("ids"), `channel==${CREATIVE_YOUTUBE_CHANNEL_ID}`);
    if (failAnalytics) throw new Error(`Network error: ${refreshToken}`);
    return Response.json({});
  };
}

async function fixture(t, {otherClient = false, ...google} = {}) {
  const dir = await mkdtemp(join(tmpdir(), "creative-youtube-"));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const path = join(dir, "client.json");
  const settingsPath = join(dir, ".env.crosspointe-central");
  const existing = "# Keep this setting\r\nCENTRAL_OTHER_SETTING=test\r\nREPORTING_YOUTUBE_CLIENT_ID=\r\n";
  await writeFile(path, JSON.stringify({installed: {project_id: "crosspointe-central",
    client_id: clientId, client_secret: clientSecret}}));
  await writeFile(settingsPath, existing);
  const metadata = new Map();
  if (otherClient) metadata.set(secretNames[1], {labels: {"creative-youtube-oauth-client": "other-client"}});
  const bound = new Set();
  const writes = [];
  const cloud = {failRefreshWrite: false};
  const runCloud = ([group, action, name, ...args], opts) => {
    if (group === "projects") return {projectNumber: "37770648166"};
    assert.equal(group, "secrets");
    switch (action) {
      case "describe":
        return metadata.get(name);
      case "create": {
        const label = args.find((arg) => arg.startsWith("--labels="));
        const [, key, value] = label.split("=");
        metadata.set(name, {labels: {[key]: value}});
        return;
      }
      case "get-iam-policy":
        return {bindings: bound.has(name) ? [{role: "roles/secretmanager.secretAccessor",
          members: ["serviceAccount:37770648166-compute@developer.gserviceaccount.com"]}] : []};
      case "add-iam-policy-binding":
        assert.deepEqual(args, ["--member=serviceAccount:37770648166-compute@developer.gserviceaccount.com",
          "--role=roles/secretmanager.secretAccessor", "--condition=None"]);
        bound.add(name);
        return;
      case "versions":
        assert.equal(name, "add");
        assert.equal(args[1], "--data-file=-");
        assert.equal(bound.size, 2);
        if (args[0] === secretNames[1] && cloud.failRefreshWrite) throw new Error(refreshToken);
        writes.push([args[0], opts.input]);
        return;
      default:
        assert.fail(`Unexpected cloud action ${action}`);
    }
  };
  let oauthStarted = false;
  const execute = () => setupYouTube(path, {settingsPath, runCloud, fetchImpl: mockGoogle(google),
    getCode: () => {
      oauthStarted = true;
      return {code: "mock-code", verifier: "mock-verifier", redirectUri: "http://127.0.0.1:12345/oauth2/callback"};
    }});
  return {execute, writes, settingsPath, existing, metadata, bound, cloud, oauthStarted: () => oauthStarted};
}

test("verified owner enrollment stores only provider credentials and preserves existing settings", async (t) => {
  const f = await fixture(t);
  await f.execute();
  assert.deepEqual(f.writes, [[secretNames[0], clientSecret], [secretNames[1], refreshToken]]);
  assert.deepEqual([...f.bound], secretNames);
  const expected = f.existing + `REPORTING_YOUTUBE_CHANNEL_ID=${CREATIVE_YOUTUBE_CHANNEL_ID}\r\n` +
    `REPORTING_YOUTUBE_CLIENT_ID=${clientId}\r\n`;
  assert.equal(await readFile(f.settingsPath, "utf8"), expected);
  await f.execute();
  assert.equal(await readFile(f.settingsPath, "utf8"), expected);
});

test("a different-client secret prevents enrollment and version writes", async (t) => {
  const f = await fixture(t, {otherClient: true});
  await assert.rejects(f.execute(), /already exists outside this OAuth client/);
  assert.equal(f.oauthStarted(), false);
  assert.deepEqual(f.writes, []);
  assert.equal(await readFile(f.settingsPath, "utf8"), f.existing);
});

test("wrong channel and provider failures leave cloud credentials and local settings intact", async (t) => {
  for (const [options, expected] of [[{channelId: "another-channel"}, /owner of CrossPointe/],
    [{failAnalytics: true}, /YouTube Analytics API access check could not reach Google/]]) {
    const f = await fixture(t, options);
    await assert.rejects(f.execute(), expected);
    assert.equal(f.metadata.size, 0);
    assert.deepEqual(f.writes, []);
    assert.equal(await readFile(f.settingsPath, "utf8"), f.existing);
  }
});

test("a partial secret write leaves settings disabled and can be retried using the same client", async (t) => {
  const f = await fixture(t);
  f.cloud.failRefreshWrite = true;
  await assert.rejects(f.execute(), /Retry with the same Desktop OAuth client/);
  assert.deepEqual(f.writes, [[secretNames[0], clientSecret]]);
  assert.equal(await readFile(f.settingsPath, "utf8"), f.existing);
  f.cloud.failRefreshWrite = false;
  await f.execute();
  assert.deepEqual(f.writes.slice(1), [[secretNames[0], clientSecret], [secretNames[1], refreshToken]]);
});
