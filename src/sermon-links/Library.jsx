import React,{useState} from "react";
import {actions,templates,newWorkflow,destination} from "./workflows.mjs";

const stepNames = {add_to_list:"List enrollment",collect_data:"Contact collection",pushtopco:"Planning Center",
  autoresponse:"Text reply",add_a_tag:"Tagging",wait:"Delay",send_email:"Email"};
const sermon = "https://central.crosspointe.tv/sermon";
const platforms = {facebook:"Facebook",instagram:"Instagram",sms:"SMS"};
function SmsSetup({data,word,workflow,request}) {
  const [result,setResult] = useState("");
  const [sending,setSending] = useState(false);
  const [done,setDone] = useState(false);
  const url = word==="SERMON" ? sermon : workflow && destination(workflow);
  if(!data.sms || data.sms.partial) return <p>Refresh the Clearstream catalog before setting up SMS.</p>;
  if(!/^[A-Z][A-Z0-9]{3,23}$/.test(word)) return <p>For SMS, use 4–24 letters or numbers, starting with a letter.</p>;
  if(!url) return <p>Save a social reply with a link to prepare a matching text.</p>;
  const text = word==="SERMON" ? "Watch the latest sermon here: "+url : "Here is your CrossPointe link: "+url;
  async function submit(){
    if(!confirm("Create a live "+word+" auto-reply on the church number ending in 4740? This sends the link on each new request. No list enrollment."))return;
    setSending(true);setResult("");
    try {
      const r = await request({action:"createSms",keyword:word,revision:workflow?.revision||0,confirm:word});
      if(r.status!=="verified") throw Error("Verify this keyword in Clearstream before retrying.");
      setDone(true);setResult("SMS reply verified. Refresh the catalog in two minutes.");
    } catch(e) {setResult(e.message);}
    finally {setSending(false);}
  }
  return <>
    <p>Text preview for a new keyword</p>
    <blockquote>CrossPointe Church: {text}</blockquote>
    <p>One reply per request. No list enrollment. Future social edits leave this text unchanged.</p>
    {data.sms.canCreateSms && data.canEdit && !done ?
      <button className="km-action" disabled={sending} onClick={submit}>{sending?"Checking…":"Create SMS reply"}</button> :
      !done && <small>New SMS setup requires an Integrations admin and activation in Central.</small>}
    {result && <p role="status">{result}</p>}
  </>;
}

export function Library({data,open,refresh,saved,navigate,request}) {
  const [search,setSearch] = useState("");
  const [channel,setChannel] = useState("");
  const [selected,select] = useState("");
  const social = new Map(data.workflows.map(w=>[w.keyword,w]));
  const texts = new Map((data.sms?.rows||[]).map(w=>[w.keyword,w]));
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
  return <div className="km-library">
    <div className="km-top">
      <div><h2>All keywords</h2><p>Set up social replies and see which words already work by text.</p></div>
      {data.canEdit && <button className="primary" onClick={()=>open(newWorkflow())}>＋ New keyword</button>}
    </div>
    {saved && <p role="status" className="saved">{saved}</p>}
    {!data.sms && <p className="notice">Clearstream couldn’t load. Existing SMS workflows are unchanged.</p>}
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
        const available = !w || w.kind!=="newsletter" || data.newsletterEnabled;
        const state = isSermon ? "Sermon links" : w ?
          w.kind==="workflow"?"Paused draft":!w.active?"Paused":!available?"Signup closed":data.mode==="live"?"Enabled":data.mode==="test"?"Test only":"Ready · replies off" :
          t?"Template":"Not set up";
        const edit = isSermon ? "Manage sermon links" : w ? data.canEdit?"Edit social reply":"View social reply" : "Set up social reply";
        return <article key={word}>
          <button className="km-row" aria-expanded={expanded} onClick={()=>select(expanded?"":word)}>
            <span className="km-word"><strong>{word}</strong><small>{desc}</small></span>
            <span className="km-state">{state}</span>
            <span className="km-tags">{[...channels].map(k=><span key={k} className={"km-"+k}>{platforms[k]}</span>)}{!channels.size&&"—"}</span>
            <span className="km-provider">{sms?"Clearstream":data.sms?"Not set up":"Unavailable"}</span>
            <span className="km-chevron" aria-hidden="true">{expanded?"−":"+"}</span>
          </button>
          {expanded && <div className="km-detail">
            <div>
              <h3>Facebook &amp; Instagram</h3>
              <p>{isSermon?"A linked clip sends its own sermon. Other requests use the latest sermon.":w?w.message:t?"Customize this template and choose which posts will trigger it.":"You can add a social reply without changing the text workflow."}</p>
              {w?.kind==="workflow" && <p><strong>{w.workflowName}</strong> · {w.workflowChannel==="sms"?"SMS":w.workflowChannel==="email"?"Email":"Channel required"} · Enrollment is off.</p>}
              {w && <small>{w.items.length} selected {w.items.length===1?"post":"posts"}</small>}
              <div className="km-buttons">
                {(isSermon || w || data.canEdit && /^[A-Z][A-Z0-9_]{1,23}$/.test(word)) &&
                  <button className="km-action" onClick={()=>isSermon?navigate("sermons"):open(w||newWorkflow(word))}>{edit}</button>}
                <button className="text" onClick={()=>navigate("analytics",word)}>View analytics →</button>
              </div>
            </div>
            <div><h3>SMS · Clearstream</h3>
              {sms ? <>
                <p>Managed in Clearstream. Saving or pausing a social reply leaves the existing text workflow unchanged.</p>
                <div className="km-tags">{sms.steps.map(s=><span key={s}>{stepNames[s]||"Other step"}</span>)}</div>
              </>:w?.kind==="workflow" ? <p>This draft uses a guest opt-in page. SMS keyword setup is unavailable for this action.</p> : <SmsSetup data={data} word={word} workflow={w} request={request}/>}
            </div>
          </div>}
        </article>;
      })}
      {!list.length&&<p className="empty">No matching keywords. Try another search or channel.</p>}
    </section>
    <p className="hint">Channels show where a keyword is configured. Social replies and Clearstream run independently.</p>
  </div>;
}
