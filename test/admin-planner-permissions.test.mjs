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
  assert.equal(buildFirstAdminPageAccess_().planner, "admin");
});

test("admin permission UI and privileged backend manage Planner explicitly", () => {
  assert.match(adminSource, /\{key: "planner", label: "Promotion Planner"\}/);
  assert.match(adminSource, /keys: \["studio", "planner", "keywordManager", "approvals"\]/);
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
    assert.equal(summary(pageAccess).find((entry) => entry.key === "keywordManager").permissionLabel, "Edit & Publish");
  }
  assert.equal(summary({settings: "propose"}).find((entry) => entry.key === "keywordManager").permissionLabel, "View Only");
  assert.equal(summary({keywordManager: "none", planner: "admin"}).some((entry) => entry.key === "keywordManager"), false);
});

test("Customize access updates the indicator and saves a keyword-only draft", () => {
  const status = {classList:{toggle(key,value) { status[key] = value; }}};
  const app = {querySelector:() => status, querySelectorAll:() => []};
  // Exercise the actual Admin closure without starting Firebase or sending mail.
  const api = new Function("app", "window", adminSource.replace("if (!isAdminRoute_()) {", `
    appEl = app;
    window.team = {
      state: adminState, sync: syncAdminUserPermissionPresetState_,
      payload: buildAdminUserPayload_, preset: createAdminUserPresetPageAccess_,
      render: () => renderAdminUserPermissionGroup_(ADMIN_USER_PERMISSION_GROUPS.find(
        group => group.keys.includes("keywordManager"))),
    };
    return;
    if (!isAdminRoute_()) {
  `) + "\nreturn window.team;")(app, {location:new URL("https://example.org/admin/settings/team")});
  api.state.adminUsersEditorOpen = true;
  api.sync();
  assert.equal(status.textContent, "Choose access");
  api.state.adminUsersDraft.pageAccess.keywordManager = "edit";
  api.sync();
  assert.equal(status.textContent, "Custom access");
  assert.equal(status["is-live"], true);
  const active = Object.entries(api.payload().pageAccess).filter(([, value]) => value !== "none");
  assert.deepEqual(active, [["keywordManager","edit"]]);
  for (const [preset, level] of [["viewer","view"],["contributor","view"],["publisher","edit"],["administrator","edit"]]) {
    api.state.adminUsersDraft.pageAccess = api.preset(preset);
    api.sync();
    assert.ok(status.hidden);
    const html = api.render().split('data-admin-field="admin-user.pageAccess.keywordManager"')[1].split("</select>")[0];
    assert.ok(html.includes('value="' + level + '" selected'));
  }
});
