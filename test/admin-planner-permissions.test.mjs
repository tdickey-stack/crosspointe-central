import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";

import {buildFirstAdminPageAccess_} from "../functions/helpers/helpers.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Super User bootstrap includes Promotion Planner admin access", () => {
  assert.equal(buildFirstAdminPageAccess_().planner, "admin");
});

test("admin permission UI and privileged backend manage Planner explicitly", () => {
  const adminSource = fs.readFileSync(path.join(projectRoot, "public/admin.js"), "utf8");
  const backendSource = fs.readFileSync(path.join(projectRoot, "functions/index.js"), "utf8");

  assert.match(adminSource, /\{key: "planner", label: "Promotion Planner"\}/);
  assert.match(adminSource, /keys: \["studio", "planner", "approvals"\]/);
  assert.match(backendSource, /\{key: "planner", label: "Promotion Planner"\}/);
  assert.match(backendSource, /if \(key === "planner"\)/);
});

test("older Admin forms preserve explicit reporting access and new records default to none", () => {
  const source = fs.readFileSync(path.join(projectRoot, "functions/index.js"), "utf8");
  const start = source.indexOf("function normalizeManagedAdminPageAccessForWrite_(");
  const end = source.indexOf("function hasAnyManagedAdminPageAccess_", start);
  assert.ok(start >= 0 && end > start);
  const keys = ["reporting", "scoreboard", "reportingFinance"];
  const normalize = new Function("MANAGED_ADMIN_PAGE_KEYS", "normalizePreviewPermissionValue_",
      "return " + source.slice(start, end))(keys, (value) => value ?? "none");
  for (const key of keys) assert.equal(buildFirstAdminPageAccess_()[key], "admin");
  const granted = {reporting: "admin", scoreboard: "edit", reportingFinance: "view"};
  assert.deepEqual(normalize({}, granted), granted);
  assert.deepEqual(normalize({reportingFinance: "none"}, granted), {...granted, reportingFinance: "none"});
  assert.deepEqual(normalize({}, {}), {reporting: "none", scoreboard: "none", reportingFinance: "none"});
});
