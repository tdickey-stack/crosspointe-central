import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {createCentralEmbedError} from "../../functions/embeds/errors.js";
import {createAdminUserManagementError_, createChangeRequestError_,
  canSubmitChangeRequestWithPermission_, canReviewChangeRequestsWithPermission_,
  canPublishPreviewWithPermission_, getBearerToken_, getChangeRequestErrorMessage_,
  getChangeRequestStatusCode_, hasManagedAdminPageAccessKey_, normalizeAdminEmail_,
  normalizeChangeRequestDecision_, normalizePreviewPermissionValue_,
  normalizePreviewPublishOperation_} from "../../functions/helpers/helpers.js";
import {getKeywordManagerPageAccess_} from "../../functions/conversations/keyword-access.js";
import {createPrintModeError} from "../../functions/print-mode/errors.js";
import {looksLikeEmailAddress_} from "../../functions/helpers/helpers.js";
import * as permissions from "../../functions/team-permissions.js";
import {workspacePermission} from "../../src/shared/workspace-access.mjs";

const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
export const currentRules = read("firestore.rules");
export const baselineRules = execFileSync("git", ["show", "d4b48a6:firestore.rules"], {
  cwd: new URL("../../", import.meta.url),
  encoding: "utf8",
});

// As in test/admin-planner-permissions.test.mjs, exercise the source functions
// without initializing the deployed functions, hosted UI, or mail providers.
function range(text, start, end) {
  const i = text.indexOf(start);
  const j = text.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, "Missing function range " + start);
  return text.slice(i, j);
}
function extract(text, name, deps = {}) {
  return new Function(...Object.keys(deps), text + "\nreturn " + name)(...Object.values(deps));
}
const backend = read("functions/index.js");
export const emailPolicy = extract(
    range(backend, "const CENTRAL_ALLOWED_ADMIN_EMAIL_DOMAINS", "const CENTRAL_ADMIN_ROOT_DOC_PATH"),
    "({CENTRAL_ALLOWED_ADMIN_EMAIL_DOMAINS, CENTRAL_ALLOWED_ADMIN_EMAILS})");
const print = read("functions/print-mode/function.js");
export const printAccess = extract(
    range(print, "async function verifyPrintModeAccess_", "async function writePrintModeAuditLog_") +
    range(print, "function getAdminUserDocPath_", "function isTruthyValue_"),
    "verifyPrintModeAccess_", {createPrintModeError, ADMIN_USERS_COLLECTION_PATH: "centralAdmin/root/users"});

const embeds = read("functions/embeds/function.js");
export const embedAccess = extract(
    range(embeds, "async function verifyAdminAccess_", "async function loadAdminEmbeds_") +
    range(embeds, "function getBearerToken_", "function isTruthy_"),
    "verifyAdminAccess_", {createCentralEmbedError, ADMIN_USERS_COLLECTION_PATH: "centralAdmin/root/users"});

export function apiChecks(firestore, auth, reviewAudit) {
  const reviewEndpoint = range(backend, "export const reviewChangeRequest", "export const shareCampaignInterest")
    .replace("export const", "const");
  return extract(range(backend, "async function verifyChangeRequestSubmitterAccess_", "function scoreboardMinistriesForWrite_") +
    range(backend, "function getCentralAdminUserDocPath_", "function getCentralAdminInviteDocPath_") +
    range(backend, "function isAllowedCentralAdminEmail_", "\n}") + "\n}\n" + reviewEndpoint,
  `({brief: verifyPlannerBriefSenderAccess_, push: verifyPushNotificationSender_,
    team: verifyAdminUserManagerAccess_, reviewEndpoint: reviewChangeRequest,
    review: verifyChangeRequestReviewerAccess_, submit: verifyChangeRequestSubmitterAccess_})`, {
    ...permissions,
    admin: {auth: () => auth},
    canSubmitChangeRequestWithPermission_, canReviewChangeRequestsWithPermission_,
    createChangeRequestError_, createAdminUserManagementError_, getBearerToken_,
    firestore, hasManagedAdminPageAccessKey_, normalizePreviewPermissionValue_, normalizeAdminEmail_,
    getChangeRequestErrorMessage_, getChangeRequestStatusCode_, normalizeChangeRequestDecision_,
    normalizePreviewPublishOperation_,
    onRequest: (_options, handler) => handler,
    writeChangeRequestAuditLog_: entry => reviewAudit.push(entry),
    cleanupReviewedChangeRequests_: () => {},
    CENTRAL_ADMIN_USERS_COLLECTION_PATH: "centralAdmin/root/users",
    CENTRAL_ADMIN_CHANGE_REQUESTS_COLLECTION_PATH: "centralAdmin/root/changeRequests",
    ...emailPolicy,
  });
}

