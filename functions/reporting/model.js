/* eslint-disable require-jsdoc */

import {
  CREATIVE_METRICS,
  deriveCreativeObservations,
  isCreativeEngagementMetric,
  isCreativeMetricId,
  isCreativeNetMetric,
} from "./creative-model.js";

export {CREATIVE_BOARD} from "./creative-model.js";
export const WHOLE_CHURCH_BOARD = "Whole Church";
export const GROUPS_BOARD = "Groups";
export const STEWARDSHIP_BOARD = "Stewardship";
export const MAX_SAVE_ENTRIES = 200;

const legacyFinanceBoard = "Finance";
const legacyWeeklyOffering = "Weekly Offering";
const weeklyGiving = "Weekly Giving";
const worship = "Worship";
const children = "Children’s Ministry";
export const STUDENTS_BOARD = "Students";
const studentSessions = [
  {id: "students-sunday", weekday: 0, day: "Sunday",
    event: "CSM Sunday Morning"},
  {id: "students-wednesday", weekday: 3, day: "Wednesday",
    event: "CSM Wednesday Night"},
];
export const studentDays = new Map(studentSessions.flatMap(({id, weekday}) =>
  [[id, weekday], [id + "-volunteers", weekday]]));
export const volunteerAttendance = new Map([
  ["children-volunteers", "children-check-ins"],
  ...studentSessions.map(({id}) => [id + "-volunteers", id]),
]);
const baptisms = "Baptisms";

// Roster figures are dated snapshots. Meeting attendance counts recorded visits
// during a Sunday–Saturday week and may be updated as leaders submit reports.
function groupMetric(id, name, description, options = {}) {
  return {id, name, description, ministry: GROUPS_BOARD, cadence: "monthly",
    unit: "count", featured: false, boards: [GROUPS_BOARD], ...options};
}

const groupMetrics = [
  groupMetric("group-members", "Unique Group Members",
      "People on the active reporting groups’ rosters, including leaders. " +
      "Each person counts once across those groups.",
      {featured: true, boards: [WHOLE_CHURCH_BOARD, GROUPS_BOARD]}),
  groupMetric("group-new-members", "New Group Members",
      "First observed on a reporting roster since the previous snapshot. " +
      "The baseline includes available archived rosters. Previously seen " +
      "people, transfers and additional memberships are excluded.",
      {featured: true, cadence: "weekly"}),
  groupMetric("group-attendance", "Group Meeting Attendance",
      "Recorded visits at group meetings during the displayed week. " +
      "Attending two meetings counts as two visits.",
      {cadence: "weekly", featured: true}),
  groupMetric("groups-active", "Active Groups",
      "Active groups in CrossPointe’s reporting scope.",
      {featured: true}),
  groupMetric("group-memberships", "Group Memberships",
      "Roster places across active groups. One person can hold " +
      "multiple memberships."),
  groupMetric("groups-meetings-reported", "Meetings With Attendance Records",
      "Meetings with individual attendance records or an explicit " +
      "visitor tally.",
      {cadence: "weekly"}),
  groupMetric("groups-meetings-eligible", "Eligible Group Meetings",
      "Non-canceled meetings held through the report date in the " +
      "reporting week.",
      {cadence: "weekly"}),
  groupMetric("groups-worship-ratio", "Group Roster vs. Average Worship",
      "Unique group members as a percentage of the year-to-date " +
      "average combined Sunday worship attendance through the roster " +
      "date.",
      {unit: "percent", derived: true}),
  groupMetric("groups-type-small", "Small Groups",
      "Active groups in the Small Groups category."),
  groupMetric("groups-type-campus", "Campus Studies",
      "Active groups in the Campus Studies category."),
  groupMetric("groups-type-community", "Community Groups",
      "Active groups in the Community Groups category."),
  groupMetric("groups-type-support", "Support Groups",
      "Active groups in the Support Groups category."),
  groupMetric("groups-type-unique", "Unique Groups",
      "Active groups in Planning Center’s Unique Groups category."),
  groupMetric("groups-small-members", "Unique Small Group Members",
      "People on active Small Groups rosters, counted once within " +
      "that category. Includes leaders."),
  groupMetric("groups-small-memberships", "Small Group Memberships",
      "Roster places within the Small Groups category, including leaders."),
  groupMetric("groups-small-attendees-90d", "Small Group Attendees (90 Days)",
      "Distinct named people marked present in the Small Groups category " +
      "over the past 90 days. Anonymous visitors count only in visits."),
  groupMetric("groups-small-visits-90d", "Small Group Visits (90 Days)",
      "Recorded visits in the Small Groups category over the past 90 " +
      "days, including reported visitors."),
  groupMetric("groups-active-adults-90d", "Active Adults in Pointe Groups",
      "Adults counted once across eligible groups over 90 days. Use " +
      "attendance where recorded, otherwise the group’s adult roster. " +
      "Exclude children, youth, Pastor’s Study, Men’s Whetstone and " +
      "Ladies Connect."),
];

