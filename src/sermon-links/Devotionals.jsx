import React, {useEffect, useMemo, useRef, useState} from "react";
import {DayFields,Overview,Posts,ReadIcon,Reply} from "./DevotionalFields.jsx";
import {CopyLink,DevotionalPreview} from "./DevotionalPreview.jsx";
import {PlanBrowser,PlanStatus,Publishing} from "./DevotionalPublishing.jsx";
import {PlanStats} from "./PlanStats.jsx";
import {DevotionalImport} from "./DevotionalImport.jsx";
import {browsePlans,duplicatePlan,editablePlan,liveTitle,maxDays,moveDay,newDay,newPlan,
  nextPosition,nextReading,planPath,planTitle,planUrl,queuedTitle,saveDevotional,scheduleInput,seriesPosition} from "./devotionals.mjs";
import {scheduledTime} from "./scheduled.mjs";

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
        <option value="publishing">Publishing</option>
        {days.map(({id,title,key},i)=><option key={key} value={id}>Day {i+1} · {title}</option>)}
        <option value="reply">READ reply</option>
        <option value="posts">Linked posts ({plan.posts.length})</option>
      </select>
      {addDay}
    </div>
    <nav className="read-nav" aria-label="Devotional editor">
      <h3>Devotional</h3>
      {page("overview","Overview")}
      {page("publishing","Publishing")}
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

const previewFor = section => section==="reply" || section==="posts" ? "DM" : "Central";
const progress = {draft:"Saving…",schedule:"Scheduling…",publish:"Publishing…",cancel:"Canceling…",unpublish:"Unpublishing…"};

function savedNotice(operation,plan) {
  if (operation==="schedule") return "Scheduled for "+scheduledTime(plan.scheduledAt)+".";
  if (operation==="cancel") return "Schedule canceled. Your edits are saved as a draft.";
  if (operation==="unpublish") return "Unpublished. Your edits are saved as a draft.";
  if (operation==="publish") return "Published in Central and set as the current READ devotional.";
  return "Draft saved. Live and scheduled versions are unchanged.";
}

