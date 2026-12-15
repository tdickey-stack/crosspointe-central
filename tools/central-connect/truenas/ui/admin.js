'use strict';
const $ = selector => document.querySelector(selector);
const paired = Boolean($('#username'));
const locationName = paired ? 'Gringotts' : 'this Mac';
const content = $('#content');
const feedback = $('#feedback');
const modal = $('#confirm');
const views = {overview:'Campus overview',devices:'Devices',visits:'Visit history',system:'System settings',history:'Change history'};
const lengths = [10,20,30,45];
const fmt = options => new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',...options});
const date = fmt({month:'short',day:'numeric',year:'numeric'});
const clock = fmt({hour:'numeric',minute:'2-digit'});
const stamp = fmt({month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const weekday = fmt({weekday:'short'});
const fromDate = iso => new Date(iso+'T12:00:00Z');
const deviceName = token => (token.startsWith('phone-') ? 'Phone ' : 'Tablet ') + serial(token);
const adultName = token => 'Adult ' + serial(token);
const serial = token => String(Number(token.split('-')[1])+1).padStart(3,'0');
const duration = v => (v.end-v.start)/60000;
let session, expiryTimer, state, currentView, pending;
let devices, visits, page, rows, columns;

function el(tag,cls,text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function group(tag,cls,...children) {
  const node = el(tag,cls);
  node.append(...children);
  return node;
}
function link(text,url) {
  const node = el('a','text',text);
  node.href = url;
  return node;
}
function button(text,act,cls='text') {
  const node = el('button',cls,text);
  node.type = 'button';
  node.addEventListener('click',act);
  return node;
}
function selector(label,options) {
  const node = el('select');
  node.setAttribute('aria-label',label);
  for (const [value,text] of options) node.add(new Option(text,value));
  return node;
}
function panel(title,subtitle,action) {
  const head = group('div','section-head',group('div','',el('h2','',title),el('p','',subtitle)));
  if (action) head.append(action);
  return group('section','panel',head);
}
const badge = (text,tone='') => el('span','badge '+tone,text);
const line = (label,detail,value) => group('div','line',group('div','',el('dt','',label),el('dd','',detail)),value);
function notice(text='',error=false) {
  feedback.className = error ? 'error' : '';
  feedback.hidden = !text;
  feedback.textContent = text;
}
function lock(message='') {
  clearTimeout(expiryTimer);
  session = state = devices = visits = pending = rows = columns = undefined;
  modal.close();
  $('#workspace').hidden = $('#logout').hidden = true;
  $('#login').hidden = false;
  $('#login-error').textContent = message;
  content.replaceChildren();
  $('#code').value = '';
  $('#code').focus();
}
async function api(path,body) {
  const headers = {};
  if (session) headers.Authorization = 'Bearer ' + session;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/admin/'+path,{
    method:body?'POST':'GET', headers, body:JSON.stringify(body),cache:'no-store',redirect:'error',
  });
  const data = await response.json();
  if (response.status === 401 && session) lock('Session expired. Sign in again.');
  if (!response.ok) throw Error(data.error || 'Request failed');
  return data;
}
$('#sign-in').addEventListener('submit',async event=>{
  event.preventDefault();
  $('#sign-in button').disabled = true;
  try {
    const result = await api('login',paired ? {username:$('#username').value.trim(),password:$('#code').value} : {code:$('#code').value});
    session = result.session;
    $('#code').value = '';
    expiryTimer = setTimeout(()=>lock('Session expired. Sign in again.'),Math.max(0,result.expires-Date.now()));
    state = await api('state');
    $('#login').hidden = true;
    $('#workspace').hidden = $('#logout').hidden = false;
    render();
  } catch (error) { lock(error.message); }
  finally { $('#sign-in button').disabled = false; }
});
$('#logout').onclick = async () => {
  try { await api('logout',{}); lock(); }
  catch { lock('Signed out here. The server could not confirm sign-out. Sign in again to replace the previous session.'); }
};
function confirmChange(change,title,detail,action) {
  pending = change;
  $('#confirm-title').textContent = title;
  $('#impact').textContent = detail;
  $('#apply').textContent = action;
  modal.showModal();
}
$('#cancel').onclick = () => modal.close();
$('#apply').onclick = async () => {
  const change = pending, before = state.week.totals.unique;
  $('#apply').disabled = true;
  const sid = session;
  try {
    const next = await api('change',change);
    if (sid !== session) return;
    state = next;
    modal.close();
    render(currentView === 'devices' && change.device !== undefined);
    const message = change.minutes ? 'Minimum visit saved.' : deviceName(change.device) + (change.paused ? ' paused.' : ' resumed.');
    const count = state.week.totals.unique;
    notice(message + (before === count ? ' Weekly unique adults remain at '+count+'.' : ' Weekly unique adults changed from '+before+' to '+count+'.'));
  } catch (error) { modal.close(); notice(error.message,true); }
  finally { $('#apply').disabled = false; }
};
function metric(label,value,detail) {
  return group('article','metric',el('h2','',label),el('b','',value),el('p','small',detail));
}
function chart() {
  const max = Math.max(1,...state.week.days.map(day=>day.unique));
  const chart = el('div','chart');
  for (const day of state.week.days) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('viewBox','0 0 64 145');
    svg.setAttribute('preserveAspectRatio','none');
    const rect = document.createElementNS(svg.namespaceURI,'rect');
    const height = 140 * day.unique/max;
    for (const [key,value] of Object.entries({x:9,y:145-height,width:46,height,rx:4})) rect.setAttribute(key,value);
    svg.append(rect);
    chart.append(group('div','column',el('b','',day.unique),svg,weekday.format(fromDate(day.date))));
  }
  return chart;
}
function overview() {
  const active = state.devices.filter(d=>!d.paused).length;
  const totals = state.week.totals;
  content.append(group('div','metrics',
    metric('Unique adults',totals.unique,'Counted once per week'),
    metric('Repeat visitors',totals.multipleDays,'On two or more days'),
    metric('Person-days',totals.personDays,'One per adult per day'),
    metric('Active devices',active,'Of '+devices.size+' enrolled')));
  const daily = panel('Daily campus visits','Unique adults · '+state.minimumMinutes+' min minimum', link('View visits →','#visits'));
  daily.append(chart());
  const system = panel('System status',paired ? 'Gringotts simulation' : 'Local simulation',link('Settings →','#system'));
  system.append(group('dl','',
    line('SQLite database','Schema v'+state.schema,badge('Ready','good')),
    line('Guest Wi-Fi','UniFi collection is off',badge('Disconnected')),
    line('Planning Center','Profile matching is off',badge('Disconnected')),
    line('Scoreboard','Six weekly measures',badge('Sample only'))));
  content.append(group('div','grid',daily,system));
  const recent = panel('Latest sample visits','One row per device session, including short visits.',link('All visits →','#visits'));
  recent.append(table(visitColumns(),visits.slice(0,4)));
  content.append(recent);
}
function changeDevice(d) {
  const action = d.paused ? 'Resume' : 'Pause';
  const node = button(action,()=>confirmChange({device:d.device,paused:!d.paused},
    action+' '+deviceName(d.device)+'?', 'This '+(d.paused?'includes':'excludes')+' its visits when recalculating the fictional week. Its history stays visible. Wi-Fi access is unchanged.',action+' device'));
  node.setAttribute('aria-label',action+' '+deviceName(d.device));
  return node;
}
function deviceColumns() {
  return [
    ['Device',d=>el('strong','',deviceName(d.device))],
    ['Linked to',d=>adultName(d.participant)],
    ['Last seen',d=>d.last ? stamp.format(d.last) : '—'],
    ['Sessions',d=>d.count],
    ['Status',d=>d.paused ? badge('Paused','warn') : badge('Active','good')],
    ['Action',changeDevice],
  ];
}
const statusOf = v => devices.get(v.device).paused ? 'Paused' : duration(v) >= state.minimumMinutes ? 'Qualifies' : 'Too short';
function visitColumns() {
  return [
    ['Participant',v=>el('strong','',adultName(v.participant))],
    ['Device',v=>deviceName(v.device)],
    ['First seen',v=>stamp.format(v.start)],
    ['Last seen',v=>clock.format(v.end)],
    ['Length',v=>duration(v)+' min'],
    ['Status',v=>badge(statusOf(v),{Qualifies:'good',Paused:'warn'}[statusOf(v)])],
  ];
}
function table(fields,items) {
  const head = group('tr','',...fields.map(([label])=>el('th','',label)));
  const body = el('tbody');
  for (const item of items) {
    const tr = el('tr');
    for (const [label,format] of fields) {
      const cell = group('td','',format(item));
      cell.dataset.label = label;
      tr.append(cell);
    }
    body.append(tr);
  }
  return group('div','scroller',group('table','',group('thead','',head),body));
}
function showPage() {
  const target = $('#results');
  const total = Math.ceil(rows.length/10);
  page = Math.min(page,Math.max(0,total-1));
  const offset = page*10;
  target.replaceChildren();
  if (!rows.length) return target.append(el('p','empty','No matching records. Try another search or filter.'));
  const previous = button('Previous',()=>{page--; showPage();},'outline');
  const next = button('Next',()=>{page++; showPage();},'outline');
  previous.disabled = !page;
  next.disabled = page+1 === total;
  target.append(table(columns,rows.slice(offset,offset+10)),
    group('div','pager', (offset+1)+'–'+Math.min(offset+10,rows.length)+' of '+rows.length,
    group('div','actions',previous,next)));
}
function listing(isVisits,keep) {
  const items = isVisits ? visits : [...devices.values()];
  const box = isVisits ? panel('Device sessions','At least '+state.minimumMinutes+' minutes qualifies. Each adult counts once per day across their devices.') :
    panel('Enrolled devices','Pausing a device removes its contribution from the sample week and preserves its history.');
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Search by adult or device';
  search.setAttribute('aria-label',search.placeholder);
  const status = selector('Filter by status',[['','All statuses'],...(isVisits ? ['Qualifies','Too short','Paused'] : ['Active','Paused']).map(x=>[x,x])]);
  const day = selector('Filter by day',[['','All days'],...state.week.days.map(d=>[date.format(fromDate(d.date)),weekday.format(fromDate(d.date))])]);
  const filters = group('div','filters',search,status);
  if (isVisits) filters.append(day);
  if (keep) {
    search.value = $('#content input').value;
    status.value = $('#content select').value;
  }
  const result = el('div');
  result.id = 'results';
  box.append(filters,result);
  content.replaceChildren(box);
  columns = isVisits ? visitColumns() : deviceColumns();
  function filter() {
    const term = search.value.trim().toLowerCase();
    rows = items.filter(x=>{
      const st = isVisits ? statusOf(x) : x.paused ? 'Paused' : 'Active';
      return (!status.value || st === status.value) && (!day.value || date.format(x.start) === day.value) &&
        (deviceName(x.device)+' '+adultName(x.participant)).toLowerCase().includes(term);
    });
    showPage();
  }
  filters.oninput = ()=>{page=0;filter();};
  filter();
}
function system() {
  const policy = panel('Attendance rules','Applies to the sample week and the Scoreboard preview.');
  const minutes = selector('Minimum visit length',lengths.map(m=>[m,m+' min']));
  minutes.value = state.minimumMinutes;
  const save = button('Save',()=>confirmChange({minutes:Number(minutes.value)},'Update minimum visit?',
    'Recalculate the sample week using '+minutes.value+' continuous minutes on one device. This is saved on '+locationName+'.','Save setting'),'primary');
  save.disabled = true;
  minutes.onchange = ()=>{save.disabled = Number(minutes.value) === state.minimumMinutes;};
  policy.append(group('dl','',
    line('Minimum visit','Five-minute sample intervals',group('div','actions',minutes,save)),
    line('Reporting week','Sunday through Saturday','Chicago time'),
    line('Counting rule','Multiple devices for one adult count once per day.',badge('Deduplicated'))));
  const health = panel('Service health','Checked when this view was loaded.',button('Refresh',async()=>{
    const sid = session;
    try { const next = await api('state'); if (session === sid) {state=next; render(); notice('Service and storage verified.');} }
    catch (e) { notice(e.message,true); }
  }));
  health.append(group('dl','',line('Database','Private SQLite file · Schema v'+state.schema,badge('Ready','good')),
    line(paired ? 'Gringotts' : 'Local service','Started '+stamp.format(new Date(state.startedAt)), 'v'+state.version),
    line('Starts','Includes this session',String(state.starts))));
  const integrations = panel('Integrations','This build has no live credentials or connections.');
  const download = link('Download JSON ↓','/api/report.json?minutes='+state.minimumMinutes);
  download.download = 'sample.json';
  integrations.append(group('dl','',
    line('UniFi','Guest Wi-Fi and the captive portal are unchanged.',badge('Disconnected')),
    line('Planning Center','Sample adult numbers have no link to real profiles.',badge('Disconnected')),
    line('Central Scoreboard','Six aggregate measures available for the sample week. Publishing is off.',download)));
  content.append(group('div','grid',policy,health),integrations);
}
function historyView() {
  const box = panel('Administrator actions','Changes saved to '+locationName+'. Times are shown in Chicago time.');
  content.append(box);
  if (!state.audit.length) return box.append(el('p','empty','No changes yet. Saved settings and device actions will appear here.'));
  const target = el('div');
  target.id = 'results';
  box.append(target);
  rows = state.audit;
  columns = [['Date',a=>date.format(a.at)],['Time',a=>clock.format(a.at)],
    ['Action',a=>({minimum:'Minimum visit saved',pause:'Device paused',resume:'Device resumed'})[a.action]],
    ['Value',a=>a.action==='minimum'?a.target+' min':deviceName(a.target)]];
  if (paired) columns.push(['Administrator',a=>a.actor]);
  showPage();
}
function render(keep=false) {
  if (!session || !state) return;
  const key = location.hash.slice(1);
  currentView = Object.hasOwn(views,key) ? key : 'overview';
  if (!keep) {page=0;content.replaceChildren();}
  notice();
  devices = new Map(state.devices.map(d=>[d.device,{...d,count:0,last:0}]));
  visits = state.visits.slice().sort((a,b)=>b.start-a.start);
  for (const v of visits) {
    const d = devices.get(v.device);
    d.count++;
    d.last = Math.max(d.last,v.end);
  }
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === '#'+currentView) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  $('#title').textContent = views[currentView];
  const days = state.week.days;
  $('#context').textContent = (paired?'Gringotts · ':'')+'Sample week · '+date.formatRange(fromDate(days[0].date),fromDate(days[6].date));
  $('#board').href = '/scoreboard?minutes='+state.minimumMinutes+'&gap=0';
  $('#health').className = 'dot';
  $('#health').textContent = (paired ? 'Gringotts · '+state.actor+' · v' : 'Local database ready · v')+state.version;
  if (currentView==='overview') overview();
  if (currentView==='devices' || currentView==='visits') listing(currentView==='visits',keep);
  if (currentView==='system') system();
  if (currentView==='history') historyView();
}
window.addEventListener('hashchange',()=>{modal.close();render();window.scrollTo(0,0);});
window.addEventListener('pageshow',e=>{if(e.persisted) lock();});