export const BUILTIN_METRICS = [
  {id: "first-service", name: "First Service Attendance", ministry: worship,
    cadence: "weekly", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, worship]},
  {id: "second-service", name: "Second Service Attendance", ministry: worship,
    cadence: "weekly", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, worship]},
  ...groupMetrics,
  {id: "children", name: "Children’s Ministry Attendance", ministry: children,
    cadence: "weekly", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, children]},
  {id: "children-check-ins", name: "Children’s Ministry Check-Ins",
    description: "Regular and guest check-ins in Kingdom Kids child rooms " +
      "across Sunday services. Volunteer check-ins are excluded.",
    ministry: children, cadence: "weekly", unit: "count", featured: true,
    boards: [children]},
  {id: "children-volunteers", name: "Children’s Volunteer Check-Ins",
    description: "Includes Kingdom Kids leaders, assistants and anyone " +
      "checked in as a volunteer. Each service counts separately.",
    ministry: children, cadence: "weekly", unit: "count", featured: true,
    boards: [children]},
  ...studentSessions.flatMap(({id, day, event}) => {
    const measure = {ministry: STUDENTS_BOARD, cadence: "weekly",
      unit: "count", featured: true, boards: [STUDENTS_BOARD]};
    return [
      {...measure, id, name: day + " Student Check-Ins",
        description: "Regular and guest check-ins at " + event +
          ". Volunteer check-ins are excluded."},
      {...measure, id: id + "-volunteers", name: day + " Volunteer Check-Ins",
        description: "Volunteer check-ins at " + event +
          ". Each session counts separately."},
    ];
  }),
  {id: "combined-worship", name: "Combined Worship Attendance",
    ministry: worship, cadence: "weekly", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, worship], derived: true},
  {id: "total-sunday", name: "Total Sunday Attendance", ministry: worship,
    cadence: "weekly", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, worship], derived: true},
  // Historical single-service reports can supply an aggregate without assigning
  // a made-up zero to the service that did not meet.
  {id: "archived-worship", name: "Reported worship total (historical)",
    ministry: "Historical attendance", cadence: "weekly", unit: "count",
    featured: false, boards: []},
  {id: "archived-sunday", name: "Reported Sunday total (historical)",
    ministry: "Historical attendance", cadence: "weekly", unit: "count",
    featured: false, boards: []},
  {id: "offering", name: weeklyGiving, ministry: STEWARDSHIP_BOARD,
    cadence: "weekly", unit: "currency", featured: true,
    boards: [WHOLE_CHURCH_BOARD, STEWARDSHIP_BOARD]},
  {id: "active-donors", name: "Active Giving Units",
    ministry: STEWARDSHIP_BOARD,
    description: "Distinct giving units with a completed, positive gift in " +
      "the 90 days ending on this date. Exclude anonymous and fully " +
      "refunded gifts. Count joint donors once.",
    cadence: "monthly", unit: "count", featured: true,
    boards: [STEWARDSHIP_BOARD]},
  {id: "offering-ytd", name: "Offering YTD", ministry: STEWARDSHIP_BOARD,
    cadence: "weekly", unit: "currency", featured: true,
    boards: [WHOLE_CHURCH_BOARD, STEWARDSHIP_BOARD]},
  {id: "budget-ytd", name: "Budget YTD", ministry: STEWARDSHIP_BOARD,
    cadence: "weekly", unit: "currency", featured: true,
    boards: [WHOLE_CHURCH_BOARD, STEWARDSHIP_BOARD]},
  {id: "baptisms", name: "Baptisms YTD", ministry: baptisms,
    cadence: "annual", unit: "count", featured: true,
    boards: [WHOLE_CHURCH_BOARD, baptisms]},
  ...CREATIVE_METRICS,
];

