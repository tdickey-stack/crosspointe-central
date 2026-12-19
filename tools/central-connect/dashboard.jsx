import React, {useMemo, useState, useSyncExternalStore} from 'react';
import {createRoot} from 'react-dom/client';
import '../../src/reporting/workspace.css';
import Scoreboard from '../../src/reporting/Scoreboard.jsx';
import logo from '../../public/studio-assets/crosspointe-full-white.png';
import {measures} from './reporting.mjs';
import {fictionalHistory} from './dashboard-history.mjs';
import {dashboardWeeks} from './dashboard-weeks.mjs';
import {earliest, latest, frequency, trailing, length, previous, indexHistory, summarize, series, csv, weekday,
  minimums, returnRates, returnsCSV} from './dashboard-model.mjs';
import {Icon, Dialog, Cards, Frequency, Trend, Weekdays, Units, num, dateText, span} from './dashboard-charts.jsx';
import {needsAction} from './dashboard-registration.mjs';
import {issues, openBrowserDashboard} from './dashboard-storage.mjs';
import './dashboard.css';
import {Registrations} from './dashboard-review.jsx';

const storageKey = 'crosspointe.central-connect.fictional.dashboard:' + location.pathname;
const metrics = measures.map(metric => ({...metric, featured: true, scoreboardFeatures: {church: false, ministry: true}}));
const titles = {
  Overview: 'Attendance overview', People: 'People', Registrations: 'Guest registrations',
  Reports: 'Attendance reports', Scoreboard: 'Campus Presence',
};
const labels = {
  unique: 'Unique adults', firstSeen: 'First seen', returning: 'Returning', personDays: 'Person-days',
  multipleDays: 'Multiple days', sundayOnly: 'Sunday only', both: 'Sunday + other', otherDaysOnly: 'Mon–Sat only',
};
const fullWeek = bucket => length(bucket) === 7 && weekday(bucket.start) === 0;
const unitName = {day: 'Daily', week: 'Weekly', month: 'Monthly'};

function Header({page, go, help, outstanding, issue}) {
  return <header className="mast"><div className="wrap">
    <div className="brand"><span><img src={logo} alt="CrossPointe Church"/></span>Central Connect</div>
    <nav aria-label="Dashboard">{Object.keys(titles).map(key =>
      <button key={key} aria-label={key} aria-current={key === page ? 'page' : undefined} onClick={() => go(key)}>
        <Icon name={key}/>{key}{key === 'Registrations' && outstanding > 0 &&
          <b className="reg-count" title={outstanding + ' registrations need attention'}>{outstanding}</b>}</button>)}</nav>
    <button className="fiction" onClick={help} aria-label="Fictional data" aria-describedby="storage-status">
      <i/><span>Fictional data<small id="storage-status" className={issue ? 'attention' : ''}>
        {issue ? 'Check storage' : 'Saved locally'}</small></span><Icon name="info" size={16}/></button>
  </div></header>;
}

function Dates({range, apply, close}) {
  const [error, setError] = useState('');
  const [start, setStart] = useState(range.start);
  const [end, setEnd] = useState(range.end);
  const valid = start >= earliest && end <= latest && start <= end;
  return <Dialog title="Date range" close={close}>
    <p>Last complete weeks through {dateText(latest, true)}</p>
    <div className="presets">
      {[1, 4, 12, 26, 52].map(n => <button key={n} className="control"
        aria-pressed={start === trailing(n).start && end === latest}
        onClick={async () => setError(await apply(trailing(n)))}>{n === 1 ? 'Last week' : n + ' weeks'}</button>)}
    </div>
    <div className="dates">
      <label>From<input type="date" value={start} min={earliest} max={latest} onChange={e => setStart(e.target.value)}/></label>
      <label>Through<input type="date" value={end} min={earliest} max={latest} onChange={e => setEnd(e.target.value)}/></label>
    </div>
    <p className="caption">Available dates · {span(trailing(52), true)}</p>
    {!valid && <p role="alert">Choose dates in order within the sample.</p>}
    {error && <p role="alert">{error}</p>}
    <button className="control primary" disabled={!valid} onClick={async () => setError(await apply({start, end}))}>Apply dates</button>
  </Dialog>;
}

