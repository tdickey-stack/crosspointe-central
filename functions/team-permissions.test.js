/* eslint-disable require-jsdoc, max-len */
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import * as team from "./team-permissions.js";
import * as helpers from "./helpers/helpers.js";
import {getKeywordManagerPageAccess_} from "./conversations/keyword-access.js";
import {canSetUpSms} from "./conversations/keyword-workflows.js";
import {getAccess} from "./reporting/handler.js";

const source = readFileSync(new URL("./index.js", import.meta.url), "utf8");
function between(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  assert.ok(first !== -1 && last > first);
  return source.slice(first, last);
}
function load(code, dependencies, result) {
  return new Function(...Object.keys(dependencies), `${code}\nreturn ${result};`)(
      ...Object.values(dependencies));
}
const managed = load([
  between("const MANAGED_ADMIN_PAGE_CONFIGS", "const ADMIN_PERMISSION_LABELS"),
  between("const ADMIN_PERMISSION_LABELS", "};") + "};",
  between("function buildAdminInvitePermissionSummary_", "function buildCentralAdminInviteUrl_"),
  between("function normalizeManagedAdminPageAccessForWrite_", "function getSubmittedBaselineItems_"),
].join("\n"), {...helpers, ...team, getKeywordManagerPageAccess_,
  serializeAdminTimestampForJson_: () => ""}, `({
  normalize: normalizeManagedAdminPageAccessForWrite_,
  user: normalizeManagedAdminUserResponse_,
  invite: normalizeManagedAdminInviteResponse_,
  assertActive: assertActiveManagedAdminPageAccess_,
  summary: buildAdminInvitePermissionSummary_,
})`);

test("annual access respects explicit none and exact legacy precedence", () => {
  for (const [pages, expected] of [
    [{annualPlanner: "none", planner: "admin"}, "none"],
    [{annualPlanner: "view", planner: "none"}, "view"],
    [{planner: "none", studio: "admin"}, "none"],
    [{planner: "edit", studio: "admin"}, "edit"],
    [{studio: "view", settings: "admin"}, "view"],
    [{settings: "approve"}, "approve"], [{}, "none"],
  ]) assert.equal(team.getAnnualPlannerPageAccess_(pages), expected);
});

test("normalization freezes annual/push/SMS legacy grants before old forms change fallbacks", () => {
  const previous = {planner: "view", settings: "admin", integrations: "admin"};
  const next = managed.normalize({planner: "admin", settings: "none"}, previous);
  assert.equal(next.annualPlanner, "view");
  assert.equal(next.pushNotifications, "admin");
  assert.equal(next.smsKeywords, "none");
  const denied = managed.normalize({planner: "admin", settings: "admin"}, {
    annualPlanner: "none", pushNotifications: "none", smsKeywords: "none",
  });
  for (const key of ["annualPlanner", "pushNotifications", "smsKeywords"]) {
    assert.equal(denied[key], "none");
    assert.equal(managed.normalize({settings: "admin"})[key], "none");
  }
  const legacy = managed.normalize({planner: "edit", settings: "admin"},
      undefined, {planner: "edit", settings: "admin"});
  assert.equal(legacy.annualPlanner, "edit");
  assert.equal(legacy.pushNotifications, "admin");
  assert.equal(legacy.smsKeywords, "admin");
});

test("list serializers preserve account type, review scope and legacy annual access", () => {
  for (const serialize of [managed.user, managed.invite]) {
    const actual = serialize({id: "test", data: () => ({
      accountType: "staff", reviewSections: [], pageAccess: {planner: "view"},
    })});
    assert.equal(actual.accountType, "staff");
    assert.deepEqual(actual.reviewSections, []);
    assert.equal(actual.pageAccess.annualPlanner, "view");
    assert.equal(actual.pageAccess.scoreboard, "view");
    assert.equal(actual.pageAccess.reportingFinance, "view");
    assert.equal(actual.pageAccess.reporting, "none");
    const legacy = serialize({id: "test", data: () => ({})});
    assert.equal(legacy.accountType, null);
    assert.equal(legacy.reviewSections, null);
    assert.equal(legacy.pageAccess.scoreboard, "none");
  }
});