const automaticGroupMetrics = new Set(groupMetrics
    .filter(({id, derived}) => !derived && id !== "groups-active-adults-90d")
    .map((metric) => metric.id));

export function planningCenterSource(metric) {
  if (metric.id === "children-check-ins" || studentDays.has(metric.id) ||
      volunteerAttendance.has(metric.id)) {
    return "Planning Center Check-Ins";
  }
  if (automaticGroupMetrics.has(metric.id)) return "Planning Center Groups";
  if ((metric.workflowTracking?.enabled || metric.planningCenterPilot) &&
      !isFinanceMetric(metric)) {
    return "Planning Center People";
  }
  return "";
}

export function boardKey(name) {
  return canonicalReportingTag(name || "").normalize("NFKC").trim()
      .replace(/’/g, "'").replace(/\s+/g, " ").toLowerCase();
}

export function featuredOnBoard(metric, board) {
  const key = boardKey(board);
  if (metric.scoreboardFeatures) {
    if (key === boardKey(WHOLE_CHURCH_BOARD)) {
      return metric.scoreboardFeatures.church;
    }
    if (key === boardKey(metric.ministry)) {
      return metric.scoreboardFeatures.ministry;
    }
  }
  return metric.featured &&
    metric.boards.some((name) => boardKey(name) === key);
}

export function canFeatureMetric(access, metric) {
  if (!access || (isFinanceMetric(metric) && !access.financeEdit)) return false;
  return access.manage || (access.scoreboardMinistries || []).some((name) =>
    boardKey(name) === boardKey(metric.ministry));
}

export function reportingMetricAliases(metric) {
  return metric.id === "offering" ? [legacyWeeklyOffering] : [];
}

export function canonicalReportingTag(tag) {
  const key = tag.normalize("NFKC").trim().toLowerCase();
  return [legacyFinanceBoard, STEWARDSHIP_BOARD].some((name) =>
    key === name.toLowerCase()) ? STEWARDSHIP_BOARD : tag;
}

export function canonicalMetricLabels(metric) {
  const oldWeeklyName = metric.id === "offering" &&
    metric.name === legacyWeeklyOffering;
  const name = oldWeeklyName ? weeklyGiving : metric.name;
  return {...metric, name, ministry: canonicalReportingTag(metric.ministry),
    boards: [...new Set(metric.boards.map(canonicalReportingTag))]};
}

