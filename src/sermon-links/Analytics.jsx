import React,{useState,useEffect} from "react";
import {bounds,rangeFor,number,sections,channels,uses,previousRange,comparison} from "./analytics.mjs";
import {key,caption} from "./domain.mjs";

function Detail({title,rows,note}){
  return <section className="km-box"><h3>{title}</h3>
    {rows.map(([label,n])=><div className="km-figure" key={label}><span>{label}</span><b>{number(n)}</b></div>)}
    <p className="hint">{note}</p>
  </section>;
}

export function Analytics({user,request,filter,clips}) {
  const [{today,range}]=useState(()=>bounds(new URLSearchParams(location.search)));
  const [input,setInput]=useState(range);
  const [active,setActive]=useState(range);
  const [compare,setCompare]=useState(false);
  const [prior,setPrior]=useState(null);
  const [report,setReport]=useState(null);
  const [error,setError]=useState("");
  const [word,setWord]=useState(filter);
  const [channel,setChannel]=useState("");
  const [invalid,setInvalid]=useState("");
  useEffect(()=>{
    let current=true;
    setReport(null);setError("");
    request(user,{action:"analytics",...active}).then(r=>{
      if(current) setReport(r);
    }).catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[active,user,request]);
  useEffect(()=>{
    if(!compare || !report) return;
    let current=true;
    setPrior(null);
    request(user,{action:"analytics",...previousRange(report)}).then(
      data=>{if(current)setPrior(data);},
      ()=>{if(current)setPrior({error:true});}
    );
    return ()=>{current=false;};
  },[report,user,request,compare]);
  function apply(next){
    if(!next.start||!next.end||next.end>today||next.end<next.start || Date.parse(next.end)-Date.parse(next.start)>365*86400000){
      setInvalid("Select up to 366 days ending today or earlier.");return;
    }
    setInvalid("");setPrior(null);setInput(next);setActive({...next});
  }
  const rows = report?.rows || [];
  const opts = [...new Set([filter,word,...rows.map(r=>r.keyword)].filter(Boolean))].sort();
  const focus = word ? rows.find(r=>r.keyword===word) : report?.channels;
  const cards = sections(focus,channel);
  const max = Math.max(1,...cards.map(r=>r.uses||0));
  const top = (report?.top||[]).filter(p=>(!word||p.keyword===word)&&(!channel||p.platform===channel)).slice(0,8);
  const [labels,setLabels] = useState([]);
  const showPosts = top.length > 0;
  useEffect(()=>{
    if (!showPosts) return;
    let current = true;
    request(user,{action:"postLabels"}).then(r=>{
      if (current) setLabels(r.clips || []);
    }).catch(()=>{}); // The post ID remains available when Meta is offline.
    return ()=>{current=false;};
  },[showPosts,user,request]);
  const posts = new Map([...labels,...clips].map(c=>[key(c),c]));
  const outcomes = word ? focus : report?.outcomes;
  const sum = field => {
    const values=cards.filter(c=>c.k!=="sms").map(c=>c[field]).filter(Number.isSafeInteger);
    return values.length ? values.reduce((a,b)=>a+b,0) : null;
  };
  const rank = r => channel ? r[channel]?.uses : uses(r);
  const sorted = [...rows].sort((a,b)=>(rank(b)??-1)-(rank(a)??-1));
  const filtered = sorted.filter(r=>!word||word===r.keyword);
  return <div className="km-analytics">
    <div className="km-top"><div><h2>Keyword performance</h2><p>Compare requests and repeat use across channels. Dates use Central time.</p></div></div>
    <form className="km-controls km-dates" onSubmit={e=>{e.preventDefault();apply(input);}}>
      <label>From<input type="date" required max={today} value={input.start} onChange={e=>setInput({...input,start:e.target.value})}/></label>
      <label>Through<input type="date" required max={today} value={input.end} onChange={e=>setInput({...input,end:e.target.value})}/></label>
      <button className="km-action">Apply dates</button>
      <div className="km-shortcuts">{[["30","Last 30 days"],["last","Last month"],["year","Year to date"]].map(([k,t])=>
        <button type="button" key={k} onClick={()=>apply(rangeFor(k,today))}>{t}</button>)}</div>
    </form>
    {invalid && <p className="notice" role="alert">{invalid}</p>}
    {error && <p className="notice" role="alert">{error} <button onClick={()=>apply(active)}>Retry</button></p>}
    {!report && !error && <p className="placeholder" role="status">Loading keyword activity…</p>}
    {report && <>
      <div className="km-controls km-filters">
        <select aria-label="Select keyword" value={word} onChange={e=>setWord(e.target.value)}>
          <option value="">All keywords</option>{opts.map(keyword=><option key={keyword}>{keyword}</option>)}
        </select>
        <select aria-label="Select channel" value={channel} onChange={e=>setChannel(e.target.value)}>
          <option value="">All channels</option>{Object.entries(channels).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select>
        <button className="text" aria-pressed={compare} onClick={()=>{setCompare(!compare);setPrior(null);}}>
          {compare?"Hide comparison":"Compare with previous period"}
        </button>
        <small>{report.start} – {report.end}</small>
      </div>
      {compare && <p className="hint" role="status">{!prior?"Loading previous period…":prior.error?
        "Previous period unavailable.":"Comparing uses with "+prior.start+" – "+prior.end+". Comparisons require complete data for the channel."}</p>}
      {report.partial && <p className="notice">{!report.coverage.sms||report.coverage.smsPartial?"Clearstream data is incomplete. ":""}
        {report.coverage.socialError?"Social data unavailable. Try a shorter range. ":!report.coverage.social?"No social tracking for these dates. ":report.coverage.socialPaused?"Social replies are paused. Only live requests are counted. ":report.coverage.socialPartial?"Social coverage starts "+new Date(report.from).toLocaleDateString("en-US",{timeZone:"America/Chicago"})+". ":""}
        {report.coverage.catalogError?"Some saved keywords may be missing. ":""}
        {!report.coverage.outcomes?"Signup data unavailable. ":report.coverage.outcomesPartial?"Signup data is incomplete. ":""}Missing figures appear as a dash.</p>}
      {!focus && <p className="notice">No measured activity for this keyword in the selected period.</p>}
      <div className="km-cards">{cards.map(c=>
        <section className={"km-box km-"+c.k} key={c.k}>
          <h3>{c.label}</h3>
          <div className="km-number">{number(c.uses)} <small>uses</small></div>
          <div className="km-bar"><i style={{width:100*(c.uses||0)/max+"%"}}/></div>
          <p><b>{number(c.unique)}</b> distinct {c.k==="sms"?"phones":"accounts"} · <b>{number(c.repeat)}</b> repeat uses</p>
          {compare&&prior&&!prior.error&&<p className="km-comparison">{comparison(report,prior,c.k,word)}</p>}
        </section>)}</div>
      <p className="hint">Each channel counts its own senders once per period. One person may use multiple channels. A dash means unavailable.</p>
      <section className="km-box km-ranking">
        <div className="km-top"><h3>By keyword</h3>{word&&<button className="text" onClick={()=>setWord("")}>Show all keywords</button>}</div>
        <div className="km-scroll"><table><thead><tr><th>Keyword</th>
          {cards.map(c=><th key={c.k}>{c.label}<small>Uses / unique</small></th>)}
          {!channel&&<th>Known uses</th>}
        </tr></thead>
        <tbody>{filtered.map(r=><tr key={r.keyword}>
          <th scope="row"><button onClick={()=>setWord(r.keyword)}>{r.keyword}</button></th>
          {cards.map(({k})=><td key={k}>{number(r[k].uses)} <span>/ {number(r[k].unique)}</span></td>)}
          {!channel&&<td>{number(uses(r))}</td>}
        </tr>)}</tbody></table></div>
        {!filtered.length&&<p className="empty">No keyword breakdown available.</p>}
        <p className="hint">Select a keyword to see its results. Clearstream totals can include archived keywords.</p>
      </section>
      <div className="km-cards">
        {channel!=="sms"&&<Detail title="Social replies" rows={[["Comments",sum("comments")],["Direct messages",sum("dms")],
          ["Accepted by Meta",sum("accepted")],["Rejected by Meta",sum("failed")],["Unconfirmed",sum("unknown")]]}
          note="Meta acceptance doesn’t guarantee delivery."/>}
        {channel!=="sms"&&<Detail title="Link activity" rows={[
          ["Tracked links sent",sum("tracked")],["Links opened",sum("clicks")],
          ["Distinct accounts with opens",sum("uniqueOpens")]]}
          note="Each link counts once on the request date. We count the original recipient once per platform. Previews and forwarded links can count as opens."/>}
        {!channel&&<Detail title="Signup activity" rows={[["Confirmed emails",outcomes?.emails],["Text requests",outcomes?.smsRequests],
          ["Confirmed text signups",null],["Matched form submissions",outcomes?.forms]]}
          note="Retained signup choices use the form’s keyword label. They can include direct visits or tests. A text request doesn’t confirm a subscription."/>}
        {channel==="sms"&&<p className="hint">Clearstream supplies aggregate usage and distinct phone counts. Social reply and signup metrics are separate.</p>}
      </div>
      {channel!=="sms"&&<section className="km-box km-ranking">
        <h3>Top posts</h3>
        {top.map(p=>{const clip=posts.get(key(p));const name=clip?.caption?caption(clip):"Post "+p.mediaId;
          return <div className="km-figure" key={p.keyword+key(p)}><span>{channels[p.platform]} · {p.keyword} · {clip?.url?<a href={clip.url} rel="noreferrer" target="_blank">{name} ↗</a>:name}</span><b>{number(p.uses)} uses</b></div>;})}
        {!top.length&&<p className="hint">Rankings appear when a tracked comment matches a keyword.</p>}
      </section>}
    </>}
  </div>;
}
