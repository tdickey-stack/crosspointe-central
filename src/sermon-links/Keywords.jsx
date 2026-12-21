import {Library} from "./Library.jsx";
import React, {useEffect, useState} from "react";
import {groupClips, key} from "./domain.mjs";
import {actions, guideUrl, switchAction, changeSelection, destination, keywordError, linkError, submission, workflowError} from "./workflows.mjs";

const count = n => n === 1 ? "1 post" : n + " posts";
const closed = (w, data) => w.kind === "newsletter" && !data.newsletterEnabled;
function EnrollmentFields({draft, patch, sms}) {
  const options = !sms?.automationError && Array.isArray(sms?.automations) ? sms.automations : [];
  const missing = draft.workflowId && !options.some(item=>item.id===draft.workflowId);
  return <>
    <p className="notice">Enrollment is off. You can save a paused draft. No messages will be sent.</p>
    <label>Clearstream workflow
      <select required disabled={!options.length} value={draft.workflowId || ""}
        onChange={e=>patch({workflowId:e.target.value,workflowChannel:"",workflowName:""})}>
        <option value="" disabled>Choose a workflow</option>
        {missing && <option value={draft.workflowId} disabled>{draft.workflowName || "Saved workflow"} · unavailable</option>}
        {options.map(({id,name})=><option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    {(!options.length || missing) && <p className="hint" role="status">{workflowError(draft,sms)}</p>}
    <label>Enrollment channel
      <select required disabled={!draft.workflowId || !!missing} value={draft.workflowChannel || ""} onChange={e=>patch({workflowChannel:e.target.value})}>
        <option value="" disabled>Choose a channel</option>
        <option value="sms">SMS</option>
        <option value="email">Email</option>
      </select>
    </label>
  </>;
}

function ReplyFields({draft, patch, existing, canEdit, sms}) {
  const url = destination(draft);
  const label = draft.keyword || "KEYWORD";
  const error = !draft.revision && draft.keyword && keywordError(draft.keyword, existing);
  const invalid = draft.url && linkError(draft.url,draft.kind);
  return <section className="panel reply-fields">
    <h2><span>1</span> Private reply</h2>
    <fieldset disabled={!canEdit}>
      <label>Comment keyword
        <input value={draft.keyword} maxLength={24} placeholder="e.g. GUIDE" readOnly={!!draft.revision}
          onChange={e=>patch({keyword:e.target.value.toUpperCase().trim()})}/>
      </label>
      {error ? <p className="notice">{error}</p> : <small>Matches the whole comment, ignoring capitalization.</small>}
      <h3>What should the DM send?</h3>
      <div className="actions">
        {Object.entries(actions).map(([kind,option])=><button key={kind} className={kind==="workflow" ? "enrollment-action" : undefined} aria-pressed={draft.kind === kind}
          onClick={()=>{if(kind!==draft.kind) patch(switchAction(draft,kind));}}>{option.title}</button>)}
      </div>
      <p className="hint">{actions[draft.kind].description}</p>
      {draft.kind==="workflow" && <EnrollmentFields draft={draft} patch={patch} sms={sms}/>}
      {["link","form","sermon"].includes(draft.kind) && <>
        <label>{{link:"Download or page link",form:"Form link",sermon:"Full YouTube link"}[draft.kind]}
          <input type="url" value={draft.url} placeholder={draft.kind==="sermon" ? "https://youtu.be/…" : "https://crosspointe.tv/…"} maxLength={500}
            onChange={e=>patch({url:e.target.value})}/>
        </label>
        {invalid && <p className="notice">{invalid}</p>}
        {draft.kind==="link" && (url===guideUrl ? <small>You Said Yes · PDF on Google Drive</small> :
          <button className="text" onClick={()=>patch({url:guideUrl})}>Use the You Said Yes booklet</button>)}
      </>}
      <label>{draft.kind === "message" ? "Message" : "Message before the link"}
        <textarea rows="3" maxLength={240} value={draft.message} placeholder="Write your reply…"
          onChange={e=>patch({message:e.target.value.replace(/[\r\n]+/g," ")})}/>
      </label>
    </fieldset>
    <div className="sample">
      <div className="reels-heading"><strong>DM preview</strong><small>{draft.message.length}/240</small></div>
      <span className="bubble guest">{label}</span>
      <div className="bubble church">{draft.message || "Your reply"}<br/>
        {draft.kind !== "message" && (url && !invalid ? <a target="_blank" rel="noopener noreferrer" href={["next","newsletter","workflow"].includes(draft.kind) ? url.replace("https://central.crosspointe.tv","") : url}>{url}</a> : <span>Link goes here</span>)}
        <p>This is an automated reply. If you’d like to talk with someone, email central@crosspointe.tv.</p>
      </div>
    </div>
  </section>;
}

export function Keywords({data, navigate, request, ClipRow, refresh, setData, editing, setEditing, busy, setBusy}) {
  const [start, setStart] = useState(null);
  const [draft, setDraft] = useState(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState("All");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const changed = draft && JSON.stringify(submission(start)) !== JSON.stringify(submission(draft));
  useEffect(()=>{ setEditing(!!changed); },[!!changed]);
  function open(w) {
    setStart(w); setDraft(w); setQuery(""); setView("All"); setError(""); setSaved("");
    window.scrollTo(0,0);
  }
  if (!draft) return <Library navigate={navigate} request={request} data={data} open={open} refresh={refresh} saved={saved}/>;
  const enrollment = draft.kind === "workflow";
  const chosen = new Set(draft.items.map(key));
  const groups = groupClips(data.clips);
  const visible = groups.filter(g => (view === "All" || g.some(i=>chosen.has(key(i)))) &&
    g.some(i => [i.caption,i.platform,i.url].join(" ").toLowerCase().includes(query.trim().toLowerCase())));
  const patch = delta => {
    setError("");
    setDraft({...draft,...delta});
  };
  function toggle(group) {
    const items = changeSelection(draft.items, group);
    if (items.length > 50) return setError("Choose up to 50 posts, counting each platform separately.");
    patch({items});
  }
  async function save() {
    const workflow = submission(draft);
    const invalid = (!workflow.revision && keywordError(workflow.keyword,data.workflows)) ||
      workflowError(workflow,data.sms) || linkError(workflow.url,workflow.kind) ||
      (!workflow.message && "Enter a short message.") || (!chosen.size && "Select at least one post.");
    if (invalid) return setError(invalid);
    if (workflow.active && data.mode === "live" && !confirm("Apply this reply to future matching comments on "+count(chosen.size)+"?")) return;
    setBusy("Saving…");setError("");
    try {
      const {workflow:w} = await request({action:"saveWorkflow",workflow});
      setData({...data,workflows:[w,...data.workflows.filter(x=>x.keyword!==w.keyword)]});
      open(null);
      setSaved(w.keyword + " saved for " + count(w.items.length) + ". " +
        (!w.active ? "This keyword is paused." : closed(w,data) ? "Replies will wait until newsletter signup opens." : data.mode === "off" ? "Automatic replies are off." : "This keyword is enabled."));
    } catch(err) {setError(err.message);}
    finally {setBusy("");}
  }
  return <>
    <button className="text all-words" disabled={!!busy} onClick={()=>{if(!editing || confirm("Discard unsaved changes?")) open(null);}}>← All keywords</button>
    {data.sms?.rows?.some(s=>s.keyword===draft.keyword) && <p className="saved">This word already has a Clearstream workflow. Changes here only affect Facebook and Instagram.</p>}
    {closed(draft,data) && <p className="notice">Newsletter signup is closed. You can save this keyword now. Replies will wait until signup opens.</p>}
    {enrollment && start.active && <p className="notice">Saving this draft will pause the current social reply for {draft.keyword}.</p>}
    <fieldset className="grid keyword-grid" disabled={!!busy}>
      <ReplyFields draft={draft} patch={patch} existing={data.workflows} canEdit={data.canEdit} sms={data.sms}/>
      <section className="panel reels">
        <div className="reels-heading"><h2><span>2</span> Posts &amp; Reels</h2>
          <button className="text" disabled={!chosen.size || !data.canEdit} onClick={()=>patch({items:[]})}>Clear selection</button></div>
        <div className="toolbar">
          <div className="tabs">{["All","Selected"].map(t=><button key={t} aria-pressed={view===t}
            onClick={()=>{setView(t);setQuery("");}}>{t}{t==="Selected" ? " ("+chosen.size+")" : ""}</button>)}</div>
          <div className="field"><input type="search" aria-label="Search posts" value={query} placeholder="Search posts" onChange={e=>setQuery(e.target.value)}/></div>
        </div>
        <p className="hint">Select a row for both platforms, or choose a single platform. Each copy counts as one post.</p>
        <div className="rows">{visible.map(g=><ClipRow key={key(g[0])} group={g} chosen={chosen} toggle={toggle} canEdit={data.canEdit} post/>)}
          {!visible.length && <p className="empty">{query ? "No matching posts." : view==="All" ? "No posts available." : "Select posts in All to see them here."}</p>}</div>
      </section>
    </fieldset>
    <footer><div className="container">
      {error && <div className="toast error" role="alert">{error}<button aria-label="Dismiss" onClick={()=>setError("")}>×</button></div>}
      <div className="bar keyword-bar">
        <div className="summary"><strong>{draft.keyword || "New keyword"} · {count(chosen.size)}</strong>
          <small>{enrollment ? "Enrollment is off. Drafts stay paused." : data.mode === "off" ? "Automatic replies are off." : "Only future matching comments qualify."}</small></div>
        <label><input type="checkbox" checked={!enrollment && draft.active} disabled={enrollment || !!busy || !data.canEdit} onChange={e=>patch({active:e.target.checked})}/> Enable keyword</label>
        {data.canEdit && <button className="primary" onClick={save} disabled={!!busy||!changed}>{busy || (enrollment ? "Save paused draft" : "Save keyword")}</button>}
      </div>
    </div></footer>
  </>;
}
