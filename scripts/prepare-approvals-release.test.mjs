import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {prepareRelease, releaseEnvironment} from "./prepare-approvals-release.mjs";

const baseUrl = "https://central.crosspointe.tv";
const baseAssignment = `CENTRAL_APPROVALS_BASE_URL=${baseUrl}`;
const modeAssignment = "CENTRAL_APPROVALS_DELIVERY_MODE=live";
const live = `${baseAssignment}\n${modeAssignment}\n`;
const sampledSecret = "synthetic-provider-secret-do-not-print";

async function fixture(t, contents) {
  const root = await mkdtemp(join(tmpdir(), "approvals-release-test-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const functions = join(root, "functions");
  await mkdir(functions);
  const env = join(functions, ".env");
  if (contents !== undefined) await writeFile(env, contents);
  return {root, functions, env, override: `${env}.crosspointe-central`};
}

test("rewrites only the three owned settings while preserving unrelated quoted and multiline content", () => {
  const kept = [
    "\ufeff# Keep the original header",
    `export MAIL_SECRET='prefix=${sampledSecret}#unchanged'  # Keep the whitespace`,
    "",
    'PUMBLE_SECRET="quoted \\"word\\" and \\n escape,',
    "CENTRAL_APPROVALS_DELIVERY_MODE=just-text-inside-a-double-quoted-value",
    'last line of quoted value"',
    "",
    "PRIVATE_KEY='-----BEGIN TEST KEY-----",
    "CENTRAL_APPROVALS_ALLOWED_RECIPIENTS=inside-a-single-quoted-value",
    "-----END TEST KEY-----'",
    "# CENTRAL_APPROVALS_DELIVERY_MODE=comment",
    "CENTRAL_APPROVALS_OTHER_SETTING=untouched",
    "TAIL_VALUE=unchanged",
  ];
  const rows = [
    ...kept.slice(0, 3),
    '  export CENTRAL_APPROVALS_BASE_URL = "https://preview.web.app" # old preview',
    ...kept.slice(3, 7),
    "CENTRAL_APPROVALS_ALLOWED_RECIPIENTS='first@example.com,",
    "second@example.com'",
    ...kept.slice(7, 11),
    "CENTRAL_APPROVALS_DELIVERY_MODE=pilot",
    "CENTRAL_APPROVALS_DELIVERY_MODE=disabled",
    ...kept.slice(11),
  ];
  const newline = "\r\n";
  const expected = [...kept, baseAssignment, modeAssignment, ""].join(newline);
  assert.equal(releaseEnvironment(rows.join(newline)), expected);
  assert.equal(releaseEnvironment(expected), expected);
});

test("buffer transformation preserves exact non-UTF-8 bytes, a BOM, and mixed line endings", () => {
  const prefix = Buffer.from([0xef, 0xbb, 0xbf]);
  const before = Buffer.concat([prefix, Buffer.from("CENTRAL_APPROVALS_DELIVERY_MODE=pilot\r\n# Comment "), Buffer.from([0xff, 0x80])]);
  const after = Buffer.concat([before, Buffer.from("\nPROVIDER_VALUE=keep\r\nOTHER=tail")]);
  const expected = Buffer.concat([
    prefix, Buffer.from("# Comment "), Buffer.from([0xff, 0x80]),
    Buffer.from(`\nPROVIDER_VALUE=keep\r\nOTHER=tail\r\n${baseAssignment}\r\n${modeAssignment}\r\n`),
  ]);
  assert.deepEqual(releaseEnvironment(after), expected);
});

test("default plan is read-only; --write replaces atomically with mode 0600 and idempotent contents", async t => {
  const original = `MAIL_SECRET=${sampledSecret}\nCENTRAL_APPROVALS_DELIVERY_MODE=pilot\nCENTRAL_APPROVALS_ALLOWED_RECIPIENTS=pilot@example.com\n`;
  const {root, functions, env, override} = await fixture(t, original);
  const unrelatedOverride = 'OTHER_DEBUG="value\nCENTRAL_APPROVALS_DELIVERY_MODE=inside-secret"\n';
  await writeFile(override, unrelatedOverride);
  await chmod(env, 0o644);
  const initial = await stat(env);
  const dryRun = await prepareRelease({root});
  assert.deepEqual(dryRun, {
    project: "crosspointe-central", environmentFile: "functions/.env", baseUrl,
    deliveryMode: "live", changed: true, localFilesWritten: false,
  });
  assert.equal(await readFile(env, "utf8"), original);
  assert.equal((await stat(env)).mode & 0o777, 0o644);
  assert.equal((await stat(env)).ino, initial.ino);

  const written = await prepareRelease({root, write: true});
  assert.equal(written.localFilesWritten, true);
  assert.equal(await readFile(env, "utf8"), `MAIL_SECRET=${sampledSecret}\n${live}`);
  assert.equal(await readFile(override, "utf8"), unrelatedOverride);
  const updated = await stat(env);
  assert.equal(updated.mode & 0o777, 0o600);
  assert.notEqual(updated.ino, initial.ino);
  assert.deepEqual((await readdir(functions)).sort(), [".env", ".env.crosspointe-central"]);
  assert.equal((await prepareRelease({root, write: true})).localFilesWritten, false);
  assert.equal((await stat(env)).ino, updated.ino);
});

test("project-specific overrides are rejected even when they match, and neither file is changed", async t => {
  const original = `MAIL_SECRET=${sampledSecret}\n`;
  const {root, env, override} = await fixture(t, original);
  for (const contents of [
    'export CENTRAL_APPROVALS_DELIVERY_MODE="pilot" # overridden',
    baseAssignment,
    "\ufeffCENTRAL_APPROVALS_ALLOWED_RECIPIENTS=pilot@example.com",
  ]) {
    await writeFile(override, contents);
    await assert.rejects(prepareRelease({root}), /Move Approvals settings out of functions\/\.env\.crosspointe-central/);
    await assert.rejects(prepareRelease({root, write: true}), /Move Approvals settings out of functions\/\.env\.crosspointe-central/);
    assert.equal(await readFile(env, "utf8"), original);
    assert.equal(await readFile(override, "utf8"), contents);
  }
});

test("requires an existing regular .env file and refuses symlinks", async t => {
  const {root, env, functions} = await fixture(t);
  const other = join(functions, "other.env");
  await assert.rejects(prepareRelease({root, write: true}), /functions\/\.env must exist/);
  await writeFile(other, "OTHER_VALUE=original");
  await symlink(other, env);
  await assert.rejects(prepareRelease({root, write: true}), /functions\/\.env must be a regular file/);
  assert.equal(await readFile(other, "utf8"), "OTHER_VALUE=original");
});

test("CLI anchors to its repository and never echoes environment values or arguments", async t => {
  const {root, env, override} = await fixture(t, `MAIL_SECRET=${sampledSecret}\n`);
  await mkdir(join(root, "scripts"));
  const cli = join(root, "scripts", "prepare-approvals-release.mjs");
  await copyFile(new URL("./prepare-approvals-release.mjs", import.meta.url), cli);
  const options = {cwd: tmpdir(), encoding: "utf8"};
  const planned = spawnSync(process.execPath, [cli], options);
  assert.equal(planned.status, 0);
  assert.equal(JSON.parse(planned.stdout).localFilesWritten, false);
  assert.ok(!planned.stdout.includes(sampledSecret));
  assert.equal(planned.stderr, "");
  assert.equal(await readFile(env, "utf8"), `MAIL_SECRET=${sampledSecret}\n`);

  const applied = spawnSync(process.execPath, [cli, "--write"], options);
  assert.equal(applied.status, 0);
  assert.equal(JSON.parse(applied.stdout).localFilesWritten, true);
  assert.ok(!applied.stdout.includes(sampledSecret));
  assert.equal(applied.stderr, "");

  await writeFile(override, `CENTRAL_APPROVALS_BASE_URL=${sampledSecret}\n`);
  const rejected = spawnSync(process.execPath, [cli, "--write"], options);
  assert.equal(rejected.status, 1);
  assert.equal(rejected.stdout, "");
  assert.ok(!rejected.stderr.includes(sampledSecret));
  const invalid = spawnSync(process.execPath, [cli, `--unknown=${sampledSecret}`], options);
  assert.equal(invalid.status, 1);
  assert.ok(!invalid.stderr.includes(sampledSecret));
});
