import * as teamPermissions from "../functions/team-permissions.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";

import {getKeywordManagerPageAccess_} from "../functions/conversations/keyword-access.js";
import {
  buildFirstAdminPageAccess_,
  canPublishPreviewWithPermission_,
  createAdminUserManagementError_,
  hasManagedAdminPageAccessKey_,
  normalizeAdminEmail_,
  normalizePreviewPermissionValue_,
} from "../functions/helpers/helpers.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const adminSource = fs.readFileSync(path.join(projectRoot, "public/admin.js"), "utf8");
const backendSource = fs.readFileSync(path.join(projectRoot, "functions/index.js"), "utf8");

function sourceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `Missing source range for ${startMarker}`);
  return source.slice(start, end);
}

function loadManagedAdminAccess() {
  const dependencies = {
    ...teamPermissions,
    canPublishPreviewWithPermission_,
    createAdminUserManagementError_,
    getKeywordManagerPageAccess_,
    hasManagedAdminPageAccessKey_,
    normalizeAdminEmail_,
    normalizePreviewPermissionValue_,
    serializeAdminTimestampForJson_: () => "",
  };
  return new Function(...Object.keys(dependencies), [
    sourceBetween(backendSource, "const MANAGED_ADMIN_PAGE_CONFIGS", "const ADMIN_PERMISSION_LABELS"),
    sourceBetween(backendSource, "const ADMIN_PERMISSION_LABELS", "};") + "};",
    sourceBetween(backendSource, "function normalizeManagedAdminPageAccessForWrite_", "function getSubmittedBaselineItems_"),
    sourceBetween(backendSource, "function buildAdminInvitePermissionSummary_", "function buildCentralAdminInviteUrl_"),
    `return {
      normalize: normalizeManagedAdminPageAccessForWrite_,
      assertActive: assertActiveManagedAdminPageAccess_,
      user: normalizeManagedAdminUserResponse_,
      invite: normalizeManagedAdminInviteResponse_,
      summary: buildAdminInvitePermissionSummary_,
    };`,
  ].join("\n"))(...Object.values(dependencies));
}

test("Super User bootstrap includes Promotion Planner admin access", () => {
  for (const key of ["planner","annualPlanner","pushNotifications","smsKeywords"]) assert.equal(buildFirstAdminPageAccess_()[key], "admin");
});

test("admin permission UI and privileged backend manage Planner explicitly", () => {
  assert.match(adminSource, /route: "\/planner",\s*pageAccessKey: "planner"/);
  assert.match(adminSource, /route: "\/annual-planner",\s*pageAccessKey: "annualPlanner"/);
  assert.match(backendSource, /\{key: "planner", label: "Promotion Planner"\}/);
  assert.match(backendSource, /if \(key === "planner"\)/);
});

test("older Admin forms preserve explicit reporting access and new records default to none", () => {
  const {normalize} = loadManagedAdminAccess();
  const keys = ["reporting", "scoreboard", "reportingFinance"];
  const reportingAccess = (access) => Object.fromEntries(keys.map((key) => [key, access[key]]));
  for (const key of keys) assert.equal(buildFirstAdminPageAccess_()[key], "admin");
  const granted = {reporting: "admin", scoreboard: "edit", reportingFinance: "view"};
  assert.deepEqual(reportingAccess(normalize({}, granted)), granted);
  assert.deepEqual(reportingAccess(normalize({reportingFinance: "none"}, granted)), {...granted, reportingFinance: "none"});
  assert.deepEqual(reportingAccess(normalize({}, {})), {reporting: "none", scoreboard: "none", reportingFinance: "none"});
});

test("new accounts need an explicit Keyword Manager grant, and a Keyword Manager-only grant is valid", () => {
  const {normalize, assertActive} = loadManagedAdminAccess();
  assert.equal(buildFirstAdminPageAccess_().keywordManager, "admin");
  assert.equal(normalize({planner: "admin"}).keywordManager, "none");
  assert.equal(normalize({settings: "admin"}).keywordManager, "none");
  assert.equal(normalize({keywordManager: "owner"}).keywordManager, "none");
  const granted = normalize({keywordManager: "edit"});
  assert.equal(granted.planner, "none");
  assert.equal(granted.integrations, "none");
  assert.doesNotThrow(() => assertActive({pageAccess: granted}));
  assert.throws(() => assertActive({}), {code: "invalid-admin-permissions"});
  assert.throws(() => assertActive({pageAccess: {keywordManager: "bogus"}}), {code: "invalid-admin-permissions"});
});

test("older forms cannot change a record's Keyword Manager access through another permission", () => {
  const {normalize} = loadManagedAdminAccess();
  assert.equal(normalize({planner: "admin"}, {keywordManager: "none"}).keywordManager, "none");
  assert.equal(normalize({planner: "none"}, {keywordManager: "edit"}).keywordManager, "edit");
  assert.equal(normalize({planner: "edit"}, {planner: "none", studio: "admin"}).keywordManager, "none");
  assert.equal(normalize({planner: "none"}, {studio: "view"}).keywordManager, "view");
  assert.equal(normalize({keywordManager: "none"}, {keywordManager: "edit"}).keywordManager, "none");
});

test("Team & Permissions shows both active users and pending invites their effective access", () => {
  const {user, invite, summary} = loadManagedAdminAccess();
  for (const pageAccess of [user, invite].map((normalize) => (
    normalize({id: "test", data: () => ({pageAccess: {studio: "approve"}})}).pageAccess
  ))) {
    assert.equal(pageAccess.keywordManager, "approve");
    assert.equal(summary(pageAccess).find((entry) => entry.key === "keywordManager").permissionLabel, "Editor");
  }
  assert.equal(summary({settings: "propose"}).find((entry) => entry.key === "keywordManager").permissionLabel, "Viewer");
  assert.equal(summary({keywordManager: "none", planner: "admin"}).some((entry) => entry.key === "keywordManager"), false);
});

test("permission saves keep the two planners and keywords independent", () => {
  const {normalize,user,invite} = loadManagedAdminAccess();
  assert.equal(normalize({planner:"edit"}).annualPlanner, "none");
  assert.equal(normalize({planner:"edit"}, {planner:"view"}).annualPlanner, "view");
  assert.equal(normalize({planner:"edit"}, {annualPlanner:"none"}).annualPlanner, "none");
  assert.equal(normalize({planner:"none",annualPlanner:"edit"}).annualPlanner, "edit");
  for (const convert of [user,invite]) {
    const doc = access => ({id:"fixture",data:()=>({pageAccess:access})});
    assert.equal(convert(doc({planner:"edit"})).pageAccess.annualPlanner, "edit");
    assert.equal(convert(doc({planner:"edit",annualPlanner:"none"})).pageAccess.annualPlanner, "none");
  }
});
