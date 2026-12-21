import React,{useState} from "react";
import {actions,templates,newWorkflow,smsBlock,smsBody,smsConfirmation,createSmsReply,withSmsResult,smsStatus} from "./workflows.mjs";

const stepNames = {add_to_list:"List enrollment",collect_data:"Contact collection",pushtopco:"Planning Center",
  autoresponse:"Text reply",add_a_tag:"Tagging",wait:"Delay",send_email:"Email"};
const sermon = {keyword:"SERMON",revision:0};
const platforms = {facebook:"Facebook",instagram:"Instagram",sms:"SMS"};
// SERMON has a permanent destination and no editable keyword document.
function SermonText({data,request,setData,setBusy,busy}) {
  const [selected,setSelected] = useState(false);
  const [result,setResult] = useState("");
  async function submit() {
    if (busy || !selected || smsBlock(sermon,data) || !confirm(smsConfirmation(sermon))) return;
    setBusy("Checking…");
    try {
      const status = await createSmsReply(sermon,request);
      setData(withSmsResult(data,sermon.keyword,status));
      setResult(smsStatus[status]);
      setSelected(false);
    } finally {setBusy("");}
  }
  return <>
    <label><input type="checkbox" disabled={!!busy} checked={selected} onChange={e=>setSelected(e.target.checked)}/> SMS via Clearstream</label>
    {selected && <>
      <blockquote>CrossPointe Church: {smsBody(sermon)}</blockquote>
      <p>One reply per request. No list enrollment.</p>
      <button className="km-action" disabled={!!busy} onClick={submit}>Review SMS reply</button>
    </>}
    {result && <p role="status">{result}</p>}
  </>;
}

export function Library({data,open,refresh,saved,navigate,request,setData,busy,setBusy}) {
  const [search,setSearch] = useState("");
  const [channel,setChannel] = useState("");
  const [selected,select] = useState("");
  const social = new Map(data.workflows.map(w=>[w.keyword,w]));
  const texts = new Map((Array.isArray(data.sms?.rows)?data.sms.rows:[]).filter(w=>w?.keyword).map(w=>[w.keyword,w]));
  const names = Array.from(new Set(["SERMON",...social.keys(),...texts.keys(),...templates.map(t=>t.keyword)]));
  const list = names.map(word=>{
    const w = social.get(word);
    const t = templates.find(t=>t.keyword===word);
    const sms = texts.get(word);
    const channels = new Set(word==="SERMON"?["facebook","instagram"]:(w?.items||[]).map(i=>i.platform));
    if(sms)channels.add("sms");
    const desc = word==="SERMON"?"Linked video or latest sermon":w?actions[w.kind].title:t?.title||"Clearstream workflow";
    return {word,w,t,sms,channels,desc};
  }).filter(({word,channels,desc})=>(!channel||channels.has(channel)) &&
    (word+" "+desc).toLowerCase().includes(search.toLowerCase().trim()));
  return <fieldset className="km-library" disabled={!!busy}>
    <div className="km-top">
      <div><h2>All keywords</h2><p>Manage Facebook and Instagram replies and set up new SMS keywords in Clearstream.</p></div>
      {data.canEdit && <button className="primary" onClick={()=>open(newWorkflow())}>＋ New keyword</button>}
    </div>
    {saved && <p role={saved.warning?"alert":"status"} className={saved.warning?"notice":"saved"}>{saved.text}</p>}
    {(!data.sms || data.sms.partial) && <p className="notice">Clearstream couldn’t load. Existing SMS workflows are unchanged.</p>}
    <div className="km-controls">
      <input type="search" aria-label="Search keywords" placeholder="Search keywords or actions" value={search} onChange={e=>setSearch(e.target.value)}/>
      <select aria-label="Filter by channel" value={channel} onChange={e=>setChannel(e.target.value)}>
        <option value="">All channels</option>
        {Object.entries(platforms).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
      <button className="text" onClick={refresh}>Refresh</button>
    </div>
    <section className="km-catalog" aria-label="Keyword directory">
      <div className="km-row km-head"><span>Keyword</span><span>Social reply</span><span>Channels</span><span>SMS</span><span/></div>
      {list.map(({word,w,t,sms,channels,desc})=>{
        const isSermon = word==="SERMON";
        const expanded = selected===word;
        const blocked = smsBlock(w || {keyword:word},data);
        const available = !w || w.kind!=="newsletter" || data.newsletterEnabled;
        const state = isSermon ? "Sermon links" : w ?
          w.smsOnly?"Not set up":w.kind==="workflow"?"Paused draft":!w.active?"Paused":!available?"Signup closed":data.mode==="live"?"Enabled":data.mode==="test"?"Test only":"Ready · replies off" :
          t?"Template":"Not set up";
        const edit = isSermon ? "Manage sermon links" : w && !w.smsOnly ? data.canEdit?"Edit keyword":"View keyword" : "Set up social reply";
        return <article key={word}>
          <button className="km-row" aria-expanded={expanded} onClick={()=>select(expanded?"":word)}>
            <span className="km-word"><strong>{word}</strong><small>{desc}</small></span>
            <span className="km-state">{state}</span>
            <span className="km-tags">{[...channels].map(k=><span key={k} className={"km-"+k}>{platforms[k]}</span>)}{!channels.size&&"—"}</span>
            <span className="km-provider">{sms?"Clearstream":data.smsReview?.[word]?"Check setup":data.sms && !data.sms.partial?"Not set up":"Unavailable"}</span>
            <span className="km-chevron" aria-hidden="true">{expanded?"−":"+"}</span>
          </button>
          {expanded && <div className="km-detail">
            <div>
              <h3>Facebook &amp; Instagram</h3>
              <p>{isSermon?"A linked clip sends its own sermon. Other requests use the latest sermon.":w && !w.smsOnly?w.message:t?"Customize this template and choose which posts will trigger it.":"You can add a social reply without changing the text workflow."}</p>
              {w?.kind==="workflow" && <p><strong>{w.workflowName}</strong> · {w.workflowChannel==="sms"?"SMS":w.workflowChannel==="email"?"Email":"Channel required"} · Enrollment is off.</p>}
              {w && !w.smsOnly && <small>{w.items.length} selected {w.items.length===1?"post":"posts"}</small>}
              <div className="km-buttons">
                {(isSermon || (w && !w.smsOnly) || data.canEdit && /^[A-Z][A-Z0-9_]{1,23}$/.test(word)) &&
                  <button className="km-action" onClick={()=>isSermon?navigate("sermons"):open(w||newWorkflow(word))}>{edit}</button>}
                <button className="text" onClick={()=>navigate("analytics",word)}>View analytics →</button>
              </div>
            </div>
            <div><h3>SMS · Clearstream</h3>
              {sms ? <>
                <p>Managed in Clearstream. Saving or pausing a social reply leaves the existing text workflow unchanged.</p>
                <div className="km-tags">{sms.steps?.map(s=><span key={s}>{stepNames[s]||"Other step"}</span>)}</div>
              </> : blocked ? <p>{blocked}</p> : isSermon ?
                <SermonText {...{data,request,setData,busy,setBusy}}/> : <>
                  <p>Choose SMS in the keyword editor and review the reply before it goes live.</p>
                  <button className="km-action" onClick={()=>open(w||newWorkflow(word),true)}>Create SMS reply</button>
                </>}
            </div>
          </div>}
        </article>;
      })}
      {!list.length&&<p className="empty">No matching keywords. Try another search or channel.</p>}
    </section>
    <p className="hint">Channels show where a keyword is configured. Social replies and Clearstream run independently.</p>
  </fieldset>;
}
