import {Library} from "./Library.jsx";
import {Devotionals} from "./Devotionals.jsx";
import React, {useEffect, useState} from "react";
import {
  actions, guideUrl, switchAction, channelNames, destination, keywordError, linkError, workflowError,
  channelSubmission, selectedChannels, socialChannels, smsBlock, smsPreview, socialPreview, smsStatus, saveChannels, withSmsResult,
  defaultSermonIntro, sermonIntroError, saveSermonReply, replyButtonTitle,
} from "./workflows.mjs";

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
    {channels.length>0 && <p className="hint">Social replies cover all posts, Reels and direct messages.</p>}
    <p className="hint">{blocked || (draft.createSms ? "SMS goes live after confirmation, even when social replies are paused." :
      "Select SMS to add one text reply per request. No list enrollment.")}</p>
    {protect && <small>Keep at least one social channel for this keyword.</small>}
  </fieldset>;
}

function SmsPreview({draft,data}) {
  const {text,shortened,url} = smsPreview(draft,data);
  return <div className="sample km-sms-preview">
    <div className="reels-heading"><strong>SMS preview</strong><small className={text.length>320?"notice":""}>{text.length}/320</small></div>
    <span className="bubble guest">{draft.keyword || "KEYWORD"}</span>
    <div className="bubble church">CrossPointe Church: {text || "Your reply"}</div>
    {shortened && <small className="km-button-target">Destination · {url}</small>}
    <p className="hint">One text per request. No list enrollment. Later social edits won’t change this reply.</p>
  </div>;
}

function ShortenOption({channel,preview,onChange,disabled}) {
  const {savings,shortened} = preview;
  if (!savings) return null;
  return <label className="km-shorten">
    <input type="checkbox" checked={shortened} disabled={disabled} onChange={e=>onChange(e.target.checked)}/>
    Shorten link for {channel}
    <small>{shortened ? "Saves" : "Save"} {savings} {savings===1 ? "character" : "characters"}</small>
  </label>;
}

function ReplyFields({draft, patch, data, channels}) {
  const {sms,canEdit,workflows:existing} = data;
  const social = channels.length>0;
  const url = destination(draft);
  const error = !draft.revision && draft.keyword && keywordError(draft.keyword, existing);
  const invalid = draft.url && linkError(draft.url,draft.kind);
  const smsReply = draft.createSms && smsPreview(draft,data);
  const socialReply = social && socialPreview(draft,data);
  return <section className="panel reply-fields">
    <h2>Keyword &amp; reply</h2>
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
      <label>{draft.kind === "message" ? "Message" : "Message before the link"}
        <textarea rows="3" maxLength={240} value={draft.message} placeholder="Write your reply…"
          onChange={e=>patch({message:e.target.value.replace(/[\r\n]+/g," ")})}/>
      </label>
      {socialReply?.url && <ShortenOption channel="social" preview={socialReply}
        onChange={shortenSocial=>patch({shortenSocial})}/>}
      {smsReply?.url && <ShortenOption channel="SMS" preview={smsReply}
        onChange={shortenLink=>patch({shortenLink})}/>}
      {(socialReply?.url || smsReply?.url) && !socialReply?.savings && !smsReply?.savings &&
        <small>The original link is already short.</small>}
    </fieldset>
  </section>;
}

function SermonReplyFields({draft, invalid, patch, canEdit}) {
  const {message} = draft;
  return <section className="panel reply-fields">
    <h2>SERMON reply</h2>
    <p className="hint">Central adds a button in Messenger and a YouTube link on Instagram.</p>
    <label>Message before the link
      <textarea rows="4" readOnly={!canEdit} value={message} aria-invalid={!!invalid}
        aria-describedby="sermon-intro-help" onChange={e=>patch({message:e.target.value})}/>
    </label>
    <ShortenOption channel="social" preview={socialPreview(draft,null,true)} disabled={!canEdit}
      onChange={shortenSocial=>patch({shortenSocial})}/>
    <div className="km-buttons km-sermon-options">
      <small id="sermon-intro-help" role="status" className={invalid?"notice":""}>{invalid || "One line, up to 240 characters. Leave out links."}</small>
      {canEdit && <button className="text" disabled={message===defaultSermonIntro}
        onClick={()=>patch({message:defaultSermonIntro})}>Restore default</button>}
    </div>
  </section>;
}

function PreviewLink({href, target, title}) {
  const className = title ? "km-reply-button" : "km-plain-link";
  if (!href) return <span className={className}>{title || target || "Link goes here"}</span>;
  return <a className={className} target="_blank" rel="noopener noreferrer" href={href}>{title || target}</a>;
}

function ReplyPreview({draft, channels, sermon, data}) {
  const social = channels.length>0;
  const label = draft.keyword || "KEYWORD";
  const {url,target,shortened,label:linkLabel} = socialPreview(draft,data,sermon);
  const href = ["next","newsletter","workflow"].includes(draft.kind) ? url.replace("https://central.crosspointe.tv","") : url;
  return <section className="panel km-preview">
    <div className="reels-heading">
      <h2>{social ? channelNames(channels) : draft.createSms ? "SMS only" : "Choose a reply channel"}</h2>
      {social && <small>{draft.message.length}/240</small>}
    </div>
    {social ? <>
      {sermon ? <p>Linked Reels open the selected sermon. Other posts, unlinked Reels and direct messages use the latest sermon.</p> :
        <p>Guests can send <strong>{label}</strong> by itself in a direct message or as a top-level comment on any post or Reel.</p>}
      {channels.map(channel=>{
        const messenger = channel==="facebook";
        const title = messenger && target && replyButtonTitle({...draft,url});
        return <section key={channel} className={"sample km-"+channel}>
          <h3>{messenger ? "Messenger" : "Instagram"} DM preview</h3>
          <span className="bubble guest">{label}</span>
          <div className="bubble church">
            {draft.message.trim() || "Your reply"}
            {draft.kind!=="message" && <PreviewLink href={href} target={linkLabel} title={title}/>}
          </div>
          {(title || shortened) && <small className="km-button-target">Destination · {target}</small>}
        </section>;
      })}
      {shortened && <p className="hint">Central creates the short link when it sends the reply. {channels.includes("instagram") && "The dots stand in for the link code. "}Preview links open the original destination.</p>}
      {target && !shortened && <p className="hint">The original link goes directly to the destination. Central won’t count clicks.</p>}
    </> : <p>{draft.createSms ? "Check the text before confirming live setup." :
      "Choose Facebook, Instagram or SMS to preview your reply."}</p>}
    {draft.createSms && <SmsPreview draft={draft} data={data}/>}
  </section>;
}

