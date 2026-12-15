/* eslint-disable require-jsdoc */
import {isReportingDate} from "./model.js";

const day = 86400000;
const dateString = (ms) => new Date(ms).toISOString().slice(0, 10);
const visitScopes = ["children", "students", "sunday", "wednesday"];

// Work in local calendar dates. A second service on the same day isn't a
// return. An individual's dates and identifiers never leave this function.
export function visitMetrics(visits, through) {
  const people = new Map(visitScopes.map((scope) => [scope, new Map()]));
  const weeks = new Map();
  const sessions = new Set();
  for (const {personId, date, session} of visits) {
    if (!personId || !isReportingDate(date) ||
        !["children", "sunday", "wednesday"].includes(session)) {
      throw new Error("Invalid attendance history.");
    }
    if (date > through) continue;
    sessions.add(session + "/" + date);
    const student = session !== "children";
    for (const scope of student ? [session, "students"] : [session]) {
      const dates = people.get(scope);
      if (!dates.has(personId)) dates.set(personId, new Set());
      dates.get(personId).add(date);
    }
    if (student) {
      const start = dateString(Date.parse(date) -
        new Date(date).getUTCDay() * day);
      if (!weeks.has(start)) weeks.set(start, new Map());
      const week = weeks.get(start);
      const bit = session === "sunday" ? 1 : 2;
      week.set(personId, (week.get(personId) || 0) | bit);
    }
  }

  const cohorts = [];
  for (const [scope, persons] of people) {
    const rows = new Map();
    for (const [personId, dates] of persons) {
      const sorted = [...dates].sort();
      const date = sorted[0];
      const offsets = sorted.map((d) =>
        (Date.parse(d) - Date.parse(date)) / day).filter((n) => n <= 90);
      if (!rows.has(date)) {
        rows.set(date, {scope, date, first: 0,
          d30: 0, d60: 0, d90: 0, third: 0, fourth: 0, fifth: 0,
          engaged: 0, returns: 0, fromChildren: 0});
      }
      const row = rows.get(date);
      row.first++;
      for (const days of [30, 60, 90]) {
        if (offsets[1] <= days) row["d" + days]++;
      }
      if (offsets.length >= 3) row.third++;
      if (offsets.length >= 4) row.fourth++;
      if (offsets.length >= 5) row.fifth++;
      row.returns += offsets.length - 1;
      if (offsets.length >= 4 && offsets.at(-1) >= 61) row.engaged++;
      const priorVisits = people.get("children").get(personId);
      if (scope === "students" && priorVisits &&
          [...priorVisits].some((d) => d < date)) row.fromChildren++;
    }
    cohorts.push(...rows.values());
  }
  const crossover = [];
  for (const [date, week] of weeks) {
    const counts = {date, sunday: 0, wednesday: 0, both: 0};
    for (const mask of week.values()) {
      counts[["", "sunday", "wednesday", "both"][mask]]++;
    }
    crossover.push(counts);
  }
  const attendance = [...sessions].map((key) => {
    const [scope, date] = key.split("/");
    return {scope, date};
  });
  return {through, cohorts, crossover, attendance};
}
