import {getKeywordManagerPageAccess_} from "../../functions/conversations/keyword-access.js";
import {canOpenCentralAdmin, workspacePermission} from "../shared/workspace-access.mjs";

// These are Central's staff routes. Each destination still enforces its own
// permissions. Never build a URL from a user's profile.
const groups = [
  ["Workspaces", [
    ["Central home", "/"],
    ["Admin", "/admin"],
    ["Studio", "/studio", "studio"],
    ["Promotion Planner", "/planner", "planner"],
    ["Annual Planner", "/annual-planner", "annualPlanner"],
    ["Approvals", "/approvals", "approvals"],
    ["Embeds", "/embeds", "embeds"],
    ["Reporting", "/reporting", "reporting"],
    ["Scoreboard", "/scoreboard", "scoreboard"],
    ["Domino Calendar", "/domino"],
  ]],
  ["Content", [
    ["Homepage", "/admin/hub", "hub"],
    ["Home highlights", "/admin/home-promotions", "hub"],
    ["Quick Links", "/admin/quick-links", "quickLinks"],
    ["Status Banner", "/admin/status-banner", "statusBanner"],
    ["Sunday", "/admin/sunday", "thisSunday"],
    ["Events", "/admin/events", "events"],
    ["Devotionals", "/admin/devotionals", "keywordManager"],
    ["Print Mode", "/admin/bulletin", "bulletin"],
    ["Serve Needs", "/admin/serve-needs", "serveNeeds"],
    ["Resources", "/admin/resources", "resources"],
    ["Campaigns", "/admin/campaigns", "campaigns"],
    ["Next Steps", "/admin/next-steps", "nextSteps"],
  ]],
  ["Administration", [
    ["Team & Permissions", "/admin/settings/team", "users"],
    ["Settings", "/admin/settings", "settings"],
    ["Sunday Mode", "/admin/settings/sunday-mode", "settings"],
    ["Livestream Settings", "/admin/settings/livestream", "settings"],
    ["Rooms", "/admin/settings/rooms", "roomRules"],
    ["Change Requests", "/admin/change-requests", "changeRequests"],
    ["Integrations", "/admin/integrations", "integrations"],
    ["Wayfinder", "/admin/wayfinder", "wayfinder"],
    ["Notifications", "/admin/notifications"],
  ]],
];

const settingsFallback = new Set(["hub","studio","bulletin","embeds","resources",
  "nextSteps","campaigns","serveNeeds","thisSunday","roomRules","integrations","users"]);

function level(pages, key) {
  if (!Object.hasOwn(pages, key) && settingsFallback.has(key)) {
    return workspacePermission(pages, "settings");
  }
  return workspacePermission(pages, key);
}

export function centralNavigation(profile, user) {
  const pages = profile?.pageAccess || {};
  function visible([, href, key]) {
    if (href === "/") return true;
    if (profile?.active !== true) return false;
    if (href === "/admin" || href === "/admin/notifications") {
      return canOpenCentralAdmin(user, profile);
    }
    if (!key || key === "scoreboard" && profile.accountType === "staff") return true;
    if (key === "keywordManager") return canOpenCentralAdmin(user, profile) && getKeywordManagerPageAccess_(pages) !== "none";
    const permission = level(pages, key);
    if (key === "users" || key === "wayfinder") return permission === "admin";
    return ["view","propose","edit","approve","admin"].includes(permission);
  }
  return groups.map(([title, links]) => ({title, links:links.filter(visible)}))
    .filter(group => group.links.length);
}
