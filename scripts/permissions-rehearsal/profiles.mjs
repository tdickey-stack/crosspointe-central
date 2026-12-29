// Synthetic permission patterns only. The labels are test cases, never account selectors.
const keys = ("hub bulletin embeds studio planner settings integrations wayfinder thisSunday " +
  "quickLinks statusBanner resources campaigns nextSteps serveNeeds events roomRules " +
  "changeRequests users roles").split(" ");
const defaults = level => Object.fromEntries(keys.map(key => [key, level]));
const designer = {studio: "edit", planner: "edit"};
const creative = {...designer, wayfinder: "view", serveNeeds: "propose"};
const reader = {planner: "view", wayfinder: "view"};
const reports = {reporting: "admin", scoreboard: "admin", reportingFinance: "admin"};
const access = {
  creative: {...creative, keywordManager: "edit", approvals: "admin",
    reporting: "none", scoreboard: "none", reportingFinance: "none"},
  print: {...creative, bulletin: "edit", events: "propose"},
  metrics: {...creative, ...reports, statusBanner: "propose", approvals: "none"},
  external: designer,
  owner: {...defaults("admin"), ...reports, approvals: "admin",
    sundaySettings: "admin", whatsNew: "admin", today: "admin", setlist: "admin"},
  design: {...creative, planner: "view", events: "propose"},
  reader,
  mixed: {...defaults("propose"), users: "none", roles: "none",
    changeRequests: "view", studio: "edit", wayfinder: "view"},
  sunday: {...reader, thisSunday: "propose", serveNeeds: "propose"},
  internal: designer,
};

export const volunteers = new Set(["external", "internal"]);
export const managers = new Set(["metrics", "owner"]);
export const profiles = Object.entries(access).map(([id, overrides]) => ({
  uid: id, email: "emulator-fixture-" + id + (id === "external" ? "@guest.test" : "@crosspointe.tv"),
  active: true, pageAccess: {...defaults("none"), ...overrides},
}));

// These are test documents, including raw Staff rows without materialized
// Scoreboard and stewardship minimums so the runtime checks exercise them.
export function candidate(profile) {
  const p = {...profile.pageAccess};
  if (volunteers.has(profile.uid)) {
    return {...profile, accountType: "volunteer", pageAccess: {...defaults("none"), planner: "edit",
      annualPlanner: "none", keywordManager: "none", approvals: "none",
      reporting: "none", scoreboard: "none", reportingFinance: "none"}};
  }
  p.annualPlanner ??= p.planner;
  p.keywordManager ??= p.planner;
  return {...profile, accountType: "staff", pageAccess: p};
}
