import React, { useId, useMemo, useState } from 'react';
import TikTokConnection from './TikTokConnection.jsx';
import { CREATIVE_BOARD, isCreativeMetricId } from '../../functions/reporting/creative-model.js';
import {
  boardKey, canFeatureMetric, featuredOnBoard, deriveReportingObservations, isFinanceMetric, isMetricDate, isMetricValue, isReportingDate,
  planningCenterSource, studentDays, volunteerAttendance, WHOLE_CHURCH_BOARD,
} from '../../functions/reporting/model.js';
import {
  comparableRosterPoints, comparePeriods, fourSundayComparison, formatValue, weekdayAverage, groupAttendanceCoverage,
  hasCompleteGroupCoverage, isSnapshotMetric as isYtd, lastClosedMonthEnd, monthLabel, previousMonthEnd,
  reportingPeriodKey as periodKey, reportingSunday, timestamp,
  WEEK, weeklyAverage,
} from './comparisons.mjs';
import { ReadingNote, ServiceList } from './ReportDetails.jsx';
import BoardCreator from './BoardCreator.jsx';
import WorkflowTracking from './WorkflowTracking.jsx';
import ScoreboardPlacement from './ScoreboardPlacement.jsx';
import { canEditBoard } from '../../functions/reporting/board-model.js';
import GridDashboard from './GridDashboard.jsx';
import { childrenAttendanceDifference, reportCadenceLabel } from './history.mjs';
import KeywordPerformance from './KeywordPerformance.jsx';
import PeriodDetails, { ReadingDelta } from './PeriodComparisons.jsx';
import { budgetDescriptions, budgetStatus, changeStatus } from './ScoreStatus.jsx';
import { shiftReportingDays } from './weeks.mjs';
import './scoreboard.css';
import { MinistryEngagement, PlanEngagement } from './Engagement.jsx';

const WHOLE_CHURCH_ID = WHOLE_CHURCH_BOARD.toLowerCase();
const CHILDREN_BOARD_ID = boardKey('Children’s Ministry');
const GUEST_BOARD = 'guest engagement';
const BOARD_ORDER = new Map([WHOLE_CHURCH_ID, 'worship', 'groups', "children's ministry", 'students', GUEST_BOARD].map((id, order) => [id, order]));
const ATTENDANCE = ['total-sunday', 'combined-worship', 'children', 'first-service', 'second-service'];
const SUNDAY_METRICS = new Set([...ATTENDANCE, 'children-check-ins', 'children-volunteers', 'offering']);
const GIVING = ['offering', 'offering-ytd', 'budget-ytd'];
const DATE_OPTIONS = { month: 'short', day: 'numeric', timeZone: 'UTC' };
const shortDate = new Intl.DateTimeFormat('en-US', DATE_OPTIONS);
const fullDate = new Intl.DateTimeFormat('en-US', { ...DATE_OPTIONS, year: 'numeric' });
const shortMonth = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
const monthWithYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function dateLabel(date) {
  return fullDate.format(timestamp(date));
}

function cadenceLabel(metric) {
  if (isYtd(metric)) return 'Year to date';
  return reportCadenceLabel(metric);
}

function groupScoreboards(metrics, configs) {
  const boards = new Map(configs.filter((board) => board.explicit).map(({ label }) => [
    boardKey(label), { id: boardKey(label), label, explicit: true, metrics: [] },
  ]));
  for (const metric of metrics) {
    const added = new Set();
    for (const label of [WHOLE_CHURCH_BOARD, metric.ministry, ...metric.boards]) {
      const id = boardKey(label);
      if (!id || added.has(id)) continue;
      if (!boards.has(id)) boards.set(id, { id, label, metrics: [] });
      boards.get(id).metrics.push(metric);
      added.add(id);
    }
  }
  if (metrics.some(({ id }) => id === 'children-check-ins') && !boards.has(GUEST_BOARD)) {
    boards.set(GUEST_BOARD, { id: GUEST_BOARD, label: 'Guest Engagement', metrics: [], explicit: true });
  }
  return boards;
}

function boardOrder({ id }) {
  return BOARD_ORDER.get(id.replace('’', "'")) ?? BOARD_ORDER.size;
}

export function buildReportingSeries(metrics, observations) {
  const definitions = new Map(metrics.map((metric) => [metric.id, metric]));
  const byMetric = new Map(metrics.map(({ id }) => [id, new Map()]));
  for (const observation of observations) {
    const { metricId, date, value, revision } = observation;
    const metric = definitions.get(metricId);
    if (!metric || metric.derived || !isMetricDate(metric, date) || !isMetricValue(metric, value)) continue;
    const dates = byMetric.get(metricId);
    const current = dates.get(date);
    if (!current || (revision ?? 0) >= (current.revision ?? 0)) dates.set(date, observation);
  }

  const storedRows = Array.from(byMetric.values()).flatMap((dates) => Array.from(dates.values()));
  for (const row of deriveReportingObservations(storedRows)) {
    byMetric.get(row.metricId)?.set(row.date, row);
  }
  return new Map(Array.from(byMetric, ([id, dates]) => [id,
    Array.from(dates.values()).sort((first, second) => first.date.localeCompare(second.date)),
  ]));
}

function historyFor(series, id, cutoff) {
  return (series.get(id) ?? []).filter(({ date }) => date <= cutoff);
}