test("metadata validation preserves omitted fields and distinguishes none from legacy all", () => {
  assert.equal(team.accountTypeForWrite_({}, "volunteer"), "volunteer");
  assert.equal(team.accountTypeForWrite_({}), null);
  assert.equal(team.accountTypeForWrite_({accountType: null}, "staff"), null);
  assert.throws(() => team.accountTypeForWrite_({accountType: "admin"}),
      {code: "invalid-admin-permissions"});
  assert.deepEqual(team.reviewSectionsForWrite_({}, ["events"]), ["events"]);
  assert.deepEqual(team.reviewSectionsForWrite_({reviewSections: []}), []);
  assert.deepEqual(team.reviewSectionsForWrite_({reviewSections: ["hub", "hub"]}), ["hub"]);
  assert.equal(team.reviewSectionsForWrite_({}), null);
  for (const invalid of [false, "events", ["hubSettings"], ["planner"], ["__proto__"]]) {
    assert.throws(() => team.reviewSectionsForWrite_({reviewSections: invalid}),
        {code: "invalid-admin-permissions"});
  }
  for (const section of ["hubSettings", "hubSunday"]) {
    assert.equal(team.canReviewSection_(["hub"], section), true);
    assert.equal(team.canReviewSection_([], section), false);
    assert.equal(team.canReviewSection_(null, section), true);
  }
  assert.equal(team.canReviewSection_(["settings"], "settingsSunday"), true);
  assert.equal(team.canReviewSection_(["settings"], "integrations"), false);
  assert.equal(team.canReviewSection_(["integrations"], "integrations"), true);
  assert.equal(team.canReviewSection_(null, "__proto__"), false);
});

test("staff runtime reads never grant reporting or financial writes", () => {
  for (const accountType of [undefined, "volunteer", "staff"]) {
    const access = getAccess({data: () => ({active: true, accountType,
      pageAccess: {scoreboard: "none", reportingFinance: "none"},
    })}, {email: "staff@example.test"});
    assert.equal(access.scoreboardView, accountType === "staff");
    assert.equal(access.finance, accountType === "staff");
    for (const key of ["reportingView", "edit", "financeEdit", "manage"]) {
      assert.equal(access[key], false);
    }
  }
  const access = getAccess({data: () => ({active: true, accountType: "staff",
    pageAccess: {reporting: "edit", scoreboard: "edit", reportingFinance: "none"},
    scoreboardMinistries: ["Worship"],
  })}, {email: "staff@example.test"});
  assert.equal(access.edit, true);
  assert.equal(access.financeEdit, false);
  assert.deepEqual(access.scoreboardMinistries, ["Worship"]);
  assert.doesNotThrow(() => managed.assertActive({accountType: "staff", pageAccess: {}}));
});

test("SMS explicit grant still requires integrations, editor, and feature gate", () => {
  const pages = {integrations: "admin", keywordManager: "edit"};
  const enabled = {KEYWORD_SMS_CREATION: "true"};
  assert.equal(canSetUpSms(pages, enabled), true);
  assert.equal(canSetUpSms({...pages, smsKeywords: "none"}, enabled), false);
  assert.equal(canSetUpSms({...pages, smsKeywords: "view"}, enabled), false);
  assert.equal(canSetUpSms({...pages, smsKeywords: "admin"}, {}), false);
  assert.equal(canSetUpSms({...pages, smsKeywords: "admin", integrations: "none"}, enabled), false);
  assert.equal(canSetUpSms({...pages, smsKeywords: "admin", keywordManager: "view"}, enabled), false);
});

