/* eslint-disable require-jsdoc */
import {currentReportingDate} from "./calendar.js";
import {visitMetrics} from "./visit-metrics.js";
import {readMinistryVisits} from "./visit-source.js";
import {readPlanVisits} from "./plan-visits.js";

// Replace complete years together, including years emptied by corrections.
// Keep the current and preceding two years for historic comparisons. Older
// visits still establish a person's first recorded date.
export async function syncEngagement({firestore, fetchCheckIns, fetchPeople,
  now = new Date(), env = process.env, readVisits = readMinistryVisits,
  readPlans = readPlanVisits}) {
  const through = new Date(Date.parse(currentReportingDate(now)) - 86400000)
      .toISOString().slice(0, 10);
  const {visits, unlinkedCheckIns} = await readVisits({
    fetchPage: fetchCheckIns, now, env,
  });
  if (!visits.length) throw new Error("Missing Check-Ins history.");
  const {cohorts, crossover, attendance} = visitMetrics(visits, through);
  const collection = firestore.collection("centralReportingEngagement");
  const year = Number(through.slice(0, 4));
  await firestore.runTransaction(async (tx) => {
    const years = [year, year - 1, year - 2].map(String);
    const refs = years.map((y) => collection.doc("visits-" + y));
    const previous = await tx.getAll(...refs);
    if (previous.some((doc) => doc.data()?.through > through)) return;
    for (const [index, y] of years.entries()) {
      const inYear = ({date}) => date.startsWith(y + "-");
      tx.set(refs[index], {date: y + "-01-01", through,
        cohorts: cohorts.filter(inYear), crossover: crossover.filter(inYear),
        attendance: attendance.filter(inYear)});
    }
  });

  // A People permission failure must not prevent a Check-Ins refresh.
  const plans = await readPlans({fetchPage: fetchPeople, now, visits});
  await collection.doc("plans-" + through).set({date: through, plans});
  return {through, unlinkedCheckIns,
    cohortCount: cohorts.length, planWeeks: plans.length};
}
