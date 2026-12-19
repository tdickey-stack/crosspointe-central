import React, {useEffect, useId, useRef, useState} from 'react';
import {frequency, length, shift} from './dashboard-model.mjs';

const glyphs = {
  Registrations: 'M8 5H5a1 1 0 0 0-1 1v15h16V6a1 1 0 0 0-1-1h-3M8 3h8v4H8zM8 14l3 3 5-6',
  Overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  People: 'M15.5 20v-1.6c0-2.7-2.4-4.4-6.5-4.4s-6.5 1.7-6.5 4.4V20 M12.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4a3.5 3.5 0 0 1 0 7M18 14q4 1 3.5 6',
  Reports: 'M3 3v18h18M8 16v-5m5 5V5m5 11V8',
  Scoreboard: 'M3 4h18v14H3z M8 21h8M12 18v3M7 9h1v4M15 9h2v4h-2z',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M8 14h1m3 0h1m3 0h1M8 17h1m3 0h1',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  new: 'M15 20v-1.5C15 12 2 12 2 18.5V20M12 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M18.5 7v7M15 10.5h7',
  repeat: 'M3 11V9a3 3 0 0 1 3-3h14l-3-3M20 6l-3 3M21 13v2a3 3 0 0 1-3 3H4l3-3M4 18l3 3',
  down: 'M6 9l6 6 6-6', right: 'M9 6l6 6-6 6', left: 'M15 6l-6 6 6 6',
  close: 'M5 5l14 14M19 5L5 19', arrow: 'M4 12h16M14 6l6 6-6 6',
  export: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 16v-5h-1M12 8h.01',
  print: 'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1',
  device: 'M7 2h10q1 0 1 1v18q0 1-1 1H7q-1 0-1-1V3q0-1 1-1M11 18h2',
};
export function Icon({name, size = 18}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round"><path d={glyphs[name]}/></svg>;
}

export const num = n => n.toLocaleString('en-US');
const formatter = options => new Intl.DateTimeFormat('en-US', {timeZone: 'UTC', ...options});
const short = formatter({month: 'short', day: 'numeric'});
const full = formatter({month: 'short', day: 'numeric', year: 'numeric'});
export const dateText = (date, year = false) => (year ? full : short).format(Date.parse(date));
export function span({start, end}, year = false) {
  if (start === end) return dateText(start, year);
  const crossesYear = start.slice(0, 4) !== end.slice(0, 4);
  return dateText(start, crossesYear) + ' – ' + dateText(end, year || crossesYear);
}

export function Units({unit, setUnit}) {
  return <div className="units" role="group" aria-label="Group by">
    {['day', 'week', 'month'].map(key =>
      <button key={key} aria-pressed={unit === key} onClick={() => setUnit(key)}>{key}</button>)}
  </div>;
}

export function Dialog({title, close, children, drawer = false}) {
  const dialog = useRef();
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog className={drawer ? 'drawer' : ''} aria-labelledby="dialog-title" ref={dialog}
    onCancel={close} onClick={e => {if (e.target === dialog.current) close();}}>
    <div className="inside">
      <div className="line"><h2 id="dialog-title">{title}</h2>
        <button className="icon" aria-label="Close" onClick={close}><Icon name="close"/></button></div>
      {children}
    </div>
  </dialog>;
}

const colors = ['#ef3b2d', '#227b75', '#4c68bd', '#d58c22'];
const cards = [
  ['unique', 'Unique adults', 'People'],
  ['firstSeen', 'First seen', 'new'],
  ['returning', 'Returning', 'repeat'],
  ['personDays', 'Person-days', 'calendar'],
];

// Horizontal control handles keep the interpolated line within adjacent values.
function line(points) {
  return points.map(([x, y], i) => {
    if (!i) return 'M' + x + ',' + y;
    const [lastX, lastY] = points[i - 1];
    const d = (x - lastX) / 3;
    return 'C' + [lastX + d, lastY, x - d, y, x, y].join(',');
  }).join(' ');
}