test("push explicit denial overrides Settings and explicit grant is independent", () => {
  assert.equal(team.getPushNotificationsPageAccess_({settings: "admin"}), "admin");
  assert.equal(team.getPushNotificationsPageAccess_({settings: "admin", pushNotifications: "none"}), "none");
  assert.equal(team.getPushNotificationsPageAccess_({settings: "none", pushNotifications: "admin"}), "admin");
  assert.equal(team.getPushNotificationsPageAccess_({pushNotifications: "edit"}), "none");
});

test("approve and reject enforce the stored request section before side effects", async () => {
  for (const decision of ["approve", "reject"]) {
    for (const reviewSections of [[], ["events"], ["hub"], null]) {
      const effects = [];
      const endpoint = load(between("export const reviewChangeRequest =", "export const shareCampaignInterest =")
          .replace("export const", "const"), {
        ...helpers, ...team,
        onRequest: (options, handler) => handler,
        admin: {auth: () => ({verifyIdToken: async () => ({uid: "reviewer"})})},
        getBearerToken_: () => "token",
        normalizeChangeRequestDecision_: (value) => value,
        verifyChangeRequestReviewerAccess_: async () => ({reviewSections}),
        CENTRAL_ADMIN_CHANGE_REQUESTS_COLLECTION_PATH: "requests",
        firestore: {collection: () => ({doc: () => ({
          get: async () => ({exists: true, data: () => ({
            status: "pending", section: "events", operation: "replace",
          })}), delete: async () => effects.push("delete"),
        })})},
        resolveChangeRequestPayloadForApproval_: async () => ({}),
        normalizePreviewPublishOperation_: (value) => value,
        publishPreviewSectionPayload_: async () => effects.push("publish"),
        clearCentralDataCache_: () => effects.push("cache"),
        writeChangeRequestAuditLog_: async () => effects.push("audit"),
        cleanupReviewedChangeRequests_: async () => effects.push("cleanup"),
      }, "reviewChangeRequest");
      const response = {
        set() {},
        status(value) {
          this.code = value;
          return this;
        },
        json(value) {
          this.body = value;
        },
      };
      await endpoint({method: "POST", headers: {},
        body: {requestId: "id", decision}}, response);
      const allowed = reviewSections === null || reviewSections.includes("events");
      assert.equal(response.code, allowed ? 200 : 403);
      if (!allowed) assert.deepEqual(effects, []);
      else assert.equal(effects.includes("publish"), decision === "approve");
    }
  }
});


test("legacy list and invite responses preserve actual inherited grants, new records do not infer Team Admin", () => {
  const inherited = ["hub", "resources", "nextSteps", "campaigns", "serveNeeds", "thisSunday", "roomRules", "users"];
  for (const serialize of [managed.user, managed.invite]) {
    const legacy = serialize({id: "legacy", data: () => ({pageAccess: {settings: "admin"}})});
    for (const key of inherited) assert.equal(legacy.pageAccess[key], "admin", key);
    assert.equal(legacy.pageAccess.accountType, undefined);
    assert.equal(legacy.pageAccess.reporting, "none");
    assert.equal(legacy.pageAccess.scoreboard, "none");
  }
  const fresh = managed.normalize({settings: "admin"});
  for (const key of inherited) assert.equal(fresh[key], "none", key);
  const explicit = managed.normalize({settings: "admin", planner: "none", studio: "none", bulletin: "none", integrations: "none", users: "none"});
  for (const key of ["planner", "studio", "bulletin", "integrations", "users"]) assert.equal(explicit[key], "none", key);
});

test("old partial updates preserve explicit and inherited grants without following changed Settings", () => {
  const previous = {settings: "view", users: "none", events: "edit", reporting: "edit", obsoleteCustomKey: "view"};
  const next = managed.normalize({settings: "admin", keywordManager: "edit"}, previous);
  assert.equal(next.settings, "admin");
  assert.equal(next.keywordManager, "edit");
  assert.equal(next.users, "none");
  assert.equal(next.events, "edit");
  assert.equal(next.reporting, "edit");
  assert.equal(next.hub, "view");
  assert.equal(next.resources, "view");
  assert.equal(next.studio, "view");
  assert.equal(next.obsoleteCustomKey, "view");
  assert.equal(managed.normalize({events: "none"}, previous).events, "none");
});

