import React,{useState} from "react";
import {actions,templates,newWorkflow,socialChannels,selectedChannels,channelNames,smsBlock,smsBody,smsConfirmation,createSmsReply,withSmsResult,smsStatus,hasSermonReply} from "./workflows.mjs";

const stepNames = {add_to_list:"List enrollment",collect_data:"Contact collection",pushtopco:"Planning Center",
  autoresponse:"Text reply",add_a_tag:"Tagging",wait:"Delay",send_email:"Email",
  remove_from_list:"Remove from list",add_tag:"Add tag",remove_tag:"Remove tag",planning_center:"Planning Center"};
const sermon = {keyword:"SERMON",revision:0};
const platforms = {...socialChannels,sms:"SMS"};
// SERMON texts always point to the latest sermon, independent of the social reply.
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

function ClearstreamDelete({word,request,data,setData,setBusy,busy,notify}) {
  const [choices,setChoices] = useState(null);
  const [error,setError] = useState("");
  const [uncertain,setUncertain] = useState(false);
  async function review() {
    if (busy || uncertain) return;
    setBusy("Checking Clearstream…"); setError("");
    try {
      const result = await request({action:"reviewSmsDelete",keyword:word});
      if (result?.keyword!==word || !result.choices?.length) throw Error("Refresh the directory before deleting.");
      setChoices(result.choices);
    } catch (err) {setError(err.message);}
    finally {setBusy("");}
  }
  async function remove({id,number,version}) {
    if (busy || uncertain || !confirm("Delete "+word+" from Clearstream on "+number+"?"+
      "\n\nThis removes the entire text workflow for this number. Central replies and other numbers will stay unchanged."+
      "\n\nYou can’t undo this in Central.")) return;
    setBusy("Deleting from Clearstream…"); setError("");
    try {
      const result = await request({action:"deleteSms",keyword:word,confirm:word,id,number,version});
      if (result?.status!=="deleted" || result.keyword!==word || result.id!==id) throw Error();
      const remaining = choices.filter(choice=>choice.id!==id);
      const rows = data.sms.rows.filter(row=>row.keyword!==word);
      if (remaining.length) rows.push({keyword:word,steps:[...new Set(remaining.flatMap(c=>c.steps))]});
      setChoices(null);
      setData({...data,sms:{...data.sms,rows},...(result.needsReview ?
        {smsReview:{...data.smsReview,[word]:true}} : {})});
      notify(word+" was deleted from Clearstream on "+number+". Central replies are unchanged."+
        (result.needsReview?" An earlier SMS setup still needs manual review before reuse.":""),!!result.needsReview);
    } catch (err) {
      setChoices(null);
      const blocked = [400,401,403,409].includes(err.status);
      setUncertain(!blocked);
      setError(blocked ? err.message : "Deletion unconfirmed. Check Clearstream before continuing.");
    } finally {setBusy("");}
  }
  return <div className="km-delete-sms">
    {choices ? <>
      <h3>Delete {word} from Clearstream?</h3>
      <p>Choose which number should stop responding to {word}. This deletes the keyword’s entire workflow on that number.</p>
      {choices.map(choice=><div className="km-delete-choice" key={choice.id}>
        <strong>{choice.number}</strong>
        <small>{choice.optIn ? "Opt-in enabled" : "No opt-in"} · {choice.steps.map(s=>stepNames[s]||"Other step").join(" → ") || "No steps"}</small>
        <button className="km-action km-delete" onClick={()=>remove(choice)}>Delete on {choice.number}</button>
      </div>)}
      <button className="text" onClick={()=>setChoices(null)}>Cancel</button>
    </> : <button className="km-delete" disabled={uncertain} onClick={review}>Delete from Clearstream</button>}
    {error && <p className="notice" role="alert">{error}</p>}
  </div>;
}

