import React, {useEffect, useState} from "react";
import {DayFields,Overview,Posts,ReadIcon,Reply} from "./DevotionalFields.jsx";
import {CopyLink,DevotionalPreview} from "./DevotionalPreview.jsx";
import {editablePlan,maxDays,moveDay,newDay,newPlan,planPath,planUrl,saveDevotional} from "./devotionals.mjs";

function Outline({plan,go,section,canEdit,add}) {
  const days = plan.days.map((day,index)=>({id:"day-"+index,title:day.title || "Untitled",key:day.id}));
  const addDay = canEdit && <button className="km-action" disabled={days.length>=maxDays} onClick={add}>＋ Add day</button>;
  const page = (name,title,count)=>(
    <button aria-pressed={section===name} onClick={()=>go(name)}>
      <ReadIcon name={name}/>{title}{count!=null && <small className="state">{count}</small>}
    </button>
  );
  return <>
    <div className="read-mobile">
      <select aria-label="Edit section" value={section} onChange={e=>go(e.target.value)}>
        <option value="overview">Overview</option>
        {days.map(({id,title,key},i)=><option key={key} value={id}>Day {i+1} · {title}</option>)}
        <option value="reply">READ reply</option>
        <option value="posts">Linked posts ({plan.posts.length})</option>
      </select>
      {addDay}
    </div>
    <nav className="read-nav" aria-label="Devotional editor">
      <h3>Devotional</h3>
      {page("overview","Overview")}
      <h3>Reading plan</h3>
      <div className="read-days">
        {days.map(({id,title,key},i)=><button key={key} aria-pressed={section===id} onClick={()=>go(id)}>
          <b aria-hidden="true">{i+1}</b><span><small>Day {i+1}</small>{title}</span>
        </button>)}
      </div>
      {addDay}
      <h3>Keyword</h3>
      {page("reply","READ reply")}
      {page("posts","Linked posts",plan.posts.length)}
    </nav>
  </>;
}

const initialSection = plan => plan.revision && plan.days.length ? "day-0" : "overview";
const previewFor = section => section==="reply" || section==="posts" ? "DM" : "Central";
const status = plan => !plan.publishedAt ? "Draft" : plan.hasDraft ? "Published · Draft changes" : "Published";

