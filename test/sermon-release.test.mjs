import assert from "node:assert/strict";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {parse} from "yaml";
import {prepareSermonRelease} from "../functions/scripts/prepare-sermon-release.mjs";

const filters = {
  SERMON_FACEBOOK_POST_ID: "123_456",
  SERMON_INSTAGRAM_MEDIA_ID: "789",
  SERMON_YOUTUBE_VIDEO_ID: "abc123_-XYZ",
};
const live = {
  ...filters,
  SERMON_REPLY_MODE: "live",
  SERMON_REPLY_FROM: "2025-12-01T02:03:04.567Z",
  SOCIAL_SERMON_FALLBACK: "true",
  SOCIAL_SERMON_DMS: "true",
  SOCIAL_KEYWORD_REPLIES: "true",
};
const preserve = {preserveLiveSermon: true};
const metadata = (environmentVariables) => ({
  status: 200, data: {serviceConfig: {environmentVariables}},
});

async function fixture(t, source = "") {
  const dir = await mkdtemp(join(tmpdir(), "sermon-release-"));
  t.after(() => rm(dir, {force: true, recursive: true}));
  const envFile = join(dir, ".env");
  await writeFile(envFile, source);
  return {
    run: (request, options) => prepareSermonRelease({envFile, auth: {request}, ...options}),
    saved: () => readFile(envFile, "utf8"),
  };
}

test("by default only public filters carry over, even for a valid live deployment", async (t) => {
  const source = 'OTHER="multi\r\nSERMON_FACEBOOK_POST_ID=inside"';
  const env = await fixture(t, source);
  const request = async ({method, url, params}) => {
    assert.equal(method, "GET");
    assert.equal(url, "https://cloudfunctions.googleapis.com/v2/projects/crosspointe-central/locations/us-central1/functions/centralSermonWebhook");
    assert.equal(params.fields, "serviceConfig/environmentVariables");
    return metadata({...live,
      SERMON_TEST_FACEBOOK_AUTHOR_ID: "123", SERMON_META_PAGE_TOKEN: "private", OTHER: "discard"});
  };
  await env.run(request);
  await env.run(request);
  assert.equal(await env.saved(), [source, "SERMON_FACEBOOK_POST_ID=123_456", "SERMON_INSTAGRAM_MEDIA_ID=789",
    "SERMON_YOUTUBE_VIDEO_ID=abc123_-XYZ", "SERMON_REPLY_MODE=off", ""].join("\r\n"));
});

test("only the main production deployment opts in before deploying Functions", async () => {
  const workflow = new URL("../.github/workflows/firebase-deploy.yml", import.meta.url);
  const {jobs} = parse(await readFile(workflow, "utf8"));
  const uses = Object.keys(jobs).filter(name =>
    jobs[name].steps.some(step => step.run?.includes("--preserve-live-sermon")));
  assert.deepEqual(uses, ["deploy-live"]);
  const job = jobs["deploy-live"];
  assert.ok(job.if.startsWith("github.ref == 'refs/heads/main' && "));
  const prepare = job.steps.findIndex(step => step.run ===
    "node functions/scripts/prepare-sermon-release.mjs --enable-keyword-creation --preserve-live-sermon");
  const deploy = job.steps.findIndex(step => step.run?.includes("firebase deploy"));
  assert.ok(prepare >= 0 && prepare < deploy);
});

test("main preserves the original live cutoff and only the three approved reply switches", async t => {
  const env = await fixture(t);
  await env.run(async () => metadata({...live,
    SERMON_TEST_FACEBOOK_AUTHOR_ID: "123", SERMON_TEST_INSTAGRAM_AUTHOR_ID: "456",
    SERMON_META_PAGE_TOKEN: "private",
    KEYWORD_WORKFLOW_ENROLLMENT: "true", SOCIAL_OPTIN_EMAIL_ENABLED: "true",
    KEYWORD_TRACK_LINKS: "true", OTHER: "private",
  }), {...preserve, enableKeywordCreation: true});
  assert.equal(await env.saved(), ["KEYWORD_SMS_CREATION=true",
    "SERMON_FACEBOOK_POST_ID=123_456", "SERMON_INSTAGRAM_MEDIA_ID=789",
    "SERMON_YOUTUBE_VIDEO_ID=abc123_-XYZ", "SERMON_REPLY_MODE=live",
    "SERMON_REPLY_FROM=2025-12-01T02:03:04.567Z", "SOCIAL_SERMON_FALLBACK=true",
    "SOCIAL_SERMON_DMS=true",
    "SOCIAL_KEYWORD_REPLIES=true", ""].join("\n"));
});

