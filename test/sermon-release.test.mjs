import assert from "node:assert/strict";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {prepareSermonRelease} from "../functions/scripts/prepare-sermon-release.mjs";

const filters = {
  SERMON_FACEBOOK_POST_ID: "123_456",
  SERMON_INSTAGRAM_MEDIA_ID: "789",
  SERMON_YOUTUBE_VIDEO_ID: "abc123_-XYZ",
};
const metadata = (environmentVariables) => ({
  status: 200, data: {serviceConfig: {environmentVariables}},
});

async function fixture(t, source = "") {
  const dir = await mkdtemp(join(tmpdir(), "sermon-release-"));
  t.after(() => rm(dir, {force: true, recursive: true}));
  const envFile = join(dir, ".env");
  await writeFile(envFile, source);
  return {
    run: (request, enableKeywordCreation) => prepareSermonRelease({envFile, auth: {request}, enableKeywordCreation}),
    saved: () => readFile(envFile, "utf8"),
  };
}

test("restores only public filters and never carries over a live or test session", async (t) => {
  const source = 'OTHER="multi\r\nSERMON_FACEBOOK_POST_ID=inside"';
  const env = await fixture(t, source);
  const request = async ({method, url, params}) => {
    assert.equal(method, "GET");
    assert.equal(url, "https://cloudfunctions.googleapis.com/v2/projects/crosspointe-central/locations/us-central1/functions/centralSermonWebhook");
    assert.equal(params.fields, "serviceConfig/environmentVariables");
    return metadata({...filters, SERMON_REPLY_MODE: "live", SERMON_REPLY_FROM: "date",
      SERMON_TEST_FACEBOOK_AUTHOR_ID: "123", SERMON_META_PAGE_TOKEN: "private", OTHER: "discard"});
  };
  await env.run(request);
  await env.run(request);
  assert.equal(await env.saved(), [source, "SERMON_FACEBOOK_POST_ID=123_456", "SERMON_INSTAGRAM_MEDIA_ID=789",
    "SERMON_YOUTUBE_VIDEO_ID=abc123_-XYZ", "SERMON_REPLY_MODE=off", ""].join("\r\n"));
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
    "SERMON_TEST_INSTAGRAM_AUTHOR_ID=123", "SERMON_META_PAGE_TOKEN=private"]) {
    const env = await fixture(t, value);
    await assert.rejects(env.run(async () => metadata(filters)), /Shared releases support only/);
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
  const env = await fixture(t);
  await env.run(request, true);
  await env.run(request, true);
  assert.equal((await env.saved()).match(/^KEYWORD_SMS_CREATION=true$/gm)?.length, 1);
  assert.match(await env.saved(), /^SERMON_REPLY_MODE=off$/m);
  const off = await fixture(t, "KEYWORD_SMS_CREATION=false");
  await off.run(request, true);
  assert.doesNotMatch(await off.saved(), /CREATION=true/);
  for (const flag of ["KEYWORD_WORKFLOW_ENROLLMENT", "SOCIAL_OPTIN_EMAIL_ENABLED",
    "SOCIAL_OPTIN_SMS_ENABLED", "SOCIAL_OPTIN_NEWSLETTER_ENABLED"]) {
    const unsafe = await fixture(t, flag + "=true");
    await assert.rejects(unsafe.run(request, true), /signup writes disabled/);
  }
});