function recentSundayAttendance(series, id, cutoff) {
  const end = reportingSunday(cutoff);
  const earliest = timestamp(end) - 11 * WEEK;
  return historyFor(series, id, end).filter(({ date }) => timestamp(date) >= earliest);
}

function creativeHistory(series, id, closedMonth) {
  const start = new Date(timestamp(closedMonth));
  start.setUTCMonth(start.getUTCMonth() - 11, 1);
  const startDate = start.toISOString().slice(0, 10);
  return historyFor(series, id, closedMonth).filter(({ date }) => date >= startDate);
}

export function currentReading(metric, series, cutoff, today) {
  if (isCreativeMetricId(metric.id)) {
    const date = lastClosedMonthEnd(cutoff, today);
    return series.get(metric.id)?.find((point) => point.date === date);
  }
  const period = periodKey(metric, cutoff);
  return historyFor(series, metric.id, cutoff).filter(({ date }) => periodKey(metric, date) === period).at(-1);
}

export function givingComparison(series, cutoff) {
  const sameYear = ({ date }) => date.startsWith(cutoff.slice(0, 4));
  const actual = historyFor(series, 'offering-ytd', cutoff).filter(sameYear).at(-1);
  const budget = historyFor(series, 'budget-ytd', cutoff).filter(sameYear).at(-1);
  return actual && budget && actual.date === budget.date ? { actual, budget } : null;
}

function Value({ point, unit }) {
  return point ? formatValue(point.value, unit) : <span className="scoreboard-missing" aria-label="Not reported">—</span>;
}

function ReadingDate({ point }) {
  return point ? <time dateTime={point.date}>As of {dateLabel(point.date)}</time> : 'Not reported';
}

function ChildrenAttendanceComparison({ series, sunday, showCheckIns = false }) {
  const attendance = series.get('children')?.find(({ date }) => date === sunday);
  const checkIns = series.get('children-check-ins')?.find(({ date }) => date === sunday);
  return (
    <div className="scoreboard-children-comparison" role="group" aria-label="Same-Sunday children’s attendance comparison">
      {showCheckIns && <time dateTime={sunday}>Sunday · {dateLabel(sunday)}</time>}
      <dl>
        <div>
          <dt>Reported attendance<small>Includes adults serving</small></dt>
          <dd>{attendance ? formatValue(attendance.value, 'count') : 'Not reported'}</dd>
        </div>
        {showCheckIns && <div>
          <dt>Planning Center check-ins<small>Children only</small></dt>
          <dd>{checkIns ? formatValue(checkIns.value, 'count') : 'Not reported'}</dd>
        </div>}
      </dl>
      <p>{childrenAttendanceDifference(attendance, checkIns)}</p>
    </div>
  );
}

function weekday(date) {
  return new Date(timestamp(date)).getUTCDay();
}

function previousCompletedGroupWeek(series, cutoff, today) {
  const start = reportingSunday(cutoff);
  if (cutoff > today || start !== reportingSunday(today)) return;
  const end = shiftReportingDays(start, -1);
  return series.get('group-attendance')?.find(({ date }) => date === end);
}

function GroupAttendanceReport({ point, series }) {
  if (!point) return <small><ReadingDate point={point} /></small>;
  const { date } = point;
  const coverage = groupAttendanceCoverage(series, date);
  return (
    <>
      <small><time dateTime={date}>{weekday(date) === 6 ? 'Week ended' : 'Week to date through'} {dateLabel(date)}</time></small>
      {coverage && <small>
        Records for {formatValue(coverage.reported, 'count')} of {formatValue(coverage.eligible, 'count')} eligible meetings
      </small>}
    </>
  );
}

function adjacent(metric, previousDate, currentDate) {
  if (isYtd(metric)) return previousDate.slice(0, 4) === currentDate.slice(0, 4);
  if (metric.cadence === 'weekly') return timestamp(reportingSunday(currentDate)) - timestamp(reportingSunday(previousDate)) === WEEK;
  if (metric.cadence === 'monthly') {
    const month = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
    return month(currentDate) - month(previousDate) === 1;
  }
  return Number(currentDate.slice(0, 4)) - Number(previousDate.slice(0, 4)) === 1;
}