test("main preserves measurement independently of reply restarts and pauses", async t => {
  const start = "2025-01-02T03:04:05.678Z";
  const settings = {...live, KEYWORD_ANALYTICS_FROM: start};
  for (const mode of ["live", "off", "test"]) {
    const env = await fixture(t);
    await env.run(async () => metadata({...settings, SERMON_REPLY_MODE: mode}), preserve);
    const saved = await env.saved();
    assert.deepEqual(saved.match(/^KEYWORD_.*$/gm), ["KEYWORD_ANALYTICS_FROM=" + start]);
    assert.ok(saved.includes("SERMON_REPLY_MODE=" + (mode === "live" ? "live" : "off")));
  }
  const local = await fixture(t);
  await local.run(async () => metadata(settings));
  assert.doesNotMatch(await local.saved(), /^KEYWORD_/m);
  const disabled = await fixture(t);
  await disabled.run(async () => metadata({...live, KEYWORD_ANALYTICS_FROM: ""}), preserve);
  assert.doesNotMatch(await disabled.saved(), /^KEYWORD_/m);
});

test("only main with existing measurement preserves an explicit tracking opt-in", async t => {
  const settings = {...live, KEYWORD_ANALYTICS_FROM: live.SERMON_REPLY_FROM, KEYWORD_TRACK_LINKS: "true"};
  const main = await fixture(t);
  await main.run(async () => metadata(settings), preserve);
  assert.match(await main.saved(), /^KEYWORD_TRACK_LINKS=true$/m);
  for (const [deployed, options, source = ""] of [
    [settings, {}], [settings, preserve, "KEYWORD_TRACK_LINKS=false"],
    [{...settings, KEYWORD_ANALYTICS_FROM: ""}, preserve],
    ...[true, "false", "true\nOTHER=private"].map(value =>
      [{...settings, KEYWORD_TRACK_LINKS: value}, preserve]),
  ]) {
    const env = await fixture(t, source);
    await env.run(async () => metadata(deployed), options);
    assert.doesNotMatch(await env.saved(), /KEYWORD_TRACK_LINKS=true|private/);
  }
});

test("invalid or conflicting analytics settings fail before writing the release", async t => {
  const env = await fixture(t, "OTHER=keep");
  for (const value of [null, 123, "2025-02-30T00:00:00.000Z", "9999-01-01T00:00:00.000Z",
    live.SERMON_REPLY_FROM + "\nOTHER=private"]) {
    await assert.rejects(env.run(async () => metadata({...live, KEYWORD_ANALYTICS_FROM: value}),
      preserve), {message: "Invalid or missing deployed KEYWORD_ANALYTICS_FROM."});
    assert.equal(await env.saved(), "OTHER=keep");
  }
  for (const source of ["KEYWORD_ANALYTICS_FROM=", "KEYWORD_ANALYTICS_FROM=" + live.SERMON_REPLY_FROM,
    "KEYWORD_TRACK_LINKS=true"]) {
    const conflict = await fixture(t, source);
    await assert.rejects(conflict.run(async () => metadata({...live,
      KEYWORD_ANALYTICS_FROM: live.SERMON_REPLY_FROM}), preserve), /preserve deployed|cannot start/);
    assert.equal(await conflict.saved(), source);
  }
});

test("preservation never starts a session or promotes a test", async t => {
  for (const mode of [undefined, "off", "test", "LIVE", "live\nOTHER=private"]) {
    const env = await fixture(t);
    await env.run(async () => metadata({...live, SERMON_REPLY_MODE: mode,
      SERMON_TEST_FACEBOOK_AUTHOR_ID: "123"}), preserve);
    assert.match(await env.saved(), /^SERMON_REPLY_MODE=off$/m);
    assert.doesNotMatch(await env.saved(), /SERMON_REPLY_FROM|SOCIAL_|TEST_|private/);
  }
});

test("a malformed, noncanonical or future live cutoff stops release without a partial write", async t => {
  const env = await fixture(t, "OTHER=keep");
  for (const value of [undefined, "", "private", 123, "2025-02-30T00:00:00.000Z",
    "2025-12-01T02:03:04Z", "9999-01-01T00:00:00.000Z", live.SERMON_REPLY_FROM + "\nOTHER=private"]) {
    await assert.rejects(env.run(async () => metadata({...live, SERMON_REPLY_FROM: value}), preserve),
      {message: "Invalid or missing deployed SERMON_REPLY_FROM."});
    assert.equal(await env.saved(), "OTHER=keep");
  }
});

test("local disables take precedence over a live deployment", async t => {
  for (const source of ["SERMON_REPLY_MODE=off", "SERMON_REPLY_FROM="]) {
    const env = await fixture(t, source);
    await env.run(async () => metadata(live), preserve);
    assert.match(await env.saved(), /^SERMON_REPLY_MODE=off$/m);
    assert.doesNotMatch(await env.saved(), /SERMON_REPLY_FROM=\d|SOCIAL_/);
  }
  const env = await fixture(t, "SOCIAL_SERMON_FALLBACK=false\nSOCIAL_SERMON_DMS=false\nSOCIAL_KEYWORD_REPLIES=false");
  await env.run(async () => metadata(live), preserve);
  assert.match(await env.saved(), /^SERMON_REPLY_MODE=live$/m);
  assert.doesNotMatch(await env.saved(), /=true/);
});