function Spark({values}) {
  const id = useId();
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const scale = Math.max(1, Math.max(...values) - min);
  const path = line(values.map((v, i) => [100 * i / (values.length - 1), 34 - (v - min) * 29 / scale]));
  return <svg aria-hidden="true" viewBox="0 0 100 44" className="spark">
    <defs><linearGradient id={id} x2="0" y2="1"><stop stopColor="currentColor" stopOpacity=".22"/>
      <stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient></defs>
    <path d={path + 'V44H0Z'} fill={'url(#' + id + ')'}/>
    <path d={path} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/>
  </svg>;
}

function Delta({value, old}) {
  if (old == null) return <small>No earlier full period</small>;
  const diff = value - old;
  const percent = old ? Math.abs(100 * diff / old).toFixed(1) + '%' : num(Math.abs(diff));
  return <small><b className={diff > 0 ? 'up' : diff < 0 ? 'drop' : ''}>
    {diff > 0 ? '↑ ' : diff < 0 ? '↓ ' : ''}{diff ? percent : 'No change'}</b> vs. {num(old)} prior</small>;
}

export function Cards({current, prior, buckets, open}) {
  return <div className="kpis">{cards.map(([key, label, icon], i) =>
    <button key={key} className="panel kpi" style={{'--color': colors[i]}} onClick={() => open(key)}>
      <span className="metric"><Icon name={icon} size={19}/>{label}</span>
      <strong>{num(current.totals[key])}</strong>
      <Spark values={buckets.map(b => b.totals[key])}/>
      <Delta value={current.totals[key]} old={prior?.totals[key]}/>
    </button>)}</div>;
}

export function Frequency({current, open}) {
  const total = current.totals.unique;
  let cursor = 0;
  return <section className="panel frequency">
    <h2>Visit frequency</h2>
    <div className="ring">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r="51" stroke="#eef1f5"/>
        {current.distribution.map((n, i) => {
          const offset = cursor;
          const pct = total ? n / total * 100 : 0;
          cursor += pct;
          const gap = pct === 100 ? 0 : Math.min(.62, pct * .25);
          return n > 0 && <circle key={i} cx="60" cy="60" r="51" pathLength="100"
            stroke={colors[i]} strokeDasharray={(pct - gap) + ' 100'} strokeDashoffset={-offset}/>;
        })}
      </svg>
      <div><strong>{num(total)}</strong><span>adults</span></div>
    </div>
    {frequency.map(({label}, i) => {
      const count = current.distribution[i];
      return <button key={label} onClick={() => open(label)} className="band">
        <i style={{background: colors[i]}}/>{label}<b>{num(count)}</b>
        <span>{total ? (100 * count / total).toFixed(1) : 0}%</span><Icon name="right" size={13}/>
      </button>;
    })}
  </section>;
}

