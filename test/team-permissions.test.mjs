import test from "node:test";
import assert from "node:assert/strict";
import team from "../public/central-team.js";
import {getAccess} from "../functions/reporting/handler.js";
import {getKeywordManagerPageAccess_} from "../functions/conversations/keyword-access.js";
import {getAnnualPlannerPageAccess_} from "../functions/team-permissions.js";
import {profiles} from "../scripts/permissions-rehearsal/profiles.mjs";

const {member, payload, role, assign, changes, setAccount} = team;

test("an unedited profile keeps all effective grants, including legacy fallbacks", () => {
  for (const original of profiles) {
    const draft = member(original);
    const saved = payload(draft).pageAccess;
    for (const [key, value] of Object.entries(original.pageAccess)) {
      if (Object.hasOwn(saved, key)) assert.equal(saved[key], value, key);
    }
    assert.equal(saved.annualPlanner, getAnnualPlannerPageAccess_(original.pageAccess));
    assert.equal(saved.keywordManager, getKeywordManagerPageAccess_(original.pageAccess));
    assert.equal(draft.accountType, null);
    assert.deepEqual(changes(member(original), draft), []);
  }
});

test("assigning a single app to a new volunteer grants no other app", () => {
  for (const [app, key] of [
    ["planner", "planner"],
    ["annual", "annualPlanner"],
    ["keyword", "keywordManager"],
  ]) {
    const draft = member({accountType: "volunteer"});
    assign(draft, app, "Editor");
    const grants = payload(draft).pageAccess;
    assert.deepEqual(
      Object.entries(grants).filter(([, v]) => v !== "none"),
      [[key, "edit"]],
    );
    assert.deepEqual(team.grants(draft), [app]);
  }
});

test("two old creative profiles become promotion-only without granting external email or reporting", () => {
  for (const id of ["external", "internal"]) {
    const draft = member(profiles.find((row) => row.uid === id));
    setAccount(draft, "volunteer");
    for (const key of ["studio", "annual", "keyword"]) assign(draft, key, "");
    assert.deepEqual(team.grants(draft), ["planner"]);
    assert.deepEqual(team.responsibilities(draft), []);
    assert.equal(draft.pageAccess.planner, "edit");
    assert.equal(getAccess({data: () => draft}, draft).view, false);
  }
});

test("legacy propose maps by actual capability without turning keyword viewing into editing", () => {
  const mixed = member(profiles.find((row) => row.uid === "mixed"));
  assert.deepEqual(
    ["planner", "annual", "keyword", "print", "embeds", "content"].map((k) => role(mixed, k)),
    ["Editor", "Editor", "Viewer", "Viewer", "Viewer", "Contributor"],
  );
  const copy = structuredClone(mixed);
  assign(copy, "planner", "Editor");
  assign(copy, "annual", "Editor");
  assert.deepEqual(payload(copy), payload(mixed));
  assert.ok(team.responsibilities(copy).includes("Read change inbox"));
});

test("section scopes stay narrow and mixed roles require a deliberate edit", () => {
  const person = member({pageAccess: {serveNeeds: "propose", statusBanner: "edit"}});
  assert.equal(role(person, "content"), "Custom");
  const draft = structuredClone(person);
  assign(draft, "content", "Contributor", ["serveNeeds"]);
  assert.equal(draft.pageAccess.statusBanner, "none");
  assert.equal(draft.pageAccess.nextSteps, "none");
  assert.match(changes(person, draft)[0][1], /Status Banner/);
  assert.equal(changes(person, draft)[0][2], "Contributor · Serve Needs");
});

test("staff get a view floor only, ministry editing remains scoped and can be removed", () => {
  const draft = member({active: true});
  setAccount(draft, "staff");
  const get = () => getAccess({data: () => draft}, draft);
  assert.equal(get().finance, true);
  assert.equal(get().financeEdit, false);
  assert.equal(get().reportingView, false);
  assert.throws(() => assign(draft, "scoreboard", ""), /Staff/);
  assign(draft, "scoreboard", "Ministry Editor", ["Kids"]);
  assert.deepEqual(get().scoreboardMinistries, ["Kids"]);
  assign(draft, "scoreboard", "Viewer");
  assert.equal(get().scoreboardMinistries, undefined);
  setAccount(draft, "volunteer");
  assert.equal(get().view, false);
  assert.equal(get().finance, false);
});

test("reapplying an unchanged role never widens legacy giving access", () => {
  const draft = member({pageAccess: {reporting: "edit", reportingFinance: "none", scoreboard: "view"}});
  const before = structuredClone(draft);
  assign(draft, "reporting", "Reporter");
  assign(draft, "scoreboard", "Viewer");
  assert.deepEqual(draft, before);
});

test("split legacy homepage and Sunday levels survive unrelated edits", () => {
  const denied = member({pageAccess: {settings: "admin", sundaySettings: "none"}});
  assign(denied, "annual", "Viewer");
  assert.equal(payload(denied).pageAccess.sundaySettings, "none");
  assert.equal(Object.hasOwn(payload(denied).pageAccess, "hub"), false);
  const draft = member({pageAccess: {settings: "admin", sundaySettings: "view"}});
  assign(draft, "annual", "Viewer");
  const saved = payload(draft).pageAccess;
  assert.equal(saved.sundaySettings, "view");
  assert.equal(Object.hasOwn(saved, "hub"), false);
  assert.equal(saved.users, "admin");
  assert.equal(saved.annualPlanner, "view");
});

test("unchecking the independent planners does not revoke other creative tools", () => {
  const draft = member({pageAccess: {planner: "approve", studio: "edit"}});
  assign(draft, "planner", "");
  assert.equal(role(draft, "annual"), "Editor");
  assert.equal(role(draft, "keyword"), "Editor");
  assert.ok(!team.responsibilities(draft).includes("Send external briefs"));
  assign(draft, "annual", "");
  assert.equal(role(draft, "studio"), "Designer");
});

test("an empty reviewer scope describes a read-only inbox", () => {
  const draft = member({pageAccess: {changeRequests: "approve"}, reviewSections: []});
  assert.deepEqual(team.responsibilities(draft), ["Read change inbox"]);
  assert.deepEqual(payload(draft).reviewSections, []);
});
