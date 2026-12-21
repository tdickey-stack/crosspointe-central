import {Library} from "./Library.jsx";
import React, {useEffect, useState} from "react";
import {groupClips, key} from "./domain.mjs";
import {
  actions, guideUrl, switchAction, changeSelection, destination, keywordError, linkError, workflowError,
  channelSubmission, selectedChannels, socialChannels, smsBlock, smsBody, smsStatus, saveChannels, withSmsResult,
} from "./workflows.mjs";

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

function ChannelPicker({draft, data, channels, patch}) {
  const blocked = smsBlock(draft,data);
  const existing = Array.isArray(data.sms?.rows) && data.sms.rows.some(row=>row?.keyword===draft.keyword);
  const protect = draft.revision>0 && !draft.smsOnly;
  function toggle(channel) {
    const next = channels.includes(channel) ? channels.filter(c=>c!==channel) : [...channels,channel];
    patch({channels:next});
  }
  return <fieldset className="km-channel-picker" disabled={!data.canEdit}>
    <legend>Reply channels</legend>
    <div>
      {Object.entries(socialChannels).map(([id,name])=>{
        const checked = channels.includes(id);
        return <button key={id} type="button" aria-pressed={checked} disabled={protect && checked && channels.length===1}
          onClick={()=>toggle(id)}>{name}</button>;
      })}
      <label><input type="checkbox" disabled={!!blocked} checked={!!existing || !!draft.createSms}
        onChange={e=>patch({createSms:e.target.checked})}/> SMS via Clearstream</label>
    </div>
    <p className="hint">{blocked || (draft.createSms ? "SMS goes live after confirmation, even when social replies are paused." :
      "Select SMS to add one text reply per request. No list enrollment.")}</p>
    {protect && <small>Keep at least one social channel for this keyword.</small>}
  </fieldset>;
}

function SmsPreview({draft}) {
  const text = smsBody(draft);
  return <div className="sample km-sms-preview">
    <div className="reels-heading"><strong>SMS preview</strong><small className={text.length>320?"notice":""}>{text.length}/320</small></div>
    <span className="bubble guest">{draft.keyword || "KEYWORD"}</span>
    <div className="bubble church">CrossPointe Church: {text || "Your reply"}</div>
    <p className="hint">One text per request. No list enrollment. Later social edits won’t change this reply.</p>
  </div>;
}

