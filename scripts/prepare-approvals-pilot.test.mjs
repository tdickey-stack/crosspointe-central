import assert from "node:assert/strict";
import test from "node:test";
import {execFileSync} from "node:child_process";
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
  assert.equal(plan.recipient, recipient);
  assert.deepEqual(plan.recipients, [recipient]);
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

test("rejects live origins, credentials, custom hosts, and invalid recipient entries", () => {
  for (const invalid of ["https://central.crosspointe.tv", "https://crosspointe-central.web.app", `${origin}/approvals`, `${origin}?x=1`, "http://localhost", "https://evil.test"]) {
    assert.throws(() => pilotPlan({origin: invalid, recipient}));
  }
  for (const invalid of ["", null, "Name <test@example.com>", "a@example.com,b@example.com", "a@example.com;b@example.com", "a@example.com\nBcc:other@example.com", "a@example.com\r\n", "bad@.example.com", "bad@example..com"]) {
    assert.throws(() => pilotPlan({origin, recipient: invalid}));
    assert.throws(() => pilotPlan({origin, recipient, additionalRecipients: [invalid]}));
  }
  assert.throws(() => pilotPlan({origin, additionalRecipients: [recipient]}));
  assert.throws(() => pilotPlan({origin, recipient, additionalRecipients: "second@example.com"}));
});

test("additional recipients are explicit, normalized, and deduplicated after primary", () => {
  const plan = pilotPlan({
    origin, recipient: " Primary@Example.com ", additionalRecipients: [
      "SECOND@example.com", "primary@example.com", " Third+pilot@Example.com ", "second@example.com",
    ],
  });
  assert.equal(plan.recipient, "primary@example.com");
  assert.deepEqual(plan.recipients, ["primary@example.com", "second@example.com", "third+pilot@example.com"]);
  assert.match(pilotEnvironment("", plan), /CENTRAL_APPROVALS_ALLOWED_RECIPIENTS=primary@example.com,second@example.com,third\+pilot@example.com\n/);
  const quoted = pilotPlan({origin, recipient, additionalRecipients: ["second#pilot@example.com"]});
  assert.match(pilotEnvironment("", quoted), /CENTRAL_APPROVALS_ALLOWED_RECIPIENTS="reviewer@example.com,second#pilot@example.com"\n/);
});

test("pilot CLI accepts repeated additional-recipient flags without writing", () => {
  const plan = JSON.parse(execFileSync(process.execPath, [
    "scripts/prepare-approvals-pilot.mjs", "--origin", origin, "--recipient", recipient,
    "--additional-recipient", "Second@Example.com", "--additional-recipient=third@example.com",
  ], {encoding: "utf8"}));
  assert.equal(plan.localFilesWritten, false);
  assert.deepEqual(plan.recipients, [recipient, "second@example.com", "third@example.com"]);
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
    await preparePilot({root, origin, recipient, additionalRecipients: ["SECOND@example.com", recipient]});
    assert.equal(await readFile(join(root, "functions/.env"), "utf8"), env);
    const staged = join(root, PILOT_DIRECTORY);
    const stagedEnv = await readFile(join(staged, "functions/.env"), "utf8");
    assert.match(stagedEnv, /CENTRAL_APPROVALS_DELIVERY_MODE=pilot/);
    assert.match(stagedEnv, /PROJECT_SETTING=preserved/);
    assert.match(stagedEnv, /CENTRAL_APPROVALS_ALLOWED_RECIPIENTS=reviewer@example.com,second@example.com\n/);
    assert.ok(!stagedEnv.includes("DELIVERY_MODE=live"));
    assert.ok(!stagedEnv.includes("NEVER_COPY"));
    assert.ok(!(await readdir(join(staged, "public"))).includes("admin.html"));
    assert.ok(!(await readdir(join(staged, "functions"))).includes(".secret.local"));
    assert.deepEqual(JSON.parse(await readFile(join(root, PILOT_CONFIG), "utf8")), pilotFirebaseConfig());
    assert.deepEqual(JSON.parse(await readFile(join(staged, "plan.json"), "utf8")).recipients, [recipient, "second@example.com"]);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test("pilot environment retains provider configuration without inheriting live delivery mode", () => {
  const env = pilotEnvironment("CENTRAL_GMAIL_CLIENT_ID=example\nexport CENTRAL_APPROVALS_DELIVERY_MODE=live\n", pilotPlan({origin, recipient}));
  assert.match(env, /CENTRAL_GMAIL_CLIENT_ID=example/);
  assert.equal((env.match(/CENTRAL_APPROVALS_DELIVERY_MODE=/g) || []).length, 1);
  assert.match(env, /CENTRAL_APPROVALS_ALLOWED_RECIPIENTS=reviewer@example.com/);
});