test("distinct legacy Sunday access survives list, old-form writes and claims", () => {
  const previous = {settings: "admin", sundaySettings: "view", obsoleteCustomKey: "view"};
  for (const serialize of [managed.user, managed.invite]) {
    const actual = serialize({id: "legacy", data: () => ({pageAccess: previous})}).pageAccess;
    assert.equal(Object.hasOwn(actual, "hub"), false);
    assert.equal(actual.sundaySettings, "view");
    assert.equal(actual.obsoleteCustomKey, "view");
  }
  for (const actual of [managed.normalize({events: "view"}, previous),
    managed.normalize(previous, undefined, previous)]) {
    assert.equal(Object.hasOwn(actual, "hub"), false);
    assert.equal(actual.sundaySettings, "view");
  }
  const denied = {...previous, sundaySettings: "none"};
  for (const serialize of [managed.user, managed.invite]) {
    const row = serialize({id: "legacy", data: () => ({pageAccess: denied})});
    const saved = managed.normalize(row.pageAccess, denied);
    assert.equal(Object.hasOwn(saved, "hub"), false);
    assert.equal(saved.sundaySettings, "none");
  }
  assert.equal(managed.normalize({hub: "none"}, previous).hub, "none");
  assert.equal(managed.normalize({hub: "edit"}, previous).hub, "edit");
  assert.equal(managed.normalize({}, {settings: "admin", sundaySettings: "admin"}).hub, "admin");
});


test("invitation summaries use app roles and distinct responsibilities without internal duplicates", () => {
  const summary = managed.summary({
    hub: "propose", events: "admin", bulletin: "edit", embeds: "edit",
    studio: "admin", planner: "approve", annualPlanner: "view", keywordManager: "edit",
    approvals: "edit", reporting: "edit", scoreboard: "edit", reportingFinance: "admin",
    wayfinder: "admin", settings: "admin", integrations: "admin", users: "admin",
    roles: "admin", pushNotifications: "admin", smsKeywords: "admin", changeRequests: "approve",
  }, {scoreboardMinistries: ["Worship"], reviewSections: ["events"]});
  const byKey = Object.fromEntries(summary.map((row) => [row.key, row]));
  for (const [key, role] of Object.entries({hub: "Contributor", events: "Publisher", bulletin: "Editor",
    embeds: "Publisher", studio: "Library Manager", planner: "Editor", annualPlanner: "Viewer",
    keywordManager: "Editor", approvals: "Sender", reporting: "Reporter", scoreboard: "Ministry Editor",
    wayfinder: "Manager", settings: "Manager", users: "Admin", pushNotifications: "Admin",
    smsKeywords: "Admin", changeRequests: "Reviewer", externalBriefs: "Enabled"})) {
    assert.equal(byKey[key].permissionLabel, role, key);
  }
  assert.equal(byKey.roles, undefined);
  assert.equal(byKey.reportingFinance, undefined);
  assert.equal(managed.summary({changeRequests: "approve"}, {reviewSections: []})[0].permissionLabel, "Viewer");
  assert.equal(managed.summary({scoreboard: "edit"})[0].permissionLabel, "Viewer");
  assert.equal(managed.summary({keywordManager: "view", integrations: "admin", smsKeywords: "admin"})
      .some((row) => row.key === "smsKeywords"), false);
});

test("first admin bootstrap explicitly grants independent annual, push and SMS access", () => {
  const first = helpers.buildFirstAdminPageAccess_();
  for (const key of ["annualPlanner", "pushNotifications", "smsKeywords"]) assert.equal(first[key], "admin");
});