export function PlanEditor({catalog,mode,request,close,setEditing,busy,setBusy,initialSection}) {
  const [{plans,currentId},setCatalog] = useState(catalog);
  const {canEdit} = catalog;
  const current = plans.find(item=>item.id===currentId);
  const upcoming = useMemo(()=>browsePlans(plans,"Scheduled"),[plans]);
  const [start,setStart] = useState(()=>editablePlan(current || upcoming[0] || plans[0] || newPlan()));
  const [plan,setPlan] = useState(start);
  const [browsing,setBrowsing] = useState(false);
  const [importing,setImporting] = useState(false);
  const [manualSlug,setManualSlug] = useState(false);
  const [section,setSection] = useState(["publishing","reply","posts"].includes(initialSection) ? initialSection : "overview");
  const [preview,setPreview] = useState(previewFor(section));
  const [localTime,setTime] = useState(()=>scheduleInput(start.scheduledAt));
  const [channel,setChannel] = useState("instagram");
  const [notice,setNotice] = useState(null);
  const formRef = useRef(null);
  const previewRef = useRef(null);
  const index = section.startsWith("day-") ? Number(section.slice(4)) : 0;
  const changed = (!plan.revision && !!start.id) || JSON.stringify(plan)!==JSON.stringify(start);
  const timeChanged = localTime!==scheduleInput(start.scheduledAt);
  const unsaved = changed || timeChanged;
  const isCurrent = !!plan.revision && currentId===plan.id;
  const disabled = !canEdit || !!busy;
  const following = canEdit && plan.revision && !unsaved ? nextPosition(plan,plans) : null;
  useEffect(()=>{
    setEditing(unsaved || importing);
    return ()=>setEditing(false);
  },[unsaved,importing,setEditing]);

  function leave() {
    return !busy && (!unsaved || confirm("Discard unsaved changes to this devotional?"));
  }
  function open(next,fromSeries=false) {
    if (plan.revision && next.id===plan.id) {
      setBrowsing(false);
      return;
    }
    if (!leave()) return;
    const value = editablePlan(next);
    setStart(value);
    setPlan(value);
    setManualSlug(false);
    setTime(scheduleInput(value.scheduledAt));
    setBrowsing(false);
    setNotice(!value.revision && value.id ? {text:fromSeries ?
      "Started "+seriesPosition(value)+" with "+value.days.length+" blank days. Save a draft to keep it." :
      "Copy created. Review the title and order before saving. Linked posts were left out."} : null);
    setSection("overview");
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
    if (busy) return;
    setSection(next);
    setPreview(previewFor(next));
    setBrowsing(false);
    const top = formRef.current.getBoundingClientRect().top;
    if (top<0 || top>window.innerHeight/2) formRef.current.scrollIntoView({block:"start"});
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
  async function save(operation) {
    if (disabled) return;
    setNotice(null);
    setBusy(progress[operation]);
    try {
      const result = await saveDevotional({plan,plans,currentId,operation,localTime,canEdit,mode},request,confirm);
      if (!result) return;
      const next = editablePlan(result.plan);
      setCatalog({plans:[result.plan,...plans.filter(item=>item.id!==next.id)],currentId:result.currentId});
      setPlan(next);
      setStart(next);
      if (operation!=="draft" || !timeChanged) setTime(scheduleInput(next.scheduledAt));
      setNotice({text:savedNotice(operation,next)});
    } catch (error) {
      if (error.section) go(error.section);
      setNotice({error:true,text:error.message || "Couldn’t save this devotional. Try again."});
    } finally {setBusy("");}
  }
  if (importing && canEdit) return <div className="read-editor">
    <DevotionalImport {...{plans,request,busy,setBusy}} close={()=>setImporting(false)}
      onSaved={result=>setCatalog(state=>({plans:[result.plan,...state.plans],currentId:result.currentId}))}
      onDone={saved=>{
        setImporting(false);
        open(saved[0]);
        setNotice({text:saved.length+(saved.length===1?" draft created.":" drafts created.")+" Review your covers and READ replies before scheduling."});
      }}/>
  </div>;
  return <div className="read-editor">
    <div className="read-toolbar">
      <button className="text all-words" disabled={!!busy} onClick={()=>{if (leave()) close();}}>← Central Admin</button>
      <button className="km-action" disabled={!!busy} aria-expanded={browsing} onClick={()=>setBrowsing(!browsing)}>
        All plans ({plans.length}) {browsing?"▴":"▾"}
      </button>
      {canEdit && <>
        <button className="km-action" disabled={!!busy} onClick={()=>{
          if (unsaved) return setNotice({error:true,text:"Save your draft or reset the publish time before importing."});
          setBrowsing(false);
          setNotice(null);
          setImporting(true);
        }}>Import plans</button>
        {plan.revision>0 && <button className="km-action" disabled={!!busy || changed}
          onClick={()=>open(duplicatePlan(plan,plans))}>Duplicate</button>}
        <button className="km-action" disabled={!!busy || !plan.revision && !unsaved} onClick={()=>open(newPlan())}>＋ New devotional</button>
      </>}
    </div>
    {browsing && <PlanBrowser {...{plans,currentId,busy,open}} selected={plan.revision ? plan.id : ""}/>}
    <div className="read-calendar">
      <span>Current for READ · {current ?
        <button className="text" disabled={!!busy} onClick={()=>open(current)}>{liveTitle(current)}</button> : "None"}</span>
      {upcoming.length>0 && <span>Next · <button className="text" disabled={!!busy} onClick={()=>open(upcoming[0])}>
        {queuedTitle(upcoming[0])} · {scheduledTime(upcoming[0].scheduledAt)}
      </button></span>}
    </div>
    <div className="read-heading reels-heading">
      <div>
        <h2>{plan.title || "Untitled devotional"}</h2>
        <small>{[seriesPosition(plan),plan.subtitle,plan.days.length+"-day devotional"].filter(Boolean).join(" · ")}</small>
      </div>
      <PlanStatus {...{plan,currentId}}/>
      {plan.publishedAt && <div className="read-live-link">
        <CopyLink key={plan.id} url={planUrl(plan.id)} label={liveTitle(plan)}/>
        <a className="text" href={planPath(plan.id)} target="_blank" rel="noopener noreferrer">View published plan ↗</a>
      </div>}
    </div>
    <div className="read-grid">
      <Outline {...{plan,go,section,canEdit,add}}/>
      <section className="panel reply-fields read-form" ref={formRef}>
        {section==="posts" ? <Posts {...{plan,plans,patch,request,setChannel,disabled}}/> :
          <fieldset disabled={disabled}>
            {section==="overview" ? <Overview {...{plan,plans,patch,go,manualSlug,setManualSlug,request,setBusy,disabled,following}}
              createNext={()=>open(nextReading(plan,plans,following),true)}/> :
              section==="publishing" ? <Publishing {...{plan,localTime,save,canEdit}}
                lastRelease={upcoming[upcoming.length-1]?.scheduledAt} setLocalTime={value=>{setTime(value);setNotice(null);}}/> :
              section==="reply" ? <Reply {...{plan,patch,go}}/> :
                <DayFields key={plan.days[index].id} {...{plan,index,patch,move,remove}}/>}
          </fieldset>}
        {section==="overview" && plan.revision>0 && <PlanStats plan={plan} request={request}/>}
        <button className="text read-jump" onClick={()=>previewRef.current.scrollIntoView()}>↓ Live preview</button>
      </section>
      <DevotionalPreview {...{plan,index,openDay,preview,setPreview,channel,setChannel,formRef,previewRef}}/>
    </div>
    {canEdit && <footer><div className="container">
      {notice && <div className={"toast"+(notice.error?" error":"")} role={notice.error?"alert":"status"}>
        {notice.text}<button aria-label="Dismiss" onClick={()=>setNotice(null)}>×</button>
      </div>}
      <div className="bar read-bar">
        <div className="summary">
          <strong>{busy || (changed ? "Unsaved changes" : timeChanged ? "Time not scheduled" : planTitle(plan))}</strong>
          <small>{timeChanged ? "Use Publishing to confirm the selected time." : plan.scheduledAt ?
            "Scheduled for "+scheduledTime(plan.scheduledAt) : plan.publishedAt ?
              "Saving a draft leaves the live version unchanged." : "Only staff can see this draft."}</small>
        </div>
        <button className="text" disabled={disabled || isCurrent && !plan.hasDraft && !changed && !plan.scheduledAt}
          onClick={()=>save("publish")}>Publish now</button>
        {section!=="publishing" && <button className="unlink" disabled={disabled}
          onClick={()=>go("publishing")}>{plan.scheduledAt ? "Reschedule…" : "Schedule…"}</button>}
        <button className="primary" disabled={disabled || !changed} onClick={()=>save("draft")}>Save draft</button>
      </div>
    </div></footer>}
  </div>;
}

export function Devotionals({data,request,close,setEditing,busy,setBusy,initialSection}) {
  const [catalog,setCatalog] = useState(null);
  const [error,setError] = useState("");
  const [attempt,setAttempt] = useState(0);
  useEffect(()=>{
    let active = true;
    setError("");
    request({action:"listDevotionals"}).then(result=>{
      if (!active) return;
      if (!Array.isArray(result.plans)) throw Error("Couldn’t load the devotionals.");
      setCatalog({...result,canEdit:result.canEdit===true && data.canEdit===true});
    }).catch(err=>{if (active) setError(err.message || "Couldn’t load the devotionals.");});
    return ()=>{active=false;};
  },[attempt,request,data.canEdit]);
  if (!catalog || (!catalog.canEdit && !catalog.plans.length)) return <>
    <button className="text all-words" onClick={close}>← Central Admin</button>
    {error ? <p role="alert" className="notice">{error} <button className="text" onClick={()=>setAttempt(attempt+1)}>Try again</button></p> :
      <p role="status" className="placeholder">{catalog?"No devotionals yet.":"Loading devotionals…"}</p>}
  </>;
  return <>
    {!catalog.canEdit && data.canEdit && <p className="notice">View only. You don’t have access to edit devotionals.</p>}
    <PlanEditor {...{catalog,request,close,setEditing,busy,setBusy,initialSection}} mode={catalog.mode ?? data.mode}/>
  </>;
}