export function Library({data,open,refresh,saved,setSaved,navigate,request,setData,busy,setBusy}) {
  const [search,setSearch] = useState("");
  const [channel,setChannel] = useState("");
  const [selected,select] = useState(saved?.keyword || "");
  function notify(text,warning=false) {
    setSaved({text,warning});
    window.scrollTo(0,0);
  }
  async function removeCentral({keyword,revision,smsOnly}) {
    const scope = smsOnly ? "This removes the saved SMS draft." :
      "This removes the saved reply and stops new requests for this word. Replies already in progress may still arrive.";
    if (busy || !confirm("Delete "+keyword+" from Central?\n\n"+scope+
      " Clearstream texts and previously sent links will stay unchanged. You can’t undo this.")) return;
    setBusy("Deleting from Central…");
    try {
      const result = await request({action:"deleteWorkflow",keyword,revision,confirm:keyword});
      if (!result?.deleted || result.keyword!==keyword || result.revision!==revision+1) {
        throw Error("Couldn’t confirm deletion. Refresh the directory.");
      }
      setData({...data,workflows:data.workflows.filter(w=>w.keyword!==keyword),
        removedRevisions:{...data.removedRevisions,[keyword]:result.revision}});
      const template = templates.some(t=>t.keyword===keyword);
      notify(keyword+" was deleted from Central. Clearstream is unchanged."+(template?" The built-in template is still available.":""));
    } catch (err) {notify(err.message,true);}
    finally {setBusy("");}
  }
  const replyAvailable = hasSermonReply(data.sermonReply);
  const social = new Map(data.workflows.map(w=>[w.keyword,w]));
  const texts = new Map((Array.isArray(data.sms?.rows)?data.sms.rows:[]).filter(w=>w?.keyword).map(w=>[w.keyword,w]));
  const names = Array.from(new Set(["SERMON","READ",...social.keys(),...texts.keys(),...templates.map(t=>t.keyword)]));
  const list = names.map(word=>{
    const w = social.get(word);
    const t = templates.find(t=>t.keyword===word);
    const sms = texts.get(word);
    const networks = word==="SERMON" || word==="READ" ? Object.keys(socialChannels) : w ? selectedChannels(w) : [];
    const channels = new Set(networks);
    if(sms)channels.add("sms");
    const desc = word==="READ"?"Devotional reading plans":word==="SERMON"?"Linked video or latest sermon":w?actions[w.kind].title:t?.title||"Clearstream workflow";
    return {word,w,t,sms,channels,desc,networks};
  }).filter(({word,channels,desc})=>(!channel||channels.has(channel)) &&
    (word+" "+desc).toLowerCase().includes(search.toLowerCase().trim()));
  return <fieldset className="km-library" disabled={!!busy}>
    <div className="km-top">
      <div><h2>All keywords</h2><p>Manage replies to comments and direct messages on each channel.</p></div>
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
      {list.map(({word,w,t,sms,channels,desc,networks})=>{
        const isSermon = word==="SERMON";
        const isRead = word==="READ";
        const expanded = selected===word;
        const blocked = smsBlock(w || {keyword:word},data);
        const available = !w || w.kind!=="newsletter" || data.newsletterEnabled;
        const state = isRead ? "Reply & plans" : isSermon ? "Reply & links" : w ?
          w.smsOnly?"Not set up":w.kind==="workflow"?"Paused draft":!w.active?"Paused":!available?"Signup closed":data.mode==="live"?"Enabled":data.mode==="test"?"Test only":"Ready · replies off" :
          t?"Template":"Not set up";
        const canReplaceDraft = !w?.smsOnly || data.sms?.canCreateSms;
        const edit = w && !w.smsOnly ? data.canEdit?"Edit keyword":"View keyword" : "Set up social reply";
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
              <h3>{networks.length ? channelNames(networks) : w?.smsOnly ? "Saved SMS draft" : "Social reply"}</h3>
              {isRead ? <p>Direct messages get the current devotional. READ comments on linked posts and Reels get the plan assigned to that post.</p> : isSermon ? <>
                {replyAvailable ? <p>{data.sermonReply.message}</p> :
                  <p className="notice">Reply unavailable. Refresh the keyword list to try again.</p>}
                <small>Linked Reels send their own sermon. Other requests use the latest sermon.</small>
              </> : <p>{w?w.message:t?"Customize this template and choose Facebook, Instagram or both.":"You can add a social reply without changing the text workflow."}</p>}
              {w?.kind==="workflow" && <p><strong>{w.workflowName}</strong> · {w.workflowChannel==="sms"?"SMS":w.workflowChannel==="email"?"Email":"Channel required"} · Enrollment is off.</p>}
              {!isSermon && !isRead && (t || networks.length>0) && <small>When enabled, guests send {word} by itself in a direct message or as a top-level comment on any post or Reel.</small>}
              <div className="km-buttons">
                {isRead ? data.canOpenAdmin===false ? <small>Staff manage READ replies and plans in Central Admin.</small> : <>
                  <a className="km-action" href="/admin/devotionals">Open in Central Admin</a>
                  <a className="text" href="/admin/devotionals?section=reply">READ reply</a>
                  <a className="text" href="/admin/devotionals?section=posts">Linked posts</a>
                </> : isSermon ? <>
                  {replyAvailable && <button className="km-action" onClick={()=>open({...data.sermonReply,keyword:word})}>
                    {data.canEdit===true?"Edit SERMON reply":"View SERMON reply"}</button>}
                  <button className="km-action" onClick={()=>navigate("sermons")}>Manage sermon links</button>
                </> : canReplaceDraft && ((w && !w.smsOnly) || data.canEdit && /^[A-Z][A-Z0-9_]{1,23}$/.test(word)) &&
                  <button className="km-action" onClick={()=>open(w||newWorkflow(word))}>{edit}</button>}
                <button className="text" onClick={()=>navigate("analytics",word)}>View analytics →</button>
                {!isSermon && !isRead && w && data.canEdit && canReplaceDraft &&
                  <button className="km-delete" onClick={()=>removeCentral(w)}>Delete from Central</button>}
              </div>
            </div>
            <div><h3>SMS · Clearstream</h3>
              {sms ? <>
                <p>Managed in Clearstream. Saving or pausing a social reply leaves the existing text workflow unchanged.</p>
                <div className="km-tags">{sms.steps?.map(s=><span key={s}>{stepNames[s]||"Other step"}</span>)}</div>
                {data.canEdit && data.sms.canCreateSms && !data.sms.partial &&
                  <ClearstreamDelete {...{word,request,data,setData,setBusy,busy,notify}}/>}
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