function Guide({close, savedAt, issue, confirmReset}) {
  return <Dialog title="Fictional dashboard data" close={close}>
    <div className="local-save">
      <b>{savedAt ? 'Last saved ' + new Date(savedAt).toLocaleString('en-US', {dateStyle: 'medium', timeStyle: 'short'}) : 'Local storage'}</b>
      {issue && <p role="alert">{issues[issue]}</p>}
      <p>Registrations, staff decisions, device links, visits and report settings save automatically in this browser.
        Reopen this same file in the same browser profile. Private browsing or clearing browser data can erase the save.</p>
      <button className="link" onClick={confirmReset} disabled={issue === 'conflict' || issue === 'unavailable'}>Reset fictional data</button>
    </div>
    <h3>How attendance is counted</h3>
    <p>These 52 weeks use fictional adults who opted in to guest Wi-Fi tracking.
      No network, Planning Center or live reporting system is connected.</p>
    <h3>Guest registrations</h3>
    <p>Register a fictional guest on the last date of your selected range. The staff queue shows all dates.
      Only qualifying visits linked to an adult enter reports. Contact changes require a separate decision.</p>
    <h3>Unique adults and person-days</h3>
    <p>One device must meet the minimum without a break. Extra devices and reconnects never add another count for the same adult on the same Central date. One person present on three days adds one unique adult and three person-days.</p>
    <h3>First seen and returning</h3>
    <p>First seen means the earliest qualifying day in this sample falls in the selected period. Returning adults qualified before the period and again within it. Selecting all 52 weeks puts everyone in First seen. Neither measure establishes someone’s first church visit.</p>
    <h3>Periods and comparisons</h3>
    <p>Each row and chart point counts its own dates. Weeks begin on Sunday. Partial weeks and months include only the dates shown. Totals count distinct adults across the entire selection.</p>
    <p>Comparisons use the same number of days immediately before the selection. The dashed line shifts each point back that many days. Scoreboard groups complete weeks by their starting Sunday for averages. Coach Mode shows the closing Saturday.</p>
    <p>Changing the minimum recalculates the full sample. Reloading keeps your changes.</p>
  </Dialog>;
}

function Reset({close, preview}) {
  const [error, setError] = useState('');
  async function reset() {
    const result = await preview.reset();
    if (result.error) setError(result.error);
    else window.location.reload();
  }
  return <Dialog title="Reset fictional data?" close={close}>
    <p>This will replace this browser’s saved dashboard with the original eight registrations, 52 weeks of attendance
      and the 20-minute minimum. Added visits, matching decisions, profile edits and forgotten devices will be lost.</p>
    <p>This cannot be undone. The separate Mac phone tests are unaffected.</p>
    {error && <p role="alert">{error}</p>}
    <div className="actions">
      <button className="control" onClick={close}>Cancel</button>
      <button className="control primary" onClick={reset}>Reset fictional data</button>
    </div>
  </Dialog>;
}

function exportFile(content, range, unit, minimum) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], {type: 'text/csv;charset=utf-8'}));
  link.download = ['fictional-presence', unit, range.start, range.end, minimum + 'min.csv'].join('-');
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function Returns({current, minimum}) {
  return <section className="panel returns">
    <div className="line"><h2>Return after first Wi-Fi visit</h2>
      <button className="link" onClick={() => exportFile(returnsCSV(current, minimum), current, 'returns', minimum)}>
        <Icon name="export" size={16}/>Return rates CSV</button>
    </div>
    <p className="caption">Of {num(current.totals.firstSeen)} adults first seen in this range, how many came back on another day?
      Each rate includes only adults with the full follow-up window by {dateText(current.end, true)}.</p>
    <div className="windows">{returnRates(current).map(({days, rate, returned, eligible, pending}) =>
      <div key={days}>
        <span>Within {days} days</span><strong>{rate ?? '—'}</strong>
        <span>{eligible ? num(returned) + ' of ' + num(eligible) + ' returned' : 'No complete windows'}</span>
        <small>{num(pending)} pending</small>
      </div>)}</div>
  </section>;
}