function ReplyFields({draft, patch, data, channels}) {
  const {sms,canEdit,workflows:existing} = data;
  const social = channels.length>0;
  const url = destination(draft);
  const label = draft.keyword || "KEYWORD";
  const error = !draft.revision && draft.keyword && keywordError(draft.keyword, existing);
  const invalid = draft.url && linkError(draft.url,draft.kind);
  return <section className="panel reply-fields">
    <h2><span>1</span> Keyword &amp; reply</h2>
    <fieldset disabled={!canEdit}>
      <label>Keyword
        <input value={draft.keyword} maxLength={24} placeholder="e.g. GUIDE" readOnly={!!draft.revision}
          onChange={e=>patch({keyword:e.target.value.toUpperCase().trim()})}/>
      </label>
      {error ? <p className="notice">{error}</p> : <small>Use a single word. Capitalization doesn’t matter.</small>}
      <ChannelPicker {...{draft, data, channels, patch}}/>
      <h3>What should the reply send?</h3>
      <div className="actions">
        {Object.entries(actions).map(([kind,option])=><button key={kind} disabled={kind==="workflow" && !social} className={kind==="workflow" ? "enrollment-action" : undefined} aria-pressed={draft.kind === kind}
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
      {(social || ["message","link"].includes(draft.kind)) && <label>{draft.kind === "message" ? "Message" :
        draft.createSms && draft.kind!=="link" ? "Social message before the link" : "Message before the link"}
        <textarea rows="3" maxLength={240} value={draft.message} placeholder="Write your reply…"
          onChange={e=>patch({message:e.target.value.replace(/[\r\n]+/g," ")})}/>
      </label>}
    </fieldset>
    {social && <div className="sample">
      <div className="reels-heading"><strong>DM preview</strong><small>{draft.message.length}/240</small></div>
      <span className="bubble guest">{label}</span>
      <div className="bubble church">{draft.message || "Your reply"}<br/>
        {draft.kind !== "message" && (url && !invalid ? <a target="_blank" rel="noopener noreferrer" href={["next","newsletter","workflow"].includes(draft.kind) ? url.replace("https://central.crosspointe.tv","") : url}>{url}</a> : <span>Link goes here</span>)}
        <p>This is an automated reply. If you’d like to talk with someone, email central@crosspointe.tv.</p>
      </div>
    </div>}
    {draft.createSms && social && <SmsPreview draft={draft}/>}
  </section>;
}

export function Keywords({data, navigate, request, ClipRow, refresh, setData, editing, setEditing, busy, setBusy}) {
  const [start, setStart] = useState(null);
  const [draft, setDraft] = useState(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState("All");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const changed = draft && (draft.createSms || JSON.stringify(channelSubmission(start)) !== JSON.stringify(channelSubmission(draft)));
  useEffect(()=>{ setEditing(!!changed); },[!!changed]);
  function open(w, sms = false) {
    setStart(w);
    setDraft(w && {...w,channels:sms && !w.revision ? [] : w.smsOnly && !sms ? Object.keys(socialChannels) : selectedChannels(w),createSms:sms && !smsBlock(w,data)});
    setQuery(""); setView("All"); setError(""); setSaved("");
    window.scrollTo(0,0);
  }
  if (!draft) return <Library {...{navigate,request,data,open,refresh,saved,setData,busy,setBusy}}/>;
  const enrollment = draft.kind === "workflow";
  const channels = selectedChannels(draft);
  const chosen = new Set(channelSubmission(draft).items.map(key));
  const groups = groupClips(data.clips.filter(item=>channels.includes(item.platform)));
  const visible = groups.filter(g => (view === "All" || g.some(i=>chosen.has(key(i)))) &&
    g.some(i => [i.caption,i.platform,i.url].join(" ").toLowerCase().includes(query.trim().toLowerCase())));
  const patch = delta => {
    setError("");
    const next = {...draft,...delta};
    if (smsBlock(next,data)) next.createSms = false;
    if (delta.channels) {
      setQuery(""); setView("All");
      if (!delta.channels.length) next.active = false;
    }
    setDraft(next);
  };
  function toggle(group) {
    const items = changeSelection(draft.items, group);
    if (items.filter(item=>channels.includes(item.platform)).length > 50) return setError("Choose up to 50 posts, counting each platform separately.");
    patch({items});
  }
  async function save() {
    if (busy) return;
    setBusy("Saving…");setError("");
    try {
      const result = await saveChannels(draft,data,request,confirm);
      if (!result) return;
      const {saved:w,smsResult} = result;
      setData({...withSmsResult(data,w.keyword,smsResult),workflows:[w,...data.workflows.filter(x=>x.keyword!==w.keyword)]});
      open(null);
      const social = w.smsOnly ? "Saved in Central." :
        "Social reply saved for " + count(w.items.length) + ". " +
        (!w.active ? "Social replies are paused." : closed(w,data) ? "Replies will wait until newsletter signup opens." :
          data.mode === "off" ? "Automatic replies are off." : data.mode==="test" ? "Test replies only." : "Social replies are enabled.");
      setSaved({text:w.keyword+" · "+social+(smsResult?" "+smsStatus[smsResult]:""),warning:!!smsResult && smsResult!=="verified"});
    } catch(err) {setError(err.message);}
    finally {setBusy("");}
  }
  return <>
    <button className="text all-words" disabled={!!busy} onClick={()=>{if(!editing || confirm("Discard unsaved changes?")) open(null);}}>← All keywords</button>
    {closed(draft,data) && <p className="notice">Newsletter signup is closed. You can save this keyword now. Replies will wait until signup opens.</p>}
    {enrollment && start.active && <p className="notice">Saving this draft will pause the current social reply for {draft.keyword}.</p>}
    <fieldset className="grid keyword-grid" disabled={!!busy}>
      <ReplyFields {...{draft,patch,data,channels}}/>
      {!channels.length ? <section className="panel km-text-only">
        <h2>{draft.createSms ? "SMS only" : "Choose a reply channel"}</h2>
        {draft.createSms ? <><p className="hint">No social posts needed. Check the text before confirming live setup.</p>
          <SmsPreview draft={draft}/></> : <p className="hint">Select a social channel for posts or SMS for a Clearstream reply.</p>}
      </section> : <section className="panel reels">
        <div className="reels-heading"><h2><span>2</span> Posts &amp; Reels</h2>
          <button className="text" disabled={!chosen.size || !data.canEdit} onClick={()=>patch({items:draft.items.filter(item=>!channels.includes(item.platform))})}>Clear selection</button></div>
        <div className="toolbar">
          <div className="tabs">{["All","Selected"].map(t=><button key={t} aria-pressed={view===t}
            onClick={()=>{setView(t);setQuery("");}}>{t}{t==="Selected" ? " ("+chosen.size+")" : ""}</button>)}</div>
          <div className="field"><input type="search" aria-label="Search posts" value={query} placeholder="Search posts" onChange={e=>setQuery(e.target.value)}/></div>
        </div>
        <p className="hint">{channels.length===2 ? "Choose at least one post per channel. Select a paired row for both copies." :
          "Choose at least one "+socialChannels[channels[0]]+" post."}</p>
        <div className="rows">{visible.map(g=><ClipRow key={key(g[0])} group={g} chosen={chosen} toggle={toggle} canEdit={data.canEdit} post/>)}
          {!visible.length && <p className="empty">{query ? "No matching posts." : view==="All" ? "No posts available." : "Select posts in All to see them here."}</p>}</div>
      </section>}
    </fieldset>
    <footer><div className="container">
      {error && <div className="toast error" role="alert">{error}<button aria-label="Dismiss" onClick={()=>setError("")}>×</button></div>}
      <div className="bar keyword-bar">
        <div className="summary"><strong>{draft.keyword || "New keyword"} · {channels.length ? count(chosen.size) : draft.createSms ? "SMS only" : "No channels"}</strong>
          <small>{draft.createSms ? "SMS goes live after confirmation." : enrollment ? "Enrollment is off. Drafts stay paused." : data.mode === "off" ? "Automatic replies are off." : "Only future matching comments qualify."}</small></div>
        {channels.length>0 && <label><input type="checkbox" checked={!enrollment && draft.active} disabled={enrollment || !!busy || !data.canEdit} onChange={e=>patch({active:e.target.checked})}/> Enable social replies</label>}
        {data.canEdit && <button className="primary" onClick={save} disabled={!!busy||!changed}>{busy || (draft.createSms ? "Review & save" : enrollment ? "Save paused draft" : "Save keyword")}</button>}
      </div>
    </div></footer>
  </>;
}