function Trend({ points, metric, compact = false }) {
  const titleId = useId();
  const [activeDate, setActiveDate] = useState(null);
  const periodPoints = isYtd(metric) ? points : Array.from(new Map(points.map((point) => [periodKey(metric, point.date), point])).values());
  if (periodPoints.length < 2) {
    return <p className="scoreboard-trend-empty">{periodPoints.length ? 'Trend available after another reporting period.' : 'No trend data yet.'}</p>;
  }
  const width = 420;
  const height = compact ? 94 : 142;
  const inset = 8;
  const first = periodPoints[0];
  const last = periodPoints.at(-1);
  const start = timestamp(first.date);
  const span = timestamp(last.date) - start;
  const values = periodPoints.map(({ value }) => value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const verticalRange = high - low;
  const coordinates = periodPoints.map((point) => ({
    x: inset + (timestamp(point.date) - start) / span * (width - inset * 2),
    y: verticalRange ? height - inset - (point.value - low) / verticalRange * (height - inset * 2) : height / 2,
    ...point,
  }));
  const line = coordinates.map(({ x, y, date }, index) => {
    const connect = index > 0 && (ATTENDANCE.includes(metric.id) ||
      adjacent(metric, coordinates[index - 1].date, date));
    return `${connect ? 'L' : 'M'}${x},${y}`;
  }).join(' ');
  const activeIndex = coordinates.findIndex(({ date }) => date === activeDate);
  const active = coordinates[activeIndex];
  const currentIndex = activeIndex < 0 ? coordinates.length - 1 : activeIndex;
  function inspectPointer(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const target = (event.clientX - rect.left) / rect.width * width;
    const nearest = coordinates.reduce((best, point) =>
      Math.abs(point.x - target) < Math.abs(best.x - target) ? point : best);
    setActiveDate(nearest.date);
  }
  function inspectKey(event) {
    if (event.key === 'Escape') { setActiveDate(null); return; }
    const next = { ArrowLeft: currentIndex - 1, ArrowDown: currentIndex - 1,
      ArrowRight: currentIndex + 1, ArrowUp: currentIndex + 1, Home: 0, End: coordinates.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActiveDate(coordinates[Math.max(0, Math.min(coordinates.length - 1, next))].date);
  }
  const axisFormat = first.date.slice(0, 4) === last.date.slice(0, 4) ? shortDate : fullDate;
  return (
    <figure className="scoreboard-trend">
      <div className="scoreboard-trend-axis" aria-hidden="true">
        <span>{formatValue(high, metric.unit)}</span>
        {verticalRange !== 0 && <span>{formatValue(low, metric.unit)}</span>}
      </div>
      <div className="scoreboard-trend-plot" role="slider" tabIndex={0}
        aria-label={metric.name + ' trend'} aria-valuemin={1} aria-valuemax={coordinates.length}
        aria-valuenow={currentIndex + 1}
        aria-valuetext={dateLabel((active || last).date) + ' · ' + formatValue((active || last).value, metric.unit)}
        onPointerMove={inspectPointer} onPointerDown={inspectPointer}
        onPointerLeave={(event) => { if (event.pointerType !== 'touch') setActiveDate(null); }}
        onFocus={() => setActiveDate((current) => current || last.date)} onBlur={() => setActiveDate(null)}
        onKeyDown={inspectKey}>
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-labelledby={titleId}>
          <title id={titleId}>{`${metric.name} from ${dateLabel(first.date)} to ${dateLabel(last.date)}. Low ${formatValue(low, metric.unit)}, high ${formatValue(high, metric.unit)}.`}</title>
          {[inset, height / 2, height - inset].map((position) => <line key={position} x1="0" x2={width} y1={position} y2={position} className="scoreboard-gridline" />)}
          <path d={line} className="scoreboard-trend-line" />
          {coordinates.map(({ date, x, y, value }) => (
            <circle key={date} cx={x} cy={y} r="3" className="scoreboard-trend-point">
              <title>{`${dateLabel(date)} · ${formatValue(value, metric.unit)}`}</title>
            </circle>
          ))}
          {active && <g aria-hidden="true" className="scoreboard-chart-cursor">
            <line x1={active.x} x2={active.x} y1={inset} y2={height - inset} />
            <circle cx={active.x} cy={active.y} r={4} />
          </g>}
        </svg>
        {active && <output className={'scoreboard-chart-tooltip' + (active.x > width / 2 ? ' align-end' : '')}
          aria-hidden="true" style={{ left: (active.x / width * 100) + '%' }}>
          <time dateTime={active.date}>{dateLabel(active.date)}</time><strong>{formatValue(active.value, metric.unit)}</strong>
        </output>}
      </div>
      <figcaption><time dateTime={first.date}>{axisFormat.format(start)}</time><time dateTime={last.date}>{axisFormat.format(timestamp(last.date))}</time></figcaption>
    </figure>
  );
}

function readingComparisons(point, metric, series, cutoff, today, weeklyBaseline) {
  if (!point) return [];
  const period = isYtd(metric) || metric.cadence === 'annual' ? 'year'
    : metric.cadence === 'monthly' ? 'month' : 'week';
  const sunday = SUNDAY_METRICS.has(metric.id);
  const rolling = weeklyBaseline === 'four-week' && sunday;
  const baseline = weeklyBaseline === 'four-week' ? 'year' : weeklyBaseline;
  const points = comparableRosterPoints(metric, series.get(metric.id) ?? [], point);
  const groupAttendance = metric.id === 'group-attendance';
  const creative = isCreativeMetricId(metric.id);
  const comparisonDate = groupAttendance || creative ? point.date : cutoff;
  const comparablePoints = groupAttendance ? points.filter(({ date }) => weekday(date) === weekday(point.date)) : points;
  const { priorWeek, priorYear } = comparePeriods(metric, comparablePoints, comparisonDate, period);
  const canColorWith = (dates) => !groupAttendance || hasCompleteGroupCoverage(series, [point.date, ...dates]);
  const comparisons = [];
  function add(prior, label, comparable = true) {
    if (prior != null) comparisons.push({
      prior, label, status: comparable && !rolling ? changeStatus(metric, point.value, prior) : null,
    });
  }
  if (period === 'week') {
    if (!rolling && baseline !== 'week' && point.date <= today) {
      const average = groupAttendance || studentDays.has(metric.id)
        ? weekdayAverage(comparablePoints, comparisonDate, baseline, weekday(point.date))
        : weeklyAverage(comparablePoints, comparisonDate, baseline, today);
      if (average.value != null && (!groupAttendance || average.reported > 1)) {
        const year = average.start.slice(0, 4);
        const monthFormat = cutoff.startsWith(year) ? shortMonth : monthWithYear;
        const label = baseline === 'month' ? monthFormat.format(timestamp(average.start)) : year;
        add(average.value, `vs. ${label} avg. (${formatValue(average.value, metric.unit)})`,
          average.reported > 1 && canColorWith(average.reportDates ?? []));
      }
    }
    add(priorWeek?.value, sunday ? 'vs. prior Sunday' : 'vs. prior week', canColorWith([priorWeek?.date]));
  }
  if (period === 'month') {
    const priorMonthKey = previousMonthEnd(comparisonDate).slice(0, 7);
    const priorMonth = points.filter(({ date }) => date.startsWith(priorMonthKey)).at(-1);
    if (priorMonth) add(priorMonth.value, creative
      ? `vs. ${monthWithYear.format(timestamp(priorMonth.date))}`
      : `vs. prior month (${shortDate.format(timestamp(priorMonth.date))})`);
  }
  const yearLabel = creative && priorYear?.date ? `vs. ${monthWithYear.format(timestamp(priorYear.date))}`
    : period === 'week' ? 'vs. same week last year'
    : period === 'month' ? 'vs. same month last year' : 'vs. same time last year';
  add(priorYear?.value, yearLabel, canColorWith([priorYear?.date]));
  return comparisons;
}

function ReadingChanges({ comparisons, point, metric, as: Element = 'span' }) {
  if (!comparisons.length) return null;
  return (
    <Element className="scoreboard-reading-changes">
      {comparisons.map(({ prior, label, status: deltaStatus }) => (
        <ReadingDelta key={label} value={point.value} prior={prior} unit={metric.unit} comparison={label} status={deltaStatus} />
      ))}
    </Element>
  );
}

function FourWeekReading({ metric, series, cutoff, color }) {
  const { current, prior } = fourSundayComparison(series.get(metric.id) ?? [], cutoff);
  return (
    <span className="scoreboard-four-week">
      <span className="scoreboard-four-week-label">4-week average</span>
      {current.value !== null && <b>{formatValue(current.value, metric.unit)}</b>}
      {current.value !== null && prior.value !== null
        ? <ReadingDelta value={current.value} prior={prior.value} unit={metric.unit} includePercent
            comparison={`vs. ${formatValue(prior.value, metric.unit)} in the same 4 weeks last year`}
            status={color ? changeStatus(metric, current.value, prior.value) : null} />
        : <small>{current.reported}/4 recent Sundays reported · {prior.reported}/4 last year</small>}
    </span>
  );
}

function ReportedValue({ point, metric, series, cutoff, today, weeklyBaseline, definition = false, colorTrend = true }) {
  const comparisons = readingComparisons(point, metric, series, cutoff, today, weeklyBaseline);
  const AverageContainer = definition ? 'dd' : React.Fragment;
  const Tag = definition ? 'dd' : 'strong';
  return (
    <>
      <Tag><Value point={point} unit={metric.unit} /></Tag>
      {weeklyBaseline === 'four-week' && cutoff <= today && SUNDAY_METRICS.has(metric.id) && (
        <AverageContainer {...(definition ? { className: 'scoreboard-detail-average' } : {})}>
          <FourWeekReading {...{ metric, series, cutoff }} color={colorTrend} />
        </AverageContainer>
      )}
      <ReadingChanges comparisons={comparisons} point={point} metric={metric} as={definition ? 'dd' : 'span'} />
    </>
  );
}

function AttendancePanel({ metrics, series, cutoff, today, weeklyBaseline, size }) {
  const titleId = useId();
  const definitions = new Map(metrics.map((metric) => [metric.id, metric]));
  const total = definitions.get('total-sunday');
  const details = ATTENDANCE.slice(1).filter((id) => definitions.has(id));
  const history = total ? recentSundayAttendance(series, total.id, cutoff) : [];
  const reading = total ? currentReading(total, series, cutoff) : null;
  const sunday = reportingSunday(cutoff);
  if (size === 'compact') {
    const headline = total ?? definitions.get(details[0]);
    return <MetricCard metric={headline} {...{ series, cutoff, today, weeklyBaseline, size }} />;
  }
  return (
    <section className="scoreboard-card scoreboard-attendance" aria-labelledby={titleId}>
      <header className="scoreboard-card-header">
        <h2 id={titleId}>Sunday attendance</h2>
        <time dateTime={sunday}>{dateLabel(sunday)}</time>
      </header>
      {total && (
        <div className="scoreboard-attendance-main">
          <div className="scoreboard-total">
            <h3>{total.name}</h3>
            <ReportedValue point={reading} metric={total} {...{ series, cutoff, today, weeklyBaseline }} />
            {!reading && <small>Not reported</small>}
          </div>
          <div className="scoreboard-attendance-trend">
            <h3>Attendance trend</h3>
            <Trend points={history} metric={total} compact />
          </div>
        </div>
      )}
      {details.length > 0 && (
        <dl className="scoreboard-attendance-details">
          {details.map((id) => {
            const metric = definitions.get(id);
            const point = currentReading(metric, series, cutoff);
            return (
              <div key={id}>
                <dt>{metric.name}</dt>
                <ReportedValue definition colorTrend={!total} {...{ point, metric, series, cutoff, today, weeklyBaseline }} />
                {(point?.note || point?.special) && <dd className="rp-detail-note"><ReadingNote row={point} /></dd>}
              </div>
            );
          })}
        </dl>
      )}
      <PeriodDetails metrics={metrics} series={series} cutoff={cutoff} today={today} />
    </section>
  );
}

function VolunteerRatio({ point, attendeePoints }) {
  if (!point?.value || !attendeePoints) return null;
  const attendees = attendeePoints.find(({ date }) => date === point.date);
  // A configuration change can preserve an earlier event’s reading on the same date.
  if (!attendees || attendees.scopeKey !== point.attendanceScopeKey) return null;
  const label = attendees.metricId === 'children-check-ins' ? 'child' : 'student';
  const ratio = formatValue(attendees.value / point.value, 'count');
  return (
    <span className="scoreboard-volunteer-ratio">
      <b>{ratio}</b>{' '}{label} {ratio === '1' ? 'check-in' : 'check-ins'} per volunteer check-in
    </span>
  );
}

function MetricCard({ metric, series, cutoff, today, weeklyBaseline, size, compareChildren, attendeePoints }) {
  const reading = currentReading(metric, series, cutoff, today);
  const closedMonth = isCreativeMetricId(metric.id) && lastClosedMonthEnd(cutoff, today);
  const weeklyGiving = metric.id === 'offering';
  const childrenCheckIns = metric.id === 'children-check-ins';
  const volunteer = volunteerAttendance.has(metric.id);
  const student = studentDays.has(metric.id);
  const session = student && shiftReportingDays(reportingSunday(cutoff), studentDays.get(metric.id));
  const previousSession = student && !reading && session >= cutoff
    ? series.get(metric.id)?.find(({ date }) => date === shiftReportingDays(session, -7)) : null;
  const sunday = childrenCheckIns ? reportingSunday(cutoff) : '';
  const groupAttendance = metric.id === 'group-attendance';
  const priorGroupWeek = groupAttendance && !reading ? previousCompletedGroupWeek(series, cutoff, today) : undefined;
  const point = reading ?? priorGroupWeek;
  const compact = size === 'compact';
  const trendTitle = closedMonth ? 'Monthly trend' : weeklyGiving ? 'Giving trend'
    : volunteer ? 'Volunteer check-in trend' : student ? 'Check-in trend' : groupAttendance ? 'Group attendance trend' : size === 'expanded' && 'Reported trend';
  const trend = closedMonth ? creativeHistory(series, metric.id, closedMonth)
    : ATTENDANCE.includes(metric.id) ? recentSundayAttendance(series, metric.id, cutoff)
    : trendTitle && historyFor(series, metric.id, cutoff).slice(size === 'expanded' ? -24 : -12);
  return (
    <article className={'scoreboard-card scoreboard-metric' + (closedMonth ? ' scoreboard-creative-metric' : '')}>
      {!closedMonth && <div className="scoreboard-metric-caption">{childrenCheckIns || student || volunteer ? planningCenterSource(metric)
        : priorGroupWeek ? 'Latest completed week' : weeklyGiving ? 'Sunday report' : cadenceLabel(metric)}</div>}
      <h3>{metric.name}</h3>
      {compact ? <strong><Value point={point} unit={metric.unit} /></strong>
        : <ReportedValue {...{ point, metric, series, today, weeklyBaseline }} cutoff={priorGroupWeek?.date ?? cutoff} />}
      {closedMonth ? <small><time dateTime={closedMonth}>{monthLabel(closedMonth)}</time>{!point && ' · Not reported'}</small>
        : childrenCheckIns ? <small><time dateTime={sunday}>Sunday · {dateLabel(sunday)}</time>{point ? ' · Children only' : ' · Not reported'}</small>
        : student && !point ? <small><time dateTime={session}>{dateLabel(session)}</time>
          {session > cutoff ? ' · Upcoming' : ' · Not reported'}
          {previousSession && <span className="rp-prior-session">Last week · {formatValue(previousSession.value, 'count')} on {dateLabel(previousSession.date)}</span>}
        </small>
        : groupAttendance ? <GroupAttendanceReport point={point} series={series} /> : <small><ReadingDate point={point} /></small>}
      <ReadingNote row={point} />
      {!compact && volunteer && <VolunteerRatio point={point} attendeePoints={attendeePoints} />}
      {compareChildren && <ChildrenAttendanceComparison series={series} sunday={sunday} />}
      {!compact && metric.description && <p className="scoreboard-metric-description">{metric.description}</p>}
      {!compact && trendTitle && (!closedMonth || trend.length > 1) && (
        <div className="scoreboard-metric-trend">
          <h4>{trendTitle}</h4>
          <Trend points={trend} metric={metric} compact />
        </div>
      )}
      {!compact && !closedMonth && <PeriodDetails metrics={[metric]} series={series} cutoff={cutoff} today={today} />}
    </article>
  );
}

function GivingCard({ actual, budget, actualMetric, budgetMetric, series, cutoff, today, size }) {
  const fraction = budget.value > 0 ? actual.value / budget.value : null;
  const variance = Math.round((actual.value - budget.value) * 100) / 100;
  const score = budgetStatus(actual.value, budget.value);
  const status = {
    good: { key: 'met', guide: '100% or more' },
    monitor: { key: 'near', guide: '95% to under 100%' },
    bad: { key: 'below', guide: 'Under 95%' },
  }[score] ?? { key: 'no-target', label: 'No budget target' };
  let percentLabel = fraction !== null ? formatValue(fraction * 100, 'percent') : null;
  if (score === 'monitor' && percentLabel === '100%') percentLabel = 'Less than 100%';
  if (score === 'bad' && percentLabel === '95%') percentLabel = 'Less than 95%';
  return (
    <article className="scoreboard-card scoreboard-metric scoreboard-giving" data-budget-status={status.key}>
      <div className="scoreboard-metric-caption">Year to date</div>
      <h3>Giving vs. budget</h3>
      <strong>{formatValue(actual.value, 'currency')}</strong>
      {size === 'compact' ? <small>{percentLabel ? percentLabel + ' of budget' : status.label}</small> : <>
      <ReadingChanges point={actual} metric={actualMetric}
        comparisons={readingComparisons(actual, actualMetric, series, cutoff, today, 'year')} />
      <div className="scoreboard-giving-detail">
        <div>
          <span>{formatValue(budget.value, 'currency')} budget</span>
          <ReadingChanges point={budget} metric={budgetMetric}
            comparisons={readingComparisons(budget, budgetMetric, series, cutoff, today, 'year')} />
        </div>
        {percentLabel && <b>{percentLabel} of budget</b>}
      </div>
      {fraction !== null && (
        <div className="scoreboard-giving-track" aria-hidden="true">
          <span style={{ width: `${Math.max(0, Math.min(1, fraction)) * 100}%` }} />
        </div>
      )}
      <p className="scoreboard-giving-status">
        <strong>{budgetDescriptions[score] ?? status.label}</strong>
        {status.guide && <span>{status.guide}</span>}
      </p>
      {fraction !== null && (
        <div className="scoreboard-budget-variance">
          {variance === 0 ? 'On budget' : <ReadingDelta value={actual.value} prior={budget.value} unit="currency"
            comparison="vs. budget" status={score} description={budgetDescriptions[score]} />}
        </div>
      )}
      </>}
      <small><ReadingDate point={actual} /></small>
      {actual.note && <ReadingNote row={{ note: 'Offering · ' + actual.note }} />}
      {budget.note && <ReadingNote row={{ note: 'Budget · ' + budget.note }} />}
      {size === 'expanded' && <div className="scoreboard-metric-trend">
        <h4>Giving this year</h4>
        <Trend points={historyFor(series, actualMetric.id, cutoff).filter(({ date }) => date.startsWith(cutoff.slice(0, 4)))} metric={actualMetric} />
      </div>}
      {size !== 'compact' && <PeriodDetails metrics={[actualMetric, budgetMetric]} series={series} cutoff={cutoff} today={today} />}
    </article>
  );
}

function PlayerBoard({ metrics, series, cutoff, today, board, weeklyBaseline, boardConfig, access, onWrite }) {
  const featured = metrics.filter((metric) => featuredOnBoard(metric, board));
  const wholeChurch = board === WHOLE_CHURCH_BOARD;
  const compareChildren = boardKey(board) === CHILDREN_BOARD_ID && featured.some(({ id }) => id === 'children');
  const attendance = wholeChurch ? featured.filter(({ id }) => ATTENDANCE.includes(id)) : [];
  const giving = GIVING.map((id) => featured.find((metric) => metric.id === id)).filter(Boolean);
  const actualMetric = giving.find(({ id }) => id === 'offering-ytd');
  const budgetMetric = giving.find(({ id }) => id === 'budget-ytd');
  const comparison = actualMetric && budgetMetric ? givingComparison(series, cutoff) : null;
  const givingCards = comparison ? giving.filter(({ id }) => id !== 'budget-ytd') : giving;
  const cards = featured.filter(({ id }) => !GIVING.includes(id) && (!wholeChurch || !ATTENDANCE.includes(id)));
  const modules = [];
  if (attendance.length) modules.push({
    id: 'panel:attendance', label: 'Sunday attendance', w: 6, h: 2,
    render: (size) => <AttendancePanel metrics={attendance} {...{ series, cutoff, today, weeklyBaseline, size }} />,
  });
  for (const metric of [...givingCards, ...cards]) {
    const paired = comparison && metric === actualMetric;
    const attendeeId = volunteerAttendance.get(metric.id);
    const attendeePoints = attendeeId && featured.some(({ id }) => id === attendeeId) ? series.get(attendeeId) : null;
    modules.push({
      id: 'metric:' + metric.id, label: paired ? 'Giving vs. budget' : metric.name,
      w: GIVING.includes(metric.id) || studentDays.has(metric.id) ? 3 : 2, h: 2,
      render: (size) => paired
        ? <GivingCard {...{ actualMetric, budgetMetric, series, cutoff, today, size }} {...comparison} />
        : <MetricCard {...{ metric, series, cutoff, today, weeklyBaseline, size, attendeePoints }}
          compareChildren={compareChildren && metric.id === 'children-check-ins'} />,
    });
  }
  if (!modules.length) return <p className="scoreboard-card scoreboard-empty">No featured metrics are configured for {board}.</p>;
  const canArrange = canEditBoard(access, board) && (access.financeEdit || !featured.some(isFinanceMetric));
  return <GridDashboard modules={modules} label={board} boardConfig={boardConfig} onSave={canArrange ? onWrite : null} />;
}

function MetricHistory({ metric, series, cutoff, today, compareChildren, attendeePoints }) {
  const closedMonth = isCreativeMetricId(metric.id) && lastClosedMonthEnd(cutoff, today);
  const points = closedMonth ? creativeHistory(series, metric.id, closedMonth)
    : historyFor(series, metric.id, cutoff).filter(({ date }) => date.startsWith(cutoff.slice(0, 4)));
  return (
    <section className="scoreboard-card scoreboard-history" aria-label={`${metric.name} history`}>
      <header className="scoreboard-card-header"><h2>{metric.name}</h2><span>{cadenceLabel(metric)}</span></header>
      {metric.description && <p className="scoreboard-metric-description">{metric.description}</p>}
      <p className="scoreboard-history-scope">{closedMonth
        ? `12 months through ${monthLabel(closedMonth)}`
        : `${cutoff.slice(0, 4)} reports through ${shortDate.format(timestamp(cutoff))}`}</p>
      {closedMonth && points.at(-1)?.date !== closedMonth && (
        <p className="scoreboard-history-scope">No report for {monthLabel(closedMonth)}.</p>
      )}
      {compareChildren && <ChildrenAttendanceComparison series={series} sunday={reportingSunday(cutoff)} showCheckIns />}
      {points.length ? (
        <>
          <div className="scoreboard-history-trend"><Trend points={points} metric={metric} /></div>
          <div className="scoreboard-table-scroll">
            <table aria-label={`${metric.name} reported values`}>
              <thead><tr><th scope="col">Report date</th><th scope="col">Value</th><th scope="col">Source</th></tr></thead>
              <tbody>
                {[...points].reverse().map((point) => (
                  <tr key={point.date}>
                    <th scope="row"><time dateTime={point.date}>{dateLabel(point.date)}</time></th>
                    <td><Value point={point} unit={metric.unit} />
                      {attendeePoints && <VolunteerRatio point={point} attendeePoints={attendeePoints} />}
                    </td>
                    <td>{point.source || '—'}<ReadingNote row={point} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : <p className="scoreboard-empty">{closedMonth ? 'No monthly history in this period.' : 'No reports for this metric.'}</p>}
    </section>
  );
}

function CoachBoard({ metrics, series, cutoff, today, creativeSources, access, onWrite, onViewPlayer, boardId }) {
  const [selected, setSelected] = useState('');
  const current = metrics.find(({ id }) => id === selected) ?? metrics.find(({ id }) => id === 'total-sunday') ?? metrics[0];
  if (!current) return <p className="scoreboard-card scoreboard-empty">No metrics are configured for this scoreboard.</p>;
  const attendeeId = volunteerAttendance.get(current.id);
  const attendeePoints = attendeeId && metrics.some(({ id }) => id === attendeeId) ? series.get(attendeeId) : null;
  const compareChildren = boardId === CHILDREN_BOARD_ID && ['children', 'children-check-ins'].includes(current.id) &&
    ['children', 'children-check-ins'].every((id) => metrics.some((metric) => metric.id === id));
  return (
    <div className={'scoreboard-coach' + (metrics.some((metric) => isCreativeMetricId(metric.id)) ? ' scoreboard-creative-coach' : '')}>
      <section className="scoreboard-card scoreboard-coach-metrics" aria-label="All metrics">
        <header className="scoreboard-card-header"><h2>All metrics</h2></header>
        <label className="scoreboard-metric-select">
          <span>Metric history</span>
          <select value={current.id} onChange={(event) => setSelected(event.target.value)}>
            {metrics.map((metric) => <option key={metric.id} value={metric.id}>{metric.name}</option>)}
          </select>
        </label>
        <div className="scoreboard-metric-options" role="group" aria-label="Metric history">
          {metrics.map((metric) => {
            const point = currentReading(metric, series, cutoff, today);
            return (
              <button key={metric.id} type="button" aria-pressed={metric.id === current.id} onClick={() => setSelected(metric.id)}>
                <span>{metric.name}<small><ReadingDate point={point} /></small></span>
                <strong><Value point={point} unit={metric.unit} /></strong>
              </button>
            );
          })}
        </div>
      </section>
      <div className="scoreboard-history-column">
        {onWrite && canFeatureMetric(access, current) && (
          <ScoreboardPlacement key={`placement-${current.id}`} metric={current} onWrite={onWrite} onViewPlayer={onViewPlayer} />
        )}
        <MetricHistory key={`history-${current.id}`} {...{ metric: current, series, cutoff, today, compareChildren, attendeePoints }} />
        {creativeSources.length > 0 && (
          <nav className="scoreboard-source-reports" aria-label="Creative tracker reports">
            <h3>Creative tracker</h3>
            <ul>{creativeSources.map(({ title, url }) => (
              <li key={url}><a href={url} target="_blank" rel="noreferrer">{title}</a></li>
            ))}</ul>
          </nav>
        )}
      </div>
    </div>
  );
}

export default function Scoreboard({ metrics = [], observations = [], services = [], engagement = [], selectedDate, today = selectedDate, access, onWrite, boardConfigs = [], creativeSources = [], loadKeywords, tiktokAdmin, tiktok, takeTikTokCallback }) {
  const canConnect = tiktokAdmin === true && typeof tiktok === 'function';
  const returning = canConnect && !!takeTikTokCallback;
  const [selectedBoard, setSelectedBoard] = useState(returning ? CREATIVE_BOARD.toLowerCase() : '');
  const [view, setView] = useState(returning ? 'coach' : 'player');
  const [weeklyBaseline, setWeeklyBaseline] = useState('four-week');
  const visibleMetrics = useMemo(() => metrics.filter((metric) => access?.finance === true
    || !isFinanceMetric(metric)), [metrics, access?.finance]);
  const series = useMemo(() => buildReportingSeries(visibleMetrics, observations), [visibleMetrics, observations]);
  const groupedBoards = useMemo(() => groupScoreboards(visibleMetrics, boardConfigs), [visibleMetrics, boardConfigs]);
  const boards = Array.from(groupedBoards.values()).sort((first, second) => boardOrder(first) - boardOrder(second));
  const board = groupedBoards.get(selectedBoard) ??
    boards.find((item) => item.metrics.some((metric) => featuredOnBoard(metric, item.label))) ?? boards[0];
  if (!board || !isReportingDate(selectedDate)) return <p className="scoreboard-card scoreboard-empty">No scoreboard data is available.</p>;
  const visibleBoards = boards.filter((item) => view === 'coach' || item.explicit || item.id === WHOLE_CHURCH_ID ||
    item.id === board.id || item.metrics.some((metric) => featuredOnBoard(metric, item.label)));
  const start = reportingSunday(selectedDate);
  const extra = [WHOLE_CHURCH_ID, 'worship'].includes(board.id) ?
    services.filter(({ date }) => date >= start && date <= selectedDate) : [];
  const hasSundayMetrics = board.metrics.some((metric) => featuredOnBoard(metric, board.label) && SUNDAY_METRICS.has(metric.id));
  const creativeMonth = board.id === CREATIVE_BOARD.toLowerCase() && board.metrics.some(({ id }) => isCreativeMetricId(id))
    && lastClosedMonthEnd(selectedDate, today);
  return (
    <section className="scoreboard" aria-label="Ministry scoreboards">
      <div className="scoreboard-controls">
        <div className="scoreboard-boards" role="group" aria-label="Ministry">
          {visibleBoards.map(({ id, label }) => <button key={id} type="button" aria-pressed={id === board.id} onClick={() => setSelectedBoard(id)}>{label}</button>)}
        </div>
        {access?.manage && onWrite && <BoardCreator onWrite={onWrite} existing={(label) => groupedBoards.has(boardKey(label))}
          onCreated={(label) => { setSelectedBoard(boardKey(label)); setView('coach'); }} />}
        <div className="scoreboard-modes" role="group" aria-label="Scoreboard view">
          <button type="button" aria-pressed={view === 'player'} onClick={() => setView('player')}>Player Mode</button>
          <button type="button" aria-pressed={view === 'coach'} onClick={() => { setSelectedBoard(board.id); setView('coach'); }}>Coach Mode</button>
        </div>
      </div>
      {view === 'coach' && creativeMonth && canConnect && (
        <TikTokConnection tiktok={tiktok} takeCallback={takeTikTokCallback} />
      )}
      {creativeMonth && (
        <div className="scoreboard-month-scope">
          <span>Latest completed month</span>
          <h2><time dateTime={creativeMonth}>{monthLabel(creativeMonth)}</time></h2>
        </div>
      )}
      {creativeMonth && loadKeywords && <KeywordPerformance key={creativeMonth} end={creativeMonth} loadKeywords={loadKeywords} />}
      {view === 'player' && board.metrics.some((metric) => featuredOnBoard(metric, board.label) && metric.cadence === 'weekly' && !isYtd(metric)) && (
        <label className="scoreboard-weekly-baseline">
          <span>Compare weekly values with</span>
          <select value={weeklyBaseline === 'four-week' && !hasSundayMetrics ? 'year' : weeklyBaseline}
            onChange={(event) => setWeeklyBaseline(event.target.value)}>
            {hasSundayMetrics && <option value="four-week">4-week average vs. last year</option>}
            <option value="week">Prior week</option>
            <option value="month">Monthly average</option>
            <option value="year">Yearly average</option>
          </select>
        </label>
      )}
      {extra.length > 0 && (
        <section className="rp-panel rp-special-services">
          <h2>Special services</h2>
          <p>Attendance is separate from Sunday totals and averages.</p>
          <ServiceList services={extra} />
        </section>
      )}
      {board.id === GUEST_BOARD && <PlanEngagement reports={engagement} cutoff={selectedDate} detail={view === 'coach'} />}
      {[CHILDREN_BOARD_ID, 'students'].includes(board.id) &&
        <MinistryEngagement key={'visits-' + board.id} reports={engagement} cutoff={selectedDate} students={board.id === 'students'} detail={view === 'coach'} />}
      {view === 'coach' && board.metrics.length > 0 && access?.manage && onWrite && <details className="scoreboard-workflow-setup" key={'workflow-' + board.id}>
        <summary>Planning Center workflows</summary>
        <WorkflowTracking metrics={visibleMetrics} access={access} onWrite={onWrite} ministry={board.label} />
      </details>}
      {view === 'coach' && board.metrics.length > 0 && <CoachBoard key={board.id} metrics={board.metrics} series={series} cutoff={selectedDate} today={today}
        access={access} onWrite={onWrite} boardId={board.id} creativeSources={creativeMonth ? creativeSources : []}
        onViewPlayer={(label) => { setSelectedBoard(boardKey(label)); setView('player'); }} />}
      {view === 'player' && board.metrics.length > 0 && <PlayerBoard key={board.id} boardConfig={boardConfigs.find((item) => boardKey(item.label) === board.id)}
        access={access} onWrite={onWrite} metrics={board.metrics} series={series} cutoff={selectedDate} today={today} board={board.label} weeklyBaseline={weeklyBaseline} />}
    </section>
  );
}