export const managedAccess = extract(
    range(backend, "const MANAGED_ADMIN_PAGE_CONFIGS", "const ADMIN_PERMISSION_LABELS") +
    range(backend, "function normalizeManagedAdminPageAccessForWrite_", "function getSubmittedBaselineItems_"),
    `({normalize: normalizeManagedAdminPageAccessForWrite_,
      user: normalizeManagedAdminUserResponse_, invite: normalizeManagedAdminInviteResponse_})`, {
      ...permissions,
      hasManagedAdminPageAccessKey_, normalizePreviewPermissionValue_, getKeywordManagerPageAccess_,
      normalizeAdminEmail_, serializeAdminTimestampForJson_: () => "",
    });

// Exercise the actual existing-user update path. Omit the invitation sender
// entirely so even an unexpected branch cannot dispatch an email.
export function updateUser(firestore, auth, FieldValue) {
  return extract(
      range(backend, "const MANAGED_ADMIN_PAGE_CONFIGS", "const ADMIN_PERMISSION_LABELS") +
      range(backend, "function scoreboardMinistriesForWrite_", "async function upsertPendingAdminInvite_") +
      range(backend, "async function resolveAdminUserAuthRecord_", "function getSubmittedBaselineItems_") +
      range(backend, "function getCentralAdminUserDocPath_", "function getCentralAdminInviteDocPath_") +
      range(backend, "function isAllowedCentralAdminEmail_", "\n}") + "\n}",
      "upsertAdminUserRecord_", {
        ...permissions, firestore, admin: {auth: () => auth, firestore: {FieldValue}},
        looksLikeEmailAddress_, normalizeAdminEmail_, createAdminUserManagementError_,
        hasManagedAdminPageAccessKey_, normalizePreviewPermissionValue_, getKeywordManagerPageAccess_,
        CENTRAL_ADMIN_USERS_COLLECTION_PATH: "centralAdmin/root/users",
        CENTRAL_ADMIN_INVITES_COLLECTION_PATH: "centralAdmin/root/invites",
        ...emailPolicy,
      });
}

export function adminAccess() {
  const source = read("public/admin.js");
  const start = "if (!isAdminRoute_()) {";
  assert.equal(source.split(start).length, 2, "Expected one Admin initialization guard");
  // Expose the real navigation and permission checks before browser startup.
  const src = source.replace(start, `
    window.inspect = function (data) {
      adminState.userDocData = data;
      adminState.userDocExists = true;
      return {
        pages: getVisibleAdminPages_().map(p => p.id),
        reviewer: canReviewChangeRequests_(),
        keyword: getPageAccessLevel_("keywordManager"),
        publish: key => isDirectPublishPermission_(getPageAccessLevel_(key)),
        submit: key => isSubmitForApprovalPermission_(getPageAccessLevel_(key))
      };
    };
    return;
    if (!isAdminRoute_()) {`);
  return new Function("window", src + "\nreturn window.inspect;")({
    location: new URL("https://example.test/admin"),
  });
}

assert.match(read("src/planner/main.jsx"), /workspacePermission\(userData\?\.pageAccess, "planner"\)/);
assert.match(read("src/annual-planner/main.jsx"), /workspacePermission\(data\?\.pageAccess, "annualPlanner"\)/);
export const promotion = data => workspacePermission(data.pageAccess, "planner");
export const annual = data => workspacePermission(data.pageAccess, "annualPlanner");
export {canPublishPreviewWithPermission_};
