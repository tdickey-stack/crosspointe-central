import assert from "node:assert/strict";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {parse as parseFirebaseEnv} from "firebase-tools/lib/functions/env.js";
import {prepareCreativeRelease} from "../functions/scripts/prepare-creative-release.mjs";

const sample = {
  REPORTING_CREATIVE_SHEET_ID: "example_sheet-123",
  REPORTING_GA4_WEBSITE_PROPERTY_ID: "101",
  REPORTING_GA4_CENTRAL_PROPERTY_ID: "102",
  REPORTING_YOUTUBE_CHANNEL_ID: "UC" + "x".repeat(22),
  REPORTING_YOUTUBE_CLIENT_ID: "103-example.apps.googleusercontent.com",
  REPORTING_FACEBOOK_PAGE_ID: "104",
  REPORTING_INSTAGRAM_ACCOUNT_ID: "105",
  REPORTING_INSTAGRAM_TIME_ZONE: "Etc/UTC",
  REPORTING_INSTAGRAM_LOGIN: "facebook",
  REPORTING_TIKTOK_ADMIN_UID: "admin_example",
  REPORTING_TIKTOK_ACCOUNT_ID: "open-id_demo",
  REPORTING_TIKTOK_METRICS: "views,likes,comments,shares,new,net",
  REPORTING_CLEARSTREAM_ACCOUNT_ID: "106",
  REPORTING_CLEARSTREAM_TIME_ZONE: "America/New_York",
};
const privateValue = "private-example";
const metadata = (variables) => ({status: 200, data: {name: "function-name",
  serviceConfig: {environmentVariables: variables}}});

async function envFixture(t, initial) {
  const dir = await mkdtemp(join(tmpdir(), "creative-release-"));
  t.after(() => rm(dir, {force: true, recursive: true}));
  const envFile = join(dir, ".env");
  await writeFile(envFile, initial);
  return envFile;
}

test("copies only allowed settings from the exact function and preserves explicit release values", async (t) => {
  const original = '\uFEFFexport REPORTING_FACEBOOK_PAGE_ID=\r\nREPORTING_GA4_WEBSITE_PROPERTY_ID="111"\r\n' +
    '# untouched\r\nMULTILINE="first line\r\nREPORTING_CREATIVE_SHEET_ID=inside-a-quote"';
  const envFile = await envFixture(t, original);
  const auth = {request: async ({url, method, params}) => {
    assert.equal(method, "GET");
    assert.equal(url, "https://cloudfunctions.googleapis.com/v2/projects/crosspointe-central/locations/us-central1/functions/centralReportingCreativeSync");
    assert.equal(params.fields, "name,serviceConfig/environmentVariables");
    return metadata({...sample, REPORTING_CREATIVE_VERIFY_MONTH: "2001-10",
      REPORTING_YOUTUBE_REFRESH_TOKEN: privateValue, REPORTING_YOUTUBE_CLIENT_SECRET: privateValue,
      REPORTING_CLEARSTREAM_API_KEY: privateValue, REPORTING_INSTAGRAM_ACCESS_TOKEN: privateValue,
      REPORTING_TIKTOK_APP: privateValue, REPORTING_TIKTOK_REFRESH_TOKEN: privateValue,
      REPORTING_FACEBOOK_PAGE_ACCESS_TOKEN: privateValue, NON_REPORTING_CONFIG: privateValue});
  }};
  assert.deepEqual(await prepareCreativeRelease({envFile, auth}), {firstDeploy: false, added: 12});
  const saved = await readFile(envFile, "utf8");
  assert.ok(saved.startsWith(original + "\r\n"));
  assert.equal(saved.replaceAll("\r\n", "").includes("\n"), false);
  const {envs: parsed, errors} = parseFirebaseEnv(saved);
  assert.deepEqual(errors, []);
  for (const [key, val] of Object.entries({...sample, REPORTING_FACEBOOK_PAGE_ID: "",
    REPORTING_GA4_WEBSITE_PROPERTY_ID: "111"})) assert.equal(parsed[key], val);
  assert.doesNotMatch(saved, /VERIFY_MONTH|REFRESH_TOKEN|CLIENT_SECRET|API_KEY|ACCESS_TOKEN|NON_REPORTING_CONFIG|private-example/);
  assert.deepEqual(await prepareCreativeRelease({envFile, auth}), {firstDeploy: false, added: 0});
  assert.equal(await readFile(envFile, "utf8"), saved);
});

test("a missing function is a no-op while other read errors abort without printing provider details", async (t) => {
  const envFile = await envFixture(t, "UNCHANGED=1");
  const run = (request) => prepareCreativeRelease({envFile, auth: {request}});
  assert.deepEqual(await run(async () => ({status: 404})), {firstDeploy: true, added: 0});
  await assert.rejects(run(async () => ({status: 403, data: {error: privateValue}})),
      {message: "Could not read deployed Creative reporting settings (HTTP 403)."});
  await assert.rejects(run(async () => { throw Error(privateValue); }),
      {message: "Could not read deployed Creative reporting settings."});
  await assert.rejects(run(async () => ({status: 200, data: {}})), /Unexpected Creative reporting function metadata/);
  assert.equal(await readFile(envFile, "utf8"), "UNCHANGED=1");
});

test("rejects invalid inherited settings before writing any additions and allows explicit remote disables", async (t) => {
  const envFile = await envFixture(t, "");
  for (const [key, value] of [
    ["REPORTING_CREATIVE_SHEET_ID", "abc\nX=" + privateValue],
    ["REPORTING_GA4_CENTRAL_PROPERTY_ID", "123#comment"],
    ["REPORTING_YOUTUBE_CHANNEL_ID", "channel name"], ["REPORTING_YOUTUBE_CLIENT_ID", "123.example.net"],
    ["REPORTING_INSTAGRAM_TIME_ZONE", "Imaginary/Place"], ["REPORTING_CLEARSTREAM_ACCOUNT_ID", 5],
    ["REPORTING_INSTAGRAM_LOGIN", "another.example"],
    ["REPORTING_TIKTOK_ADMIN_UID", "*"], ["REPORTING_TIKTOK_ACCOUNT_ID", "bad\nid"],
    ["REPORTING_TIKTOK_METRICS", "views,engagement"],
  ]) {
    const auth = {request: async () => metadata({...sample, [key]: value})};
    await assert.rejects(prepareCreativeRelease({envFile, auth}), {message: "Invalid deployed setting for " + key + "."});
    assert.equal(await readFile(envFile, "utf8"), "");
  }
  const auth = {request: async () => metadata({REPORTING_CLEARSTREAM_ACCOUNT_ID: ""})};
  assert.deepEqual(await prepareCreativeRelease({envFile, auth}), {firstDeploy: false, added: 1});
  assert.equal(await readFile(envFile, "utf8"), "REPORTING_CLEARSTREAM_ACCOUNT_ID=\n");
});
