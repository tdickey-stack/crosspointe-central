import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp, mkdir, readFile, rm, writeFile, readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pilotPlan, pilotFirebaseConfig, pilotEnvironment, preparePilot, PILOT_CONFIG, PILOT_DIRECTORY, PILOT_FUNCTIONS} from "./prepare-approvals-pilot.mjs";

const origin = "https://crosspointe-central--approvals-test123.web.app";
const recipient = "reviewer@example.com";

test("pilot is scoped to five new functions and an approvals preview, never live Hosting or existing webhooks", () => {
  const plan = pilotPlan({origin, recipient});
  const commands = plan.commandsAfterApproval;
  assert.equal(plan.deliveryMode, "pilot");
  assert.equal(plan.sharedBackend, true);
  const forced = commands.find(command => command.includes("--force"));
  assert.equal(forced.at(-2), "functions:approvalNotificationCreated");
  const deploy = commands.find(command => command.includes("deploy") && !command.includes("--force"));
  assert.equal(deploy.at(-1), [...PILOT_FUNCTIONS.filter(name => name !== "approvalNotificationCreated").map(name => `functions:${name}`), "firestore", "storage"].join(","));
  assert.ok(!deploy.at(-1).includes("hosting"));
  assert.ok(!deploy.join(" ").includes("planningCenterPlannerWebhook"));
  assert.ok(commands.some(command => command.includes("hosting:channel:deploy") && command.includes("approvals")));
  const config = pilotFirebaseConfig();
  assert.deepEqual(config.hosting.rewrites.filter(rule => rule.function).map(rule => rule.function.functionId), ["centralApprovalsApi"]);
  assert.equal(config.hosting.rewrites[0].function.pinTag, false);
  assert.ok(config.hosting.redirects.every(rule => rule.destination.startsWith("https://central.crosspointe.tv")));
});

test("rejects live origins, credentials, custom hosts, and multiple recipients", () => {
  for (const invalid of ["https://central.crosspointe.tv", "https://crosspointe-central.web.app", `${origin}/approvals`, `${origin}?x=1`, "http://localhost", "https://evil.test"]) {
    assert.throws(() => pilotPlan({origin: invalid, recipient}));
  }
  for (const invalid of ["", "Name <test@example.com>", "a@example.com,b@example.com", "a@example.com\nBcc:other@example.com"]) {
    assert.throws(() => pilotPlan({origin, recipient: invalid}));
  }
});

test("only the staged environment receives pilot overrides", async () => {
  const root = await mkdtemp(join(tmpdir(), "approvals-pilot-test-"));
  try {
    await mkdir(join(root, "functions/node_modules"), {recursive: true});
    await mkdir(join(root, "public/approvals-pdf"), {recursive: true});
    const env = "CENTRAL_GMAIL_CLIENT_ID=local-test-value\nCENTRAL_APPROVALS_DELIVERY_MODE=live\n";
    await writeFile(join(root, "functions/.env"), env);
    await writeFile(join(root, "functions/.secret.local"), "NEVER_COPY=secret-test-value");
    await writeFile(join(root, "functions/index.js"), "// fixture");
    await writeFile(join(root, "functions/.env.crosspointe-central"), "PROJECT_SETTING=preserved\nCENTRAL_APPROVALS_BASE_URL=https://central.crosspointe.tv\n");
    for (const name of ["approvals.html", "approvals.js", "approvals.css", "approvals.js.LEGAL.txt", "approvals-pdf.worker.mjs", "favicon.svg"]) await writeFile(join(root, "public", name), name);
    await writeFile(join(root, "public/admin.html"), "not included");
    await preparePilot({root, origin, recipient});
    assert.equal(await readFile(join(root, "functions/.env"), "utf8"), env);
    const staged = join(root, PILOT_DIRECTORY);
    const stagedEnv = await readFile(join(staged, "functions/.env"), "utf8");
    assert.match(stagedEnv, /CENTRAL_APPROVALS_DELIVERY_MODE=pilot/);
    assert.match(stagedEnv, /PROJECT_SETTING=preserved/);
    assert.ok(!stagedEnv.includes("DELIVERY_MODE=live"));
    assert.ok(!stagedEnv.includes("NEVER_COPY"));
    assert.ok(!(await readdir(join(staged, "public"))).includes("admin.html"));
    assert.ok(!(await readdir(join(staged, "functions"))).includes(".secret.local"));
    assert.deepEqual(JSON.parse(await readFile(join(root, PILOT_CONFIG), "utf8")), pilotFirebaseConfig());
  } finally { await rm(root, {recursive: true, force: true}); }
});

test("pilot environment retains provider configuration without inheriting live delivery mode", () => {
  const env = pilotEnvironment("CENTRAL_GMAIL_CLIENT_ID=example\nexport CENTRAL_APPROVALS_DELIVERY_MODE=live\n", pilotPlan({origin, recipient}));
  assert.match(env, /CENTRAL_GMAIL_CLIENT_ID=example/);
  assert.equal((env.match(/CENTRAL_APPROVALS_DELIVERY_MODE=/g) || []).length, 1);
  assert.match(env, /CENTRAL_APPROVALS_ALLOWED_RECIPIENTS=reviewer@example.com/);
});
