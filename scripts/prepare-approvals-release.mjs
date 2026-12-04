#!/usr/bin/env node
// Local preparation only. This script never invokes Firebase or changes cloud state.
import {chmod, lstat, mkdtemp, readFile, realpath, rename, rm, writeFile} from "node:fs/promises";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";

const project = "crosspointe-central";
const baseUrl = "https://central.crosspointe.tv";
const environmentFile = "functions/.env";
const projectEnvironmentFile = `${environmentFile}.${project}`;
const ownedKeys = new Set([
  "CENTRAL_APPROVALS_BASE_URL",
  "CENTRAL_APPROVALS_DELIVERY_MODE",
  "CENTRAL_APPROVALS_ALLOWED_RECIPIENTS",
]);

// Match whole dotenv assignments, including quoted multiline values, so text
// in a provider secret cannot be mistaken for an Approvals assignment.
const assignment = /^[^\S\r\n]*(?:export\s*)?([\w./]+)\s*=[\f\t\v]*(?:\s*'(?:\\[\s\S]|[^\\'])*'|\s*"(?:\\[\s\S]|[^\\"])*"|[^#\r\n]*)?[^\S\r\n]*(?:#[^\r\n]*)?(?:\r\n?|\n|$)/gm;

function dotenvContents(contents) {
  const binary = Buffer.isBuffer(contents);
  const text = binary ? contents.toString("latin1") : contents;
  const signature = binary ? "\xef\xbb\xbf" : "\ufeff";
  const bom = text.startsWith(signature) ? signature : "";
  return {bom, source: text.slice(bom.length)};
}

function approvalsAssignments(source) {
  return [...source.matchAll(assignment)].filter(match => ownedKeys.has(match[1]));
}

export function releaseEnvironment(contents) {
  // Treat the input as bytes so unrelated settings, comments, and line endings
  // survive byte for byte even if the input contains non-UTF-8 text.
  const {bom, source} = dotenvContents(contents);
  const newline = source.match(/\r\n?|\n/)?.[0] || "\n";
  let retained = "";
  let offset = 0;
  for (const match of approvalsAssignments(source)) {
    retained += source.slice(offset, match.index);
    offset = match.index + match[0].length;
  }
  retained += source.slice(offset);
  const lines = [
    `CENTRAL_APPROVALS_BASE_URL=${baseUrl}`,
    "CENTRAL_APPROVALS_DELIVERY_MODE=live",
    "",
  ];
  const separator = retained && !/[\r\n]$/.test(retained) ? newline : "";
  const updated = bom + retained + separator + lines.join(newline);
  return Buffer.isBuffer(contents) ? Buffer.from(updated, "latin1") : updated;
}

async function readEnvironment(root, relativePath, optional = false) {
  const path = join(root, relativePath);
  try {
    const info = await lstat(path);
    if (!info.isFile()) throw new Error(`${relativePath} must be a regular file.`);
    return {contents: await readFile(path), mode: info.mode & 0o7777};
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    if (!optional) throw new Error(`${relativePath} must exist before preparing the release environment.`);
    return null;
  }
}

async function checkProjectEnvironment(root) {
  const override = await readEnvironment(root, projectEnvironmentFile, true);
  if (override && approvalsAssignments(dotenvContents(override.contents).source).length) {
    throw new Error(`Move Approvals settings out of ${projectEnvironmentFile} before preparing the release environment.`);
  }
}

export async function prepareRelease({root, write = false}) {
  await checkProjectEnvironment(root);
  const current = await readEnvironment(root, environmentFile);
  const updated = releaseEnvironment(current.contents);
  const changed = !current.contents.equals(updated) || current.mode !== 0o600;
  const path = join(root, environmentFile);
  if (write && changed) {
    const temporaryDirectory = await mkdtemp(join(dirname(path), ".approvals-env-"));
    try {
      const temporaryFile = join(temporaryDirectory, ".env");
      await writeFile(temporaryFile, updated, {flag: "wx", mode: 0o600});
      await chmod(temporaryFile, 0o600);
      await checkProjectEnvironment(root);
      const latest = await readEnvironment(root, environmentFile);
      if (!latest.contents.equals(current.contents) || latest.mode !== current.mode) {
        throw new Error(`${environmentFile} changed while preparing the release environment. Run the command again.`);
      }
      await rename(temporaryFile, path);
    } finally {
      await rm(temporaryDirectory, {recursive: true, force: true});
    }
  }
  return {project, environmentFile, baseUrl, deliveryMode: "live", changed, localFilesWritten: write && changed};
}

const scriptPath = fileURLToPath(import.meta.url);
const invokedPath = process.argv[1] ? await realpath(process.argv[1]).catch(() => null) : null;
if (invokedPath === scriptPath) {
  try {
    const {values} = parseArgs({options: {write: {type: "boolean", default: false}}});
    const root = resolve(dirname(scriptPath), "..");
    const plan = await prepareRelease({root, write: values.write});
    console.log(JSON.stringify(plan, null, 2));
  } catch (error) {
    console.error(error.code?.startsWith("ERR_PARSE_ARGS_") ? "Usage: node scripts/prepare-approvals-release.mjs [--write]" : error.message);
    process.exitCode = 1;
  }
}
