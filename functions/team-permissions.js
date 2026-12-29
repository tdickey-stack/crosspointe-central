/* eslint-disable require-jsdoc */
import {canEditKeywords} from "./conversations/keyword-access.js";

const levels = ["view", "propose", "edit", "approve", "admin"];
const reviewSectionPages = {
  hubSettings: "hub", hubSunday: "hub", thisSunday: "thisSunday",
  quickLinks: "quickLinks", statusBanner: "statusBanner", events: "events",
  resources: "resources", campaigns: "campaigns", nextSteps: "nextSteps",
  serveNeeds: "serveNeeds", roomRules: "roomRules",
  settingsSunday: "settings", integrations: "integrations",
};
const reviewPageKeys = new Set(Object.values(reviewSectionPages));

export function getAnnualPlannerPageAccess_(pages) {
  for (const key of ["annualPlanner", "planner", "studio", "settings"]) {
    if (pages && Object.hasOwn(pages, key)) {
      return levels.includes(pages[key]) ? pages[key] : "none";
    }
  }
  return "none";
}

export function getPushNotificationsPageAccess_(pages) {
  const value = pages && Object.hasOwn(pages, "pushNotifications") ?
    pages.pushNotifications : pages && pages.settings;
  return value === "admin" ? "admin" : "none";
}

// This freezes the legacy entitlement, not the deployment feature flag. The
// SMS endpoint still checks the feature flag and all current prerequisites.
export function getSmsKeywordsPageAccess_(pages) {
  if (pages && Object.hasOwn(pages, "smsKeywords")) {
    return pages.smsKeywords === "admin" ? "admin" : "none";
  }
  const integrations = pages && Object.hasOwn(pages, "integrations") ?
    pages.integrations : pages && pages.settings;
  return integrations === "admin" && canEditKeywords(pages) ? "admin" : "none";
}

function invalid(message) {
  return Object.assign(new Error(message), {code: "invalid-admin-permissions"});
}

export function accountTypeForWrite_(payload, previous = null) {
  const value = payload.accountType === undefined ?
    previous : payload.accountType;
  if (value === null || value === "") return null;
  if (value === "staff" || value === "volunteer") return value;
  throw invalid("Choose Staff, Volunteer, or Unclassified for this account.");
}

export function reviewSectionsForWrite_(payload, previous = null) {
  const value = payload.reviewSections === undefined ?
    previous : payload.reviewSections;
  if (value === null) return null;
  if (!Array.isArray(value) || value.some((key) => !reviewPageKeys.has(key))) {
    throw invalid("Choose valid content sections for review access.");
  }
  return [...new Set(value)];
}

export function canReviewSection_(reviewSections, section) {
  const key = reviewSectionPages[section];
  if (!Object.hasOwn(reviewSectionPages, section)) return false;
  if (reviewSections === undefined || reviewSections === null) return true;
  return Array.isArray(reviewSections) && reviewSections.includes(key);
}

export function applyStaffPageAccess_(pageAccess, accountType) {
  const result = {...pageAccess};
  if (accountType === "staff") {
    for (const key of ["scoreboard", "reportingFinance"]) {
      if (!levels.includes(result[key])) result[key] = "view";
    }
  }
  return result;
}
