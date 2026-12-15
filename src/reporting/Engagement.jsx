import React, { useState } from 'react';
import { ministryReadings, planReport, retention, sum } from './engagement.mjs';

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const label = (date) => dateFormat.format(new Date(date));
const pct = (value, total) => total ? Math.round(value * 100 / total) + '%' : '—';

function Stat({ title, value, detail }) {
  return <div><dt>{title}</dt><dd>{value}</dd><small>{detail}</small></div>;
}

function NoReport({ children }) {
  return <div className="rp-panel rp-engagement"><h2>{children}</h2><p>No Planning Center report is available for this period yet.</p></div>;
}

function Progression({ eligible }) {
  const counts = ['first', 'd90', 'third', 'fourth', 'fifth'].map((key) => sum(eligible, key));
  const losses = counts.slice(1).map((count, i) => counts[i] - count);
  const largest = Math.max(...losses);
  const step = losses.indexOf(largest) + 1;
  return (
    <div className="rp-progression">
      <h3>Visit progression</h3>
      {!counts[0] ? <p>Waiting for 90 days of follow-up.</p> : <>
        <p>Distinct visit dates in the first 90 days. Each percentage compares the count with the previous visit.</p>
        <ol>{counts.map((count, index) => (
          <li key={index}>
            <span>Visit {index + 1}</span>
            <span className="rp-visit-track"><span style={{ width: pct(count, counts[0]) }} /></span>
            <b>{count}</b>
            <small>{index ? pct(count, counts[index - 1]) : 'Start'}</small>
          </li>
        ))}</ol>
        {largest > 0 && <p><b>{largest} of {counts[step - 1]}</b> reached visit {step} without reaching visit {step + 1} within 90 days. That was the largest drop by headcount.</p>}
        <p><b>{sum(eligible, 'returns')}</b> additional visits in total. <b>{sum(eligible, 'engaged')} of {counts[0]}</b> visited at least four times, including a visit on days 61–90.</p>
      </>}
    </div>
  );
}

export function MinistryEngagement({ reports, cutoff, students, detail }) {
  const [session, setSession] = useState('students');
  const [month, setMonth] = useState('');
  const scope = students ? session : 'children';
  const data = ministryReadings(reports, cutoff, scope);
  if (!data) return <NoReport>First-time guests &amp; retention</NoReport>;
  const { through, first, ytd, months, crossover, recent, week } = data;
  const selected = detail && months.has(month) ? month : '';
  const rows = selected ? months.get(selected) : recent;
  const windows = [30, 60, 90].map((days) => ({ days, ...retention(rows, through, days) }));
  const ready = data.weekReported;
  return (
    <section className="rp-panel rp-engagement" aria-label="Guest retention">
      <header>
        <div><h2>First-time guests &amp; retention</h2>
          <p>First recorded attendee check-in · Through {label(through)}</p>
        </div>
        {students && <label>Student visits
          <select value={scope} onChange={(e) => { setSession(e.target.value); setMonth(''); }}>
            <option value="students">Sunday + Wednesday</option>
            <option value="sunday">Sunday only</option>
            <option value="wednesday">Wednesday only</option>
          </select>
        </label>}
      </header>
      <dl>
        <Stat title="First-time guests" value={ready ? sum(first, 'first') : '—'} detail={ready ? 'Week of ' + label(week) : 'No check-ins reported'} />
        <Stat title="First-time YTD" value={data.yearReported ? sum(ytd, 'first') : '—'}
          detail={scope === 'students' && data.yearReported ? sum(ytd, 'fromChildren') + ' previously in Children’s' : 'Unique attendees'} />
        {windows.slice(0, detail ? 3 : 1).map(({ days, returned, total }) =>
          <Stat key={days} title={days + '-day return'} value={pct(returned, total)}
            detail={total ? returned + ' of ' + total + ' returned' : 'Pending follow-up'} />)}
      </dl>
      <div className="rp-return-filter">
        <p>Return rates cover {selected ? monthFormat.format(new Date(selected + '-01')) : 'the last 12 months of first visits'}. Each window includes only guests with that much follow-up.</p>
        {detail && <label>First visit
          <select value={selected} onChange={(event) => setMonth(event.target.value)}>
            <option value="">Last 12 months</option>
            {[...months.keys()].sort().reverse().map((key) =>
              <option key={key} value={key}>{monthFormat.format(new Date(key + '-01'))}</option>)}
          </select>
        </label>}
      </div>
      {detail && <Progression eligible={windows[2].eligible} />}
      {detail && students && scope === 'students' && crossover && (
        <div className="rp-progression"><h3>Student crossover · Week of {label(week)}</h3>
          <p>{crossover.sunday} Sunday only · {crossover.wednesday} Wednesday only · {crossover.both} both days · <b>{crossover.sunday + crossover.wednesday + crossover.both} unique students</b></p>
        </div>
      )}
    </section>
  );
}

export function PlanEngagement({ reports, cutoff, detail }) {
  const report = planReport(reports, cutoff);
  if (!report) return <NoReport>Plan A Visit</NoReport>;
  const rows = report.plans;
  const value = (key) => sum(rows, key);
  return (
    <section className="rp-panel rp-engagement" aria-label="Plan A Visit engagement">
      <header><div><h2>Plan A Visit</h2>
        <p>24 prior weeks and this week through {label(report.date)}</p></div>
      </header>
      <dl>
        <Stat title="Visit plans" value={value('planned')} detail={value('matched') + ' linked to profiles'} />
        <Stat title="Household check-ins" value={value('checkIns')} detail="Children’s or Students" />
        <Stat title="30-day conversion" value={pct(value('converted'), value('eligible'))}
          detail={value('eligible') ? value('converted') + ' of ' + value('eligible') + ' completed windows' : 'Pending follow-up'} />
        <Stat title="I’m New" value={value('imNew')} detail="Form submitted" />
        <Stat title="Next Steps" value={value('nextSteps')} detail="Form submitted" />
      </dl>
      <p>Conversion means a linked attendee or household member checked in from the submission date through 30 days after the planned visit (or submission if undated). Forms may overlap. A missing check-in leaves attendance unconfirmed.</p>
      {detail && <div className="rp-progression"><h3>By submission week</h3>
        <div className="scoreboard-table-scroll">
          <table aria-label="Visit plan outcomes">
            <thead><tr>{['Week of', 'Plans', 'Check-ins', 'I’m New', 'Next Steps', '30-day conversion'].map((title) => <th scope="col" key={title}>{title}</th>)}</tr></thead>
            <tbody>{[...rows].reverse().map((row) => <tr key={row.date}>
              <th scope="row">{label(row.date)}</th><td>{row.planned}</td><td>{row.checkIns}</td>
              <td>{row.imNew}</td><td>{row.nextSteps}</td><td>{row.eligible ? row.converted + ' of ' + row.eligible + ' · ' + pct(row.converted, row.eligible) : '—'}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </div>}
    </section>
  );
}

export function EngagementReports({ reports, cutoff }) {
  const [view, setView] = useState('Children’s Ministry');
  return <div className="rp-engagement-reports">
    <label>Ministry <select value={view} onChange={(e) => setView(e.target.value)}>
      {['Children’s Ministry', 'Students', 'Guest Engagement'].map((name) => <option key={name}>{name}</option>)}
    </select></label>
    {view === 'Guest Engagement' ? <PlanEngagement reports={reports} cutoff={cutoff} detail />
      : <MinistryEngagement key={view} reports={reports} cutoff={cutoff} students={view === 'Students'} detail />}
  </div>;
}