export function Trend({buckets, unit, setUnit, range, prior, inspect}) {
  const box = useRef();
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(220, entry.contentRect.width)));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const left = 37, right = width - 22, top = 17, bottom = 208;
  const count = buckets.length;
  const spacing = (right - left) / Math.max(1, count - 1);
  const x = i => count > 1 ? left + i * spacing : (right + left) / 2;
  const values = buckets.flatMap(b => b.prior ? [b.totals.unique, b.prior.unique] : [b.totals.unique]);
  const high = Math.max(...values), low = Math.min(...values);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 150, 200, 250].find(s =>
    Math.ceil(high / s) - Math.floor(low / s) <= 4) || 500;
  const base = Math.max(0, Math.ceil(high / step) - 4) * step;
  const y = n => bottom - (n - base) * (bottom - top) / (4 * step);
  const path = key => line(buckets.map((b, i) => [x(i), y(b[key].unique)]));
  const stride = Math.max(1, Math.ceil(64 / spacing));
  const selected = hover != null && buckets[hover];
  const dots = spacing > 20 || count === 1;

  return <section className="panel trend">
    <div className="line"><h2>Attendance trend</h2><Units {...{unit, setUnit}}/></div>
    <div className="legend"><span>Unique adults</span>{prior && <span>Previous period</span>}</div>
    <div ref={box} className="chart">
      <svg viewBox={'0 0 ' + width + ' 248'} role="img" aria-label={'Unique adults per ' + unit + '. Select a point to see details.'}>
        {Array.from({length: 5}, (_, i) => base + step * i).map(n =>
          <g key={n}><text x={left - 11} y={y(n) + 4} textAnchor="end">{n}</text>
            <line x1={left} x2={right} y1={y(n)} y2={y(n)} stroke="#dde2e9" strokeDasharray="4 4"/></g>)}
        <defs><linearGradient id="tint" x2="0" y2="1">
          <stop stopColor="#ef3b2d" stopOpacity=".18"/><stop offset="1" stopColor="#ef3b2d" stopOpacity=".01"/>
        </linearGradient></defs>
        {count > 1 && <path d={path('totals') + 'V' + bottom + 'H' + left + 'Z'} fill="url(#tint)"/>}
        {prior && <path d={path('prior')} stroke="#95a4b8" fill="none" strokeDasharray="5 5" strokeWidth="2"/>}
        <path d={path('totals')} stroke="#ef3b2d" fill="none" strokeWidth={spacing < 5 ? 1.5 : 3}/>
        {selected && <line x1={x(hover)} x2={x(hover)} y1={top} y2={bottom} stroke="#818899" strokeDasharray="2 3"/>}
        {buckets.map((b, i) => <g key={b.start}>
          {((i % stride === 0 && i <= count - 1 - stride) || i === count - 1) &&
            <text x={x(i)} y="236" textAnchor="middle">{unit === 'month' ? dateText(b.start).split(' ')[0] : dateText(b.start)}</text>}
          {b.prior && (count === 1 || i === hover) && <circle cx={x(i)} cy={y(b.prior.unique)} r="4" fill="#95a4b8"/>}
          {(dots || i === hover) && <circle cx={x(i)} cy={y(b.totals.unique)} r={i === hover ? 5 : 3.7}
            fill="white" stroke="#ef3b2d" strokeWidth="2.4"/>}
        </g>)}
      </svg>
      <div className="plot" style={{left, right: width - right}}
        onMouseLeave={() => setHover(null)} onBlur={() => setHover(null)}>
        {buckets.map((b, i) => <button key={b.start} onFocus={() => setHover(i)} onMouseEnter={() => setHover(i)}
          aria-label={span(b, true) + ', ' + b.totals.unique + ' adults'} tabIndex={i === (hover ?? 0) ? 0 : -1}
          onKeyDown={e => {
            if (e.key === 'ArrowRight') e.currentTarget.nextElementSibling?.focus();
            if (e.key === 'ArrowLeft') e.currentTarget.previousElementSibling?.focus();
          }}
          onClick={() => inspect(b)}/>)}
      </div>
      {selected && <div className="tooltip" style={{left: Math.min(width - 192, Math.max(0, x(hover) - 96))}}>
        <b>{span(selected, true)}</b><div>{num(selected.totals.unique)} adults</div>
        {selected.prior && <small>{selected.prior.unique} prior · {span({start: shift(selected.start, -length(range)), end: shift(selected.end, -length(range))})}</small>}
      </div>}
    </div>
    <p className="caption">{prior ? 'Compared with ' + span(prior, true) : 'No full previous period available'} · Central time</p>
  </section>;
}

export function Weekdays({current}) {
  const max = Math.max(1, ...current.weekdays);
  return <section className="panel weekdays">
    <h2>Person-days by weekday</h2>
    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((label, i) =>
      <div key={label}><span>{label}</span>
        <div><i style={{width: current.weekdays[i] / max * 100 + '%'}}/></div>
        <b>{num(current.weekdays[i])}</b>
      </div>)}
  </section>;
}