function Report({buckets, current, unit, setUnit, inspect, expand, minimum}) {
  const brief = !!expand;
  const keys = Object.keys(labels).slice(0, brief ? 4 : undefined);
  const shown = buckets.slice().reverse();
  const groups = brief ? shown.slice(0, 5) : shown;
  const cells = totals => keys.map(key => <td key={key}>{num(totals[key])}</td>);
  return <section className={'panel report' + (brief ? ' brief' : '')}>
    <div className="line">
      <h2>{unitName[unit]} breakdown</h2>
      {brief ? <button className="link" onClick={expand}>All reports <Icon name="arrow" size={16}/></button> :
        <Units {...{unit, setUnit}}/>}
    </div>
    {!brief && <p className="caption">Fictional data · {span(current, true)} · {minimum} min minimum · Central time</p>}
    <p className="caption compact">Select a period to see all eight measures.</p>
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Attendance breakdown">
      <table>
        <thead><tr><th>Period</th>{keys.map(key => <th key={key}>{labels[key]}</th>)}<th/></tr></thead>
        <tbody>{!brief && <tr className="totals" onClick={() => inspect(current)}>
          <th><button>Full range</button></th>{cells(current.totals)}<td><Icon name="right" size={15}/></td></tr>}
          {groups.map(b => <tr key={b.start} onClick={() => inspect(b)}>
            <th scope="row"><button>{span(b, !brief)}</button></th>{cells(b.totals)}
            <td><Icon name="right" size={15}/></td></tr>)}</tbody>
      </table>
    </div>
    {!brief && <p className="caption">Adults count once per period. The full range counts each adult once across all rows. Select any period to explore it.</p>}
  </section>;
}

function Period({bucket, close, showPeople, showBoard, minimum}) {
  return <Dialog title={span(bucket, true)} close={close}>
    <p>Fictional presence · {minimum} min minimum</p>
    <dl className="stats">{Object.entries(labels).map(([key, label]) =>
      <div key={key}><dt>{label}</dt><dd>{num(bucket.totals[key])}</dd></div>)}</dl>
    <div className="actions">
      <button className="control primary" onClick={() => showPeople(bucket)}>View people <Icon name="arrow"/></button>
      {fullWeek(bucket) && <button className="control" onClick={() => showBoard(bucket.end)}>Open Scoreboard</button>}
    </div>
  </Dialog>;
}

const personFilters = ['All adults', 'First seen', 'Returning', ...frequency.map(f => f.label), 'Multiple devices'];
const pageSize = 15;
function People({current, filter, setFilter, inspect, forgotten}) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState({key: 'last', direction: -1});
  const [offset, setOffset] = useState(0);
  const band = frequency.find(b => b.label === filter);
  const fields = {name: 'Name', first: 'First seen', last: 'Last seen', count: 'Days', devices: 'Devices'};
  const value = (row, key) => ({name: row.person.name, first: row.person.first, last: row.last,
    count: row.count, devices: row.person.devices.filter(device => !forgotten.has(device)).length})[key];
  const rows = current.rows.filter(row => {
    if (!row.person.name.toLowerCase().includes(query.trim().toLowerCase())) return false;
    if (filter === 'Multiple devices') return value(row, 'devices') > 1;
    if (filter === 'Returning') return !row.firstSeen;
    if (filter === 'First seen') return row.firstSeen;
    return !band || (row.count >= band.min && row.count <= band.max);
  }).sort((a, b) => {
    const left = value(a, sort.key), right = value(b, sort.key);
    return (left < right ? -1 : left > right ? 1 : 0) * sort.direction || a.person.name.localeCompare(b.person.name);
  });
  const start = Math.min(offset, Math.max(0, Math.floor((rows.length - 1) / pageSize) * pageSize));
  return <section className="panel directory">
    <div className="line">
      <label className="control search"><Icon name="search"/><input type="search" placeholder="Search by name"
        aria-label="Search by name" value={query} onChange={e => {setQuery(e.target.value); setOffset(0);}}/></label>
      <select className="control" aria-label="Filter adults" value={filter}
        onChange={e => {setFilter(e.target.value); setOffset(0);}}>{personFilters.map(f => <option key={f}>{f}</option>)}</select>
    </div>
    <p className="caption" aria-live="polite">{num(rows.length)} adults · First seen across the sample. Last seen and days reflect your selection.</p>
    <div className="table-scroll"><table>
      <thead><tr>{Object.entries(fields).map(([key, title]) =>
        <th key={key} aria-sort={sort.key === key ? (sort.direction === 1 ? 'ascending' : 'descending') : undefined}>
          <button onClick={() => {
            setSort({key, direction: sort.key === key ? -sort.direction : key === 'name' ? 1 : -1});
            setOffset(0);
          }}>{title} {sort.key === key ? (sort.direction === 1 ? '↑' : '↓') : '↕'}</button>
        </th>)}<th/></tr></thead>
      <tbody>{rows.slice(start, start + pageSize).map(row => <tr key={row.person.id} onClick={() => inspect(row)}>
        <th scope="row"><button>{row.person.name}{row.firstSeen && <span className="badge">First seen</span>}</button>
          <span className="compact">First · {dateText(row.person.first, true)}</span>
          <span className="compact">Last · {dateText(row.last, true)}</span></th>
        <td>{dateText(row.person.first, true)}</td><td>{dateText(row.last, true)}</td>
        <td>{row.count}</td><td>{value(row, 'devices')}</td><td><Icon name="right" size={15}/></td>
      </tr>)}</tbody>
    </table></div>
    {!rows.length && <p>No adults match these filters in this date range.</p>}
    {!!rows.length && <div className="pager">{start + 1}–{Math.min(rows.length, start + pageSize)} of {num(rows.length)}
      <button className="control" aria-label="Previous page" disabled={!start} onClick={() => setOffset(start - pageSize)}><Icon name="left"/></button>
      <button className="control" aria-label="Next page" disabled={start + pageSize >= rows.length} onClick={() => setOffset(start + pageSize)}><Icon name="right"/></button>
    </div>}
  </section>;
}