function replyStatus(draft, channels, data) {
  if (draft.createSms) return "SMS goes live after confirmation.";
  if (draft.kind === "workflow") return "Enrollment is off. Drafts stay paused.";
  if (!channels.length) return "Select a reply channel.";
  if (!draft.active) return "Social replies are paused.";
  if (closed(draft,data)) return "Newsletter signup is closed.";
  if (data.mode === "off") return "Automatic replies are off.";
  if (data.mode === "test") return "Test replies only.";
  return "All posts, Reels and direct messages.";
}

export function Keywords({data, navigate, request, refresh, setData, editing, setEditing, busy, setBusy}) {
  const [start, setStart] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [read, setRead] = useState(false);
  // Check the originally opened row. Typing SERMON in a new keyword never edits it.
  const sermon = start?.keyword === "SERMON";
  const changed = draft && (sermon ? draft.message.trim() !== start.message ||
    (draft.shortenSocial===false)!==(start.shortenSocial===false) :
    draft.createSms || JSON.stringify(channelSubmission(start)) !== JSON.stringify(channelSubmission(draft)));
  useEffect(()=>{ setEditing(!!changed); },[!!changed]);
  function open(w, sms = false) {
    setRead(w?.keyword==="READ");
    if (w?.keyword==="READ") {
      window.scrollTo(0,0);
      return;
    }
    setStart(w);
    setDraft(w?.keyword==="SERMON" ? w : w && {...w,
      channels:sms && !w.revision ? [] : w.smsOnly && !sms ? Object.keys(socialChannels) : selectedChannels(w),
      createSms:sms && !smsBlock(w,data),
    });
    setError(""); setSaved("");
    window.scrollTo(0,0);
  }
  if (read) return <Devotionals {...{data,request,setEditing,busy,setBusy}} close={()=>open(null)}/>;
  if (!draft) return <Library {...{navigate,request,data,open,refresh,saved,setSaved,setData,busy,setBusy}}/>;
  const enrollment = draft.kind === "workflow";
  const invalid = sermon && sermonIntroError(draft.message);
  const canEdit = data.canEdit===true;
  const canSave = sermon ? changed && !invalid : draft.keyword!=="READ" && (changed || (!draft.revision && !!draft.keyword));
  const channels = sermon ? Object.keys(socialChannels) : selectedChannels(draft);
  const patch = delta => {
    setError("");
    const next = {...draft,...delta};
    if (!sermon && smsBlock(next,data)) next.createSms = false;
    if (delta.channels?.length===0) next.active = false;
    setDraft(next);
  };
  async function save() {
    if (busy || !canEdit || !canSave) return;
    setBusy("Saving…");setError("");
    try {
      if (sermon) {
        const sermonReply = await saveSermonReply(draft,data,request);
        setData({...data,sermonReply});
        open(null);
        setSaved({keyword:"SERMON",text:"SERMON reply saved for Facebook and Instagram. Sermon links and SMS are unchanged."});
        return;
      }
      const result = await saveChannels(draft,data,request,confirm);
      if (!result) return;
      const {saved:w,smsResult} = result;
      setData({...withSmsResult(data,w.keyword,smsResult),workflows:[w,...data.workflows.filter(x=>x.keyword!==w.keyword)]});
      open(null);
      const social = w.smsOnly ? "Saved in Central." :
        "Reply saved for " + channelNames(selectedChannels(w)) + ". " +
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
      {sermon ? <SermonReplyFields draft={draft} {...{invalid,patch,canEdit}}/> :
        <ReplyFields {...{draft,patch,data,channels}}/>}
      <ReplyPreview {...{draft,channels,sermon,data}}/>
    </fieldset>
    <footer><div className="container">
      {error && <div className="toast error" role="alert">{error}<button aria-label="Dismiss" onClick={()=>setError("")}>×</button></div>}
      <div className="bar keyword-bar">
        <div className="summary"><strong>{draft.keyword || "New keyword"} · {channels.length ? channelNames(channels) : draft.createSms ? "SMS only" : "No channels"}</strong>
          <small>{sermon ? "Sermon links and Clearstream SMS stay unchanged." : replyStatus(draft,channels,data)}</small></div>
        {!sermon && channels.length>0 && <label><input type="checkbox" checked={!enrollment && draft.active} disabled={enrollment || !!busy || !data.canEdit} onChange={e=>patch({active:e.target.checked})}/> Enable social replies</label>}
        {canEdit && <button className="primary" onClick={save} disabled={!!busy || !canSave}>{busy || (sermon ? "Save SERMON reply" : draft.createSms ? "Review & save" : enrollment ? "Save paused draft" : "Save keyword")}</button>}
      </div>
    </div></footer>
  </>;
}
