export const channels = {sms:"SMS",facebook:"Facebook",instagram:"Instagram"};
export const number = n => Number.isSafeInteger(n) && n>=0 ? n.toLocaleString("en-US") : "—";
export function rangeFor(preset, today) {
  const shift = (s,d) => new Date(Date.parse(s+"T12:00:00Z")+d*86400000).toISOString().slice(0,10);
  const previous = shift(today.slice(0,8)+"01",-1);
  if(preset==="last") return {start:previous.slice(0,8)+"01",end:previous};
  if(preset==="year") return {start:today.slice(0,4)+"-01-01",end:today};
  return {start:shift(today,-29),end:today};
}
export function bounds(query,now=new Date()){
  const today = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Chicago"}).format(now);
  const start = query.get("start"), end = query.get("end");
  const range = /^20\d\d-\d\d-\d\d$/.test(start) && /^20\d\d-\d\d-\d\d$/.test(end) ?
    {start,end} : rangeFor("30",today);
  return {today,range};
}
export function uses(row) {
  const values = Object.keys(channels).map(k=>row[k]?.uses).filter(Number.isSafeInteger);
  return values.length ? values.reduce((a,b)=>a+b,0) : null;
}
export function sections(totals,channel) {
  return Object.entries(channels).filter(([k])=>!channel||channel===k).map(([k,label])=>{
    const r=totals?.[k]||{};
    const repeat = Number.isSafeInteger(r.unique)&&Number.isSafeInteger(r.uses)&&r.uses>=r.unique ? r.uses-r.unique : null;
    return {k,label,...r,repeat};
  });
}

// Calendar months compare to calendar months. Custom windows use equal days.
export function previousRange({start,end}) {
  const day = 86400000;
  const before = new Date(Date.parse(start)-day).toISOString().slice(0,10);
  if(start.endsWith("-01") && start.slice(0,7)===end.slice(0,7) &&
    new Date(Date.parse(end)+day).getUTCDate()===1) {
    return {start:before.slice(0,8)+"01",end:before};
  }
  const length = Date.parse(end)-Date.parse(start)+day;
  return {start:new Date(Date.parse(start)-length).toISOString().slice(0,10),end:before};
}

export function comparison(current,previous,channel,word) {
  const reading = report => {
    if(channel==="sms" ? report.coverage.smsPartial : report.coverage.socialPartial) return null;
    const source = word ? report.rows.find(row=>row.keyword===word) : report.channels;
    return source?.[channel]?.uses;
  };
  const a=reading(current), b=reading(previous);
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)) return "Comparison unavailable";
  if(a===b) return "Same as the previous period";
  return number(Math.abs(a-b))+(a>b?" more":" fewer")+" · Previously "+number(b);
}