test("each live route requires its own exact deployed true", async t => {
  for (const route of ["SOCIAL_SERMON_FALLBACK", "SOCIAL_SERMON_DMS", "SOCIAL_KEYWORD_REPLIES"]) {
    for (const value of [undefined, "false", true, "true\nOTHER=private"]) {
      const env = await fixture(t);
      await env.run(async () => metadata({...live, [route]: value}), preserve);
      const saved = await env.saved();
      assert.match(saved, /^SERMON_REPLY_MODE=live$/m);
      assert.ok(!saved.includes(route));
      assert.equal(saved.match(/^SOCIAL_\w+=true$/gm)?.length, 2);
    }
  }
});

test("keeps explicit selectors and intentional disables", async (t) => {
  const source = "SERMON_FACEBOOK_POST_ID=\nSERMON_INSTAGRAM_MEDIA_ID=12345\nSERMON_REPLY_MODE=off\n" +
    "SERMON_REPLY_FROM=\nSERMON_TEST_FACEBOOK_AUTHOR_ID=\nSERMON_TEST_INSTAGRAM_AUTHOR_ID=\n";
  const env = await fixture(t, source);
  await env.run(async () => metadata(filters));
  assert.equal(await env.saved(), source + "SERMON_YOUTUBE_VIDEO_ID=abc123_-XYZ\n");
});

test("invalid metadata and provider failures do not leak settings or partially write the file", async (t) => {
  const env = await fixture(t, "OTHER=keep");
  for (const request of [
    async () => { throw Error("private"); },
    async () => ({status: 403, data: {message: "private"}}),
    async () => ({status: 200, data: {}}),
    async () => metadata({}),
    async () => metadata({...filters, SERMON_FACEBOOK_POST_ID: "12_3\nOTHER=private"}),
    async () => metadata({...filters, SERMON_INSTAGRAM_MEDIA_ID: 123}),
    async () => metadata({...filters, SERMON_YOUTUBE_VIDEO_ID: "private"}),
  ]) {
    await assert.rejects(env.run(request), (e) =>
      /^(Could not read|Invalid or missing)/.test(e.message) && !e.message.includes("private"));
    assert.equal(await env.saved(), "OTHER=keep");
  }
});

test("shared deploys reject send settings and plaintext secrets", async (t) => {
  for (const value of ["SERMON_REPLY_MODE=test", "SERMON_REPLY_MODE=live", "SERMON_REPLY_FROM=date",
    "SERMON_TEST_INSTAGRAM_AUTHOR_ID=123", "SERMON_META_PAGE_TOKEN=private",
    "SOCIAL_KEYWORD_REPLIES=true", "SOCIAL_SERMON_FALLBACK=true", "SOCIAL_SERMON_DMS=true"]) {
    const env = await fixture(t, value);
    await assert.rejects(env.run(async () => metadata(filters)), /Shared releases support only/);
    await assert.rejects(env.run(async () => metadata(live), preserve), /Shared releases support only/);
    assert.equal(await env.saved(), value);
  }
});

test("the directory release cannot enable Clearstream writes or guest mail", async (t) => {
  for (const key of ["KEYWORD_SMS_CREATION", "KEYWORD_WORKFLOW_ENROLLMENT",
    "SOCIAL_OPTIN_SMS_ENABLED",
    "SOCIAL_OPTIN_EMAIL_ENABLED", "SOCIAL_OPTIN_NEWSLETTER_ENABLED"]) {
    const value = key + "=true";
    const env = await fixture(t, value);
    await assert.rejects(env.run(async () => metadata(filters)), /signup writes disabled/);
    assert.equal(await env.saved(), value);
    const safe = await fixture(t, key + "=false");
    await safe.run(async () => metadata(filters));
    assert.ok((await safe.saved()).includes(key + "=false"));
  }
});

test("main allows only new SMS creation, retains the kill switch and keeps enrollment off", async t => {
  const request = async () => metadata(filters);
  const main = {...preserve, enableKeywordCreation: true};
  const env = await fixture(t);
  await env.run(request, main);
  await env.run(request, main);
  assert.equal((await env.saved()).match(/^KEYWORD_SMS_CREATION=true$/gm)?.length, 1);
  assert.match(await env.saved(), /^SERMON_REPLY_MODE=off$/m);
  const off = await fixture(t, "KEYWORD_SMS_CREATION=false");
  await off.run(request, main);
  assert.doesNotMatch(await off.saved(), /CREATION=true/);
  for (const flag of ["KEYWORD_WORKFLOW_ENROLLMENT", "SOCIAL_OPTIN_EMAIL_ENABLED",
    "SOCIAL_OPTIN_SMS_ENABLED", "SOCIAL_OPTIN_NEWSLETTER_ENABLED"]) {
    const unsafe = await fixture(t, flag + "=true");
    await assert.rejects(unsafe.run(request, main), /signup writes disabled/);
  }
});