export function PlanEditor({catalog,mode,request,close,setEditing,busy,setBusy}) {
  const [{plans,currentId},setCatalog] = useState(catalog);
  const {canEdit} = catalog;
  const current = plans.find(item=>item.id===currentId);
  const [start,setStart] = useState(()=>editablePlan(current || plans[0] || newPlan()));
  const [plan,setPlan] = useState(start);
  const [section,setSection] = useState(initialSection(start));
  const [preview,setPreview] = useState("Central");
  const [channel,setChannel] = useState("instagram");
  const [notice,setNotice] = useState(null);
  const index = section.startsWith("day-") ? Number(section.slice(4)) : 0;
  const changed = JSON.stringify(plan)!==JSON.stringify(start);
  const isCurrent = !!plan.revision && currentId===plan.id;
  const disabled = !canEdit || !!busy;
  useEffect(()=>{
    setEditing(changed);
    return ()=>setEditing(false);
  },[changed,setEditing]);

  function leave() {
    return !busy && (!changed || confirm("Discard unsaved changes to this devotional?"));
  }
  function open(next) {
    if (!leave()) return;
    const value = editablePlan(next);
    setStart(value);
    setPlan(value);
    setNotice(null);
    setSection(initialSection(value));
    setPreview("Central");
    window.scrollTo(0,0);
  }
  function patch(delta) {
    if (disabled) return;
    setPlan({...plan,...delta});
    setNotice(null);
    setPreview(previewFor(section));
    if ("button" in delta) setChannel("facebook");
  }
  function go(next) {
    setSection(next);
    setPreview(previewFor(next));
    const form = document.getElementById("read-form");
    if (form.getBoundingClientRect().top<0) form.scrollIntoView({block:"start"});
  }
  function openDay(i) { go("day-"+i); }
  function add() {
    if (disabled || plan.days.length>=maxDays) return;
    patch({days:[...plan.days,newDay()]});
    openDay(plan.days.length);
  }
  function move(offset) {
    patch({days:moveDay(plan.days,index,offset)});
    openDay(index+offset);
  }
  function remove() {
    if (plan.days.length<2 || !confirm("Remove Day "+(index+1)+" and its content from this draft?")) return;
    const days = plan.days.filter((_,i)=>i!==index);
    patch({days});
    openDay(Math.min(index,days.length-1));
  }
  async function save(publish) {
    if (disabled) return;
    setNotice(null);
    setBusy(publish?"Publishing…":"Saving…");
    try {
      const result = await saveDevotional({plan,plans,currentId,publish,canEdit,mode},request,confirm);
      if (!result) return;
      const next = editablePlan(result.plan);
      setCatalog({plans:[result.plan,...plans.filter(item=>item.id!==next.id)],currentId:result.currentId});
      setPlan(next);
      setStart(next);
      setNotice({text:publish ? "Published in Central and set as the current READ devotional." :
        "Draft saved. Public content and READ replies are unchanged."});
    } catch (error) {
      if (error.section) go(error.section);
      setNotice({error:true,text:error.message || "Couldn’t save this devotional. Try again."});
    } finally {setBusy("");}
  }
  return <div className="read-editor">
    <div className="read-toolbar">
      <button className="text all-words" disabled={!!busy} onClick={()=>{if (leave()) close();}}>← All keywords</button>
      <select aria-label="Choose devotional" disabled={!!busy} value={plan.revision?plan.id:""}
        onChange={e=>open(plans.find(item=>item.id===e.target.value))}>
        {!plan.revision && <option value="" disabled>New devotional</option>}
        {plans.map(item=><option key={item.id} value={item.id}>
          {item.title || item.id} · {item.id===currentId?"Current · ":""}{status(item)}
        </option>)}
      </select>
      {canEdit && <button className="km-action" disabled={!!busy || !plan.revision} onClick={()=>open(newPlan())}>＋ New devotional</button>}
    </div>
    <div className="read-heading reels-heading">
      <div>
        <h2>{plan.title || "Untitled devotional"}</h2>
        <small>{plan.days.length}-day devotional · READ{isCurrent && " · Current for DMs"}</small>
      </div>
      <span className="state">{changed?"Unsaved":status(plan)}</span>
      {plan.publishedAt && <div className="read-live-link">
        <CopyLink key={plan.id} url={planUrl(plan.id)} label={plan.title || plan.id}/>
        <a className="text" href={planPath(plan.id)} target="_blank" rel="noopener noreferrer">View published plan ↗</a>
      </div>}
    </div>
    <div className="read-grid">
      <Outline {...{plan,go,section,canEdit,add}}/>
      <section className="panel reply-fields read-form" id="read-form">
        {section==="posts" ? <Posts {...{plan,plans,patch,request,setChannel,disabled}}/> :
          <fieldset disabled={disabled}>
            {section==="overview" ? <Overview key={start.id} {...{plan,patch,go,current}}/> :
              section==="reply" ? <Reply {...{plan,patch,go}}/> :
                <DayFields key={plan.days[index].id} {...{plan,index,patch,move,remove}}/>}
          </fieldset>}
        <button className="text read-jump" onClick={()=>document.getElementById("read-preview").scrollIntoView()}>↓ Live preview</button>
      </section>
      <DevotionalPreview {...{plan,index,openDay,preview,setPreview,channel,setChannel}}/>
    </div>
    {canEdit && <footer><div className="container">
      {notice && <div className={"toast"+(notice.error?" error":"")} role={notice.error?"alert":"status"}>
        {notice.text}<button aria-label="Dismiss" onClick={()=>setNotice(null)}>×</button>
      </div>}
      <div className="bar read-bar">
        <div className="summary">
          <strong>{busy || (changed?"Unsaved changes":status(plan))}</strong>
          <small>{isCurrent ? "Current for READ direct messages" : "Publishing makes this plan current for READ direct messages."}</small>
        </div>
        <button className="unlink" disabled={disabled || !changed} onClick={()=>save(false)}>Save draft</button>
        <button className="primary" disabled={disabled || isCurrent && !plan.hasDraft && !changed} onClick={()=>save(true)}>
          {isCurrent?"Publish changes":"Publish & make current"}
        </button>
      </div>
    </div></footer>}
  </div>;
}

export function Devotionals({data,request,close,setEditing,busy,setBusy}) {
  const [catalog,setCatalog] = useState(null);
  const [error,setError] = useState("");
  const [attempt,setAttempt] = useState(0);
  useEffect(()=>{
    let active = true;
    setError("");
    request({action:"listDevotionals"}).then(result=>{
      if (!active) return;
      if (!Array.isArray(result.plans)) throw Error("Couldn’t load the READ devotionals.");
      setCatalog({...result,canEdit:result.canEdit===true && data.canEdit===true});
    }).catch(err=>{if (active) setError(err.message || "Couldn’t load the READ devotionals.");});
    return ()=>{active=false;};
  },[attempt,request,data.canEdit]);
  if (!catalog || (!catalog.canEdit && !catalog.plans.length)) return <>
    <button className="text all-words" onClick={close}>← All keywords</button>
    {error ? <p role="alert" className="notice">{error} <button className="text" onClick={()=>setAttempt(attempt+1)}>Try again</button></p> :
      <p role="status" className="placeholder">{catalog?"No devotionals yet.":"Loading READ devotionals…"}</p>}
  </>;
  return <>
    {!catalog.canEdit && data.canEdit && <p className="notice">View only. You don’t have access to edit devotionals.</p>}
    <PlanEditor {...{catalog,request,close,setEditing,busy,setBusy}} mode={data.mode}/>
  </>;
}
