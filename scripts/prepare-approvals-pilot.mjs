#!/usr/bin/env node
// Local preparation only. This script never invokes Firebase or changes cloud state.
import {cp, mkdir, readFile, rm, symlink, writeFile} from "node:fs/promises";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {parseArgs} from "node:util";
import {validateOrigin} from "./approvals-cloud-setup.mjs";

export const PILOT_CONFIG = ".firebase.approvals-pilot.generated.json";
export const PILOT_DIRECTORY = ".firebase/approvals-pilot";
export const PILOT_FUNCTIONS = ["centralApprovalsApi", "approvalNotificationCreated",
  "approvalNotificationDispatchScheduled", "approvalMediaProcessScheduled", "approvalCleanupScheduled"];
const PUBLIC_FILES = ["approvals.html", "approvals.js", "approvals.css", "approvals.js.LEGAL.txt",
  "approvals-pdf.worker.mjs", "approvals-pdf", "favicon.svg"];
const ACCOUNT = "central-approvals@crosspointe-central.iam.gserviceaccount.com";

export function pilotPlan({origin, recipient}) {
  validateOrigin(origin);
  if (!origin.startsWith("https://crosspointe-central--approvals-")) {
    throw new Error("The pilot requires the actual approvals preview channel origin.");
  }
  const email = String(recipient || "").trim().toLowerCase();
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
    throw new Error("Choose one plain email address for the pilot.");
  }
  const flags = ["--project", "crosspointe-central", "--config", PILOT_CONFIG];
  return {
    project: "crosspointe-central", channel: "approvals", origin, recipient: email,
    deliveryMode: "pilot", serviceAccount: ACCOUNT,
    sharedBackend: true, liveHostingChanged: false,
    functions: [...PILOT_FUNCTIONS],
    // Arrays are reviewable argv, never shell-interpolated user input.
    commandsAfterApproval: [
      ["node", "scripts/approvals-cloud-setup.mjs", "--origin", origin, "--apply"],
      // Accept retry delivery only for the new idempotent outbox trigger.
      ["npx", "-y", "firebase-tools@latest", "deploy", ...flags, "--only", "functions:approvalNotificationCreated", "--force"],
      ["npx", "-y", "firebase-tools@latest", "deploy", ...flags, "--only",
        [...PILOT_FUNCTIONS.filter(name => name !== "approvalNotificationCreated").map(name => `functions:${name}`), "firestore", "storage"].join(",")],
      ["npx", "-y", "firebase-tools@latest", "hosting:channel:deploy", "approvals", ...flags, "--expires", "30d"],
    ],
  };
}

export function pilotFirebaseConfig() {
  return {
    functions: [{source: `${PILOT_DIRECTORY}/functions`, codebase: "default",
      disallowLegacyRuntimeConfig: true,
      ignore: ["node_modules", ".git", "*.log", "*.local", "**/*.test.js", "**/testing/**"]}],
    firestore: {rules: "firestore.rules", indexes: "firestore.indexes.json"},
    storage: {rules: "storage.rules"},
    hosting: {
      site: "crosspointe-central", public: `${PILOT_DIRECTORY}/public`,
      ignore: ["**/.*", "**/node_modules/**"],
      headers: [{source: "**", headers: [
        {key: "Cache-Control", value: "no-store"},
        {key: "X-Robots-Tag", value: "noindex, nofollow"},
        {key: "Referrer-Policy", value: "no-referrer"},
      ]}],
      redirects: [
        {source: "/", destination: "https://central.crosspointe.tv", type: 302},
        {source: "/admin", destination: "https://central.crosspointe.tv/admin", type: 302},
        {source: "/admin/:path*", destination: "https://central.crosspointe.tv/admin/:path", type: 302},
      ],
      rewrites: [
        {source: "/api/approvals{,/**}", function: {functionId: "centralApprovalsApi", region: "us-central1", pinTag: false}},
        {source: "/approvals{,/**}", destination: "/approvals.html"},
      ],
    },
  };
}

export function pilotEnvironment(existing, plan) {
  // Retain existing local mail/provider configuration without printing its values.
  // Override only single-line, nonsecret Approvals settings in the staged copy.
  const retained = existing.split(/\r?\n/).filter(line =>
    !/^\s*(?:export\s+)?CENTRAL_APPROVALS_[A-Z_]+\s*=/.test(line)).join("\n");
  return `${retained}\nCENTRAL_APPROVALS_BASE_URL=${plan.origin}\n` +
    `CENTRAL_APPROVALS_DELIVERY_MODE=pilot\nCENTRAL_APPROVALS_ALLOWED_RECIPIENTS=${plan.recipient}\n`;
}

export async function preparePilot({root, origin, recipient}) {
  const plan = pilotPlan({origin, recipient});
  const destination = join(root, PILOT_DIRECTORY);
  // Never replace the developer's functions/.env or the live Hosting configuration.
  const baseEnv = await readFile(join(root, "functions/.env"), "utf8");
  const projectEnv = await readFile(join(root, "functions/.env.crosspointe-central"), "utf8")
    .catch(error => { if (error.code === "ENOENT") return ""; throw error; });
  await rm(destination, {recursive: true, force: true});
  await mkdir(destination, {recursive: true, mode: 0o700});
  await mkdir(join(destination, "public"), {recursive: true});
  for (const file of PUBLIC_FILES) await cp(join(root, "public", file), join(destination, "public", file), {recursive: true});
  await cp(join(root, "functions"), join(destination, "functions"), {recursive: true, filter: source => {
    const name = source.slice(source.lastIndexOf("/") + 1);
    return name !== "node_modules" && !name.startsWith(".env") && name !== ".secret.local" && !name.endsWith(".log");
  }});
  await symlink(join(root, "functions/node_modules"), join(destination, "functions/node_modules"), "dir");
  await writeFile(join(destination, "functions/.env"), pilotEnvironment(`${baseEnv}\n${projectEnv}`, plan), {mode: 0o600});
  await writeFile(join(root, PILOT_CONFIG), JSON.stringify(pilotFirebaseConfig(), null, 2) + "\n");
  await writeFile(join(destination, "plan.json"), JSON.stringify(plan, null, 2) + "\n");
  return plan;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const {values} = parseArgs({options: {origin: {type: "string"}, recipient: {type: "string"}, write: {type: "boolean", default: false}}});
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const plan = values.write ? await preparePilot({root, ...values}) : pilotPlan(values);
    console.log(JSON.stringify({localFilesWritten: values.write, ...plan}, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