export function isReportingDate(value) {
  if (typeof value !== "string" ||
      !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

export function isReportingSunday(date) {
  return isReportingDate(date) &&
    new Date(date + "T00:00:00.000Z").getUTCDay() === 0;
}

export function isReportingMonthEnd(date) {
  if (!isReportingDate(date)) return false;
  const next = new Date(date + "T00:00:00.000Z");
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCDate() === 1;
}

const sundayMetricIds = new Set(BUILTIN_METRICS
    .filter((metric) => metric.cadence === "weekly" &&
      metric.ministry !== GROUPS_BOARD)
    .map((metric) => metric.id));

export function isYearEndSnapshotDate(metric, date) {
  // Don's closing report can record a final adjustment after the last Sunday.
  return date.endsWith("-12-31") &&
    ["offering-ytd", "budget-ytd"].includes(metric.id);
}

export function isMetricDate(metric, date) {
  if (isCreativeMetricId(metric.id)) return isReportingMonthEnd(date);
  if (!isReportingDate(date)) return false;
  if (studentDays.has(metric.id)) {
    return new Date(date + "T00:00:00Z").getUTCDay() ===
      studentDays.get(metric.id);
  }
  if (!sundayMetricIds.has(metric.id) || isReportingSunday(date)) return true;
  return isYearEndSnapshotDate(metric, date);
}

export function isMetricValue(metric, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (metric.unit === "count") {
    return Number.isSafeInteger(value) &&
      (value >= 0 || isCreativeNetMetric(metric.id));
  }
  if (metric.unit === "percent") {
    return value >= 0 && (value <= 100 ||
      metric.id === "groups-worship-ratio" ||
      isCreativeEngagementMetric(metric.id));
  }
  return metric.unit === "currency" &&
    Math.abs(value) <= Number.MAX_SAFE_INTEGER / 100 &&
    Number(value.toFixed(2)) === value;
}

export function isFinanceMetric(metric) {
  return metric.finance === true || metric.unit === "currency" ||
    [metric.ministry, ...metric.boards].some((tag) =>
      canonicalReportingTag(tag) === STEWARDSHIP_BOARD);
}

const attendanceInputs = new Set([
  "first-service", "second-service", "children", "archived-worship",
  "archived-sunday",
]);

export function deriveReportingObservations(observations) {
  const byDate = new Map();
  const creativeRows = [];
  for (const row of observations) {
    if (isCreativeMetricId(row.metricId) && isReportingMonthEnd(row.date)) {
      creativeRows.push(row);
    }
    if (!attendanceInputs.has(row.metricId)) continue;
    if (!byDate.has(row.date)) byDate.set(row.date, new Map());
    byDate.get(row.date).set(row.metricId, row);
  }

  const derived = [];
  for (const [date, rows] of byDate) {
    const first = rows.get("first-service");
    const second = rows.get("second-service");
    const children = rows.get("children");
    const worship = first && second ?
      {value: first.value + second.value, source: "Calculated"} :
      rows.get("archived-worship");
    const published = rows.get("archived-sunday");
    let total = published;
    if (worship && children && ((first && second) || !published)) {
      total = {value: worship.value + children.value, source: "Calculated"};
    }
    for (const [metricId, row] of [
      ["combined-worship", worship], ["total-sunday", total],
    ]) {
      if (row) {
        derived.push({metricId, date, value: row.value, source: row.source,
          revision: 0});
      }
    }
  }
  const worshipReadings = derived.filter((row) =>
    row.metricId === "combined-worship");
  const memberSnapshots = observations.filter((r) =>
    r.metricId === "group-members");
  for (const snapshot of memberSnapshots) {
    const year = snapshot.date.slice(0, 4);
    const readings = worshipReadings.filter((r) =>
      r.date.startsWith(year) && r.date <= snapshot.date);
    const sum = readings.reduce((n, r) => n + r.value, 0);
    if (sum > 0) {
      const average = sum / readings.length;
      derived.push({metricId: "groups-worship-ratio", date: snapshot.date,
        value: snapshot.value / average * 100, revision: 0,
        ...(snapshot.scopeKey ? {scopeKey: snapshot.scopeKey} : {}),
        source: `${snapshot.value} unique members / ${average.toFixed(1)} ` +
          `average worship attendance (${readings.length} Sundays)`});
    }
  }
  return derived.concat(deriveCreativeObservations(creativeRows));
}