function timeText(start) {
  const hour = Math.floor(start / 60);
  return (hour % 12 || 12) + ':' + String(start % 60).padStart(2, '0') + (hour < 12 ? ' AM' : ' PM');
}

function Profile({row, current, forgotten, setForgotten, close, data, openRegistration}) {
  const [confirm, setConfirm] = useState(null);
  const [error, setError] = useState('');
  const {person} = row;
  const profile = data.profiles.get(person.id);
  const related = data.registrations.filter(r => r.personId === person.id);
  const visits = person.visits.filter(v => v.date >= current.start && v.date <= current.end)
    .sort((a, b) => b.date.localeCompare(a.date) || a.start - b.start);
  const days = new Map();
  for (const v of visits) {
    if (!days.has(v.date)) days.set(v.date, []);
    days.get(v.date).push(v);
  }
  async function toggle(device) {
    const next = new Set(forgotten);
    if (next.has(device)) next.delete(device);
    else next.add(device);
    const result = await setForgotten(next);
    setError(result.error || '');
    setConfirm(null);
  }
  return <Dialog title={person.name} close={close} drawer>
    <p>Fictional adult · {row.firstSeen ? 'First seen this period' : 'Returning'}</p>
    <dl className="stats">
      <div><dt>First seen in sample</dt><dd>{dateText(person.first, true)}</dd></div>
      <div><dt>Last in range</dt><dd>{dateText(row.last, true)}</dd></div>
    </dl>
    {profile && <>
      <h3>Fictional PCO profile</h3>
      <div className="reg-profile">
        <span>{profile.status === 'inactive' ? 'Inactive' : 'Active'} · {profile.id}</span>
        <span>{profile.emails.join(', ') || 'No email'}</span>
        <span>{profile.phones.map(n => n.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3')).join(', ') || 'No phone'}</span>
        {related.map(r => <button className="link" key={r.id} onClick={() => openRegistration(r.id)}>
          {r.id} · {r.updates.length ? 'Review contact changes' : 'View registration'} <Icon name="arrow" size={15}/></button>)}
      </div>
    </>}
    <h3>Linked devices</h3>
    {person.devices.map((device, i) => <div className="device" key={device}>
      <Icon name="device"/> Device {i + 1}
      {forgotten.has(device) ? <><span>Forgotten</span><button className="link" onClick={() => toggle(device)}>Undo</button></> :
        confirm === device ? <><button className="link" onClick={() => setConfirm(null)}>Cancel</button>
          <button className="link" onClick={() => toggle(device)}>Confirm forget</button></> :
          <button className="link" onClick={() => setConfirm(device)}>Forget device</button>}
    </div>)}
    {error && <p role="alert">{error}</p>}
    <p className="caption">Forgetting simulates unlinking a device for future visits. Recorded days stay intact. Use Undo to restore the saved link.</p>
    <h3>{row.count} qualifying {row.count === 1 ? 'day' : 'days'}</h3>
    <p className="caption">{span(current, true)} · Central time</p>
    {Array.from(days, ([date, sessions]) => <div key={date} className="visit">
      <b>{dateText(date, true)}</b>
      {sessions.map((v, i) => <div key={i}>{timeText(v.start)} · {v.minutes} min · Device {person.devices.indexOf(v.device) + 1}</div>)}
    </div>)}
  </Dialog>;
}

function Board({history, minimum, cutoff, setCutoff}) {
  const reports = useMemo(() => dashboardWeeks(history, minimum), [history, minimum]);
  const observations = useMemo(() => reports.flatMap(r => r.observations), [reports]);
  return <div className="board-preview">
    <div className="actions">
      <label>Week ending <select className="control" value={cutoff} onChange={e => setCutoff(e.target.value)}>
        {reports.slice().reverse().map(({week}) => {
          const end = week.days[6].date;
          return <option key={end} value={end}>{dateText(end, true)}</option>;
        })}
      </select></label>
      <p className="caption">Complete Sunday–Saturday weeks · Fictional Campus Presence totals only</p>
    </div>
    <Scoreboard metrics={metrics} observations={observations} selectedDate={cutoff} today={latest} access={{scoreboardView: true}}/>
  </div>;
}

function Dashboard({preview}) {
  const {settings, savedAt, issue} = useSyncExternalStore(preview.subscribe, preview.getState);
  const {minimum, range, unit, cutoff} = settings;
  const forgotten = useMemo(() => new Set(settings.forgotten), [settings.forgotten]);
  const setForgotten = devices => preview.configure({forgotten: [...devices]});
  const setUnit = next => preview.configure({unit: next});
  const setCutoff = next => preview.configure({cutoff: next});
  const [data, setData] = useState(() => preview.snapshot());
  const [registrationFocus, setRegistrationFocus] = useState({id: null, sequence: 0});
  const [registering, setRegistering] = useState(false);
  const history = data.attendance;
  const refresh = () => {
    const next = preview.snapshot();
    setData(next);
    return next;
  };
  const [page, setPage] = useState('Overview');
  const [dialog, setDialog] = useState(null);
  const [filter, setFilter] = useState('All adults');
  const [scope, setScope] = useState(null);
  const index = useMemo(() => indexHistory(history, minimum), [history, minimum]);
  const selected = scope || range;
  const current = useMemo(() => summarize(index, selected), [index, selected]);
  const prior = useMemo(() => previous(range) && summarize(index, previous(range)), [index, range]);
  const buckets = useMemo(() => series(index, range, unit), [index, range, unit]);
  const close = () => setDialog(null);
  const inspect = bucket => setDialog({bucket});
  const isBoard = page === 'Scoreboard';
  const isRegistration = page === 'Registrations';
  function showPerson(id) {
    const all = summarize(index, trailing(52));
    setDialog({row: all.rows.find(r => r.person.id === id), period: all});
  }
  function go(next, subset = 'All adults', interval = null, registrationId = null) {
    close();
    if (next === 'Registrations') {
      // Opening the same registration again must override intervening queue selections.
      setRegistrationFocus(previous => ({id: registrationId, sequence: previous.sequence + 1}));
    }
    setPage(next);
    setScope(interval);
    setFilter(subset);
    window.scrollTo(0, 0);
  }
  const apply = async dates => {
    const unit = length(dates) <= 7 ? 'day' : length(dates) > 100 ? 'month' : 'week';
    const result = await preview.configure({range: dates, unit});
    if (result.error) return result.error;
    setScope(null);
    close();
  };
  return <>
    <Header page={page} go={go} issue={issue} help={() => setDialog({guide: true})}
      outstanding={data.registrations.filter(needsAction).length}/>
    <main className="wrap">
      {issue && <div className="storage-warning" role="alert">
        <span>{issues[issue]}</span>
        <button className="link" onClick={() => window.location.reload()}>Reload dashboard</button>
      </div>}
      <div className={'heading' + (isRegistration ? ' reg-heading' : '')}>
        <div><h1>{titles[page]}</h1>
          <p>{isBoard ? 'Central Reporting · Offline Scoreboard preview' :
            isRegistration ? 'Planning Center matching · Fictional profiles · All dates' :
            'Adults observed on guest Wi-Fi · Central time'}</p></div>
        <div className="actions">
          {!isBoard && !isRegistration && <button className="control" onClick={() => setDialog({dates: true})} aria-label={'Date range ' + span(selected, true)}>
            <Icon name="calendar"/>{span(selected, true)}<Icon name="down" size={14}/></button>}
          <label className="control minimum"><Icon name="clock"/>
            <select value={minimum} aria-label="Minimum visit duration" onChange={e => preview.configure({minimum: Number(e.target.value)})}>
              {minimums.map(n => <option value={n} key={n}>{n} min minimum</option>)}
            </select><Icon name="down" size={14}/></label>
          {isRegistration && <button className="control primary" onClick={() => setRegistering(true)}><Icon name="new"/>Register guest</button>}
          {page === 'Reports' && <button className="control print" onClick={() => window.print()}><Icon name="print"/>Print</button>}
          {(page === 'Reports' || page === 'Overview') &&
            <button className="control primary" onClick={() => exportFile(csv(current, buckets, unit, minimum), current, unit, minimum)}><Icon name="export"/>Export CSV</button>}
        </div>
      </div>
      {page === 'Overview' && <>
        <Cards {...{current, prior, buckets}} open={key => key === 'personDays' ? go('Reports') :
          go('People', key === 'unique' ? 'All adults' : labels[key])}/>
        <div className="overview">
          <Trend key={range.start + range.end + unit} {...{buckets, unit, setUnit, range, prior, inspect}}/>
          <Frequency current={current} open={label => go('People', label)}/>
          <Report {...{buckets, current, unit, setUnit, inspect, minimum}} expand={() => go('Reports')}/>
          <Weekdays current={current}/>
        </div>
      </>}
      {page === 'Reports' && <>
        <Returns {...{current, minimum}}/>
        <Report {...{buckets, current, unit, setUnit, inspect, minimum}}/>
      </>}
      {page === 'People' && <>
        {scope && <button className="link back" onClick={() => go('Reports')}><Icon name="left"/>All periods · {span(range, true)}</button>}
        <People key={[selected.start, selected.end, minimum].join()} {...{current, filter, setFilter, forgotten}}
          inspect={row => setDialog({row})}/>
      </>}
      {isRegistration && <Registrations key={registrationFocus.sequence} initialId={registrationFocus.id}
        date={range.end} closeForm={() => setRegistering(false)}
        {...{preview, data, refresh, minimum, forgotten, showPerson, registering}}/>}
      {isBoard && <Board {...{history, minimum, cutoff, setCutoff}}/>}
      <footer><span>Central Connect · Fictional Wi-Fi presence only</span>
        <button className="link" onClick={() => setDialog({guide: true})}><Icon name="info" size={16}/>How counts work</button>
      </footer>
    </main>
    {dialog?.guide && <Guide {...{close, savedAt, issue}} confirmReset={() => setDialog({reset: true})}/>}
    {dialog?.reset && <Reset close={close} preview={preview}/>}
    {dialog?.dates && <Dates range={selected} {...{apply, close}}/>}
    {dialog?.bucket && <Period bucket={dialog.bucket} {...{close, minimum}} showPeople={b => go('People', 'All adults', {start: b.start, end: b.end})}
      showBoard={async end => {if (!(await setCutoff(end)).error) go('Scoreboard'); else close();}}/>}
    {dialog?.row && <Profile row={dialog.row} current={dialog.period || current} {...{data, forgotten, setForgotten, close}}
      openRegistration={id => go('Registrations', 'All adults', null, id)}/>}
  </>;
}

const root = createRoot(document.getElementById('dashboard'));
async function start() {
  const preview = await openBrowserDashboard(fictionalHistory(), {
    getStorage: () => window.localStorage, key: storageKey, locks: navigator.locks,
  });
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) preview.checkStorage();
  });
  window.addEventListener('pageshow', () => preview.checkStorage());
  root.render(<Dashboard preview={preview}/>);
}
start().catch(() => root.render(<main className="wrap"><p className="storage-warning" role="alert">
  The dashboard couldn’t open its local storage. Allow browser storage and reopen this file.
</p></main>));
