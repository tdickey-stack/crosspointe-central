import React, {useEffect, useRef, useState} from "react";
import {parsePassage} from "../../functions/scripture.js";
import {DevotionalText} from "../devotional-text.mjs";
import {socialExample} from "../../functions/conversations/social-link.js";
import {passageUrl, planUrl, secureUrl, seriesPosition, validArtwork} from "./devotionals.mjs";

export function CopyLink({url,label}) {
  const [copied,setCopied] = useState(false);
  useEffect(()=>{
    if (!copied) return;
    const timer = setTimeout(()=>setCopied(false),2000);
    return ()=>clearTimeout(timer);
  },[copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch { window.prompt("Copy this link",url); }
  }
  return <button className="text" onClick={copy} aria-label={"Copy link to "+label} aria-live="polite">
    {copied?"Copied":"Copy link"}
  </button>;
}

function ChannelPreview({plan,channel,setChannel,openReader}) {
  const instagram = channel==="instagram";
  return <>
    <div className="read-card">
      <div className="read-brand">
        <img src="/favicon.svg" alt=""/>
        <div><strong>CrossPointe Church</strong><small>{instagram?"Instagram":"Messenger"}</small></div>
      </div>
      <div className="read-chat">
        <span className={instagram?"read-ig":""}>READ</span>
        <div><p>{plan.reply || "Your message"}</p>
          <button className={instagram?"read-short":""} onClick={openReader}>
            {instagram ? socialExample : plan.button || "Start devotional"}
          </button>
        </div>
      </div>
    </div>
    <div className="read-networks" role="group" aria-label="Preview channel">
      {["instagram","facebook"].map(network=><button key={network} aria-pressed={channel===network}
        onClick={()=>setChannel(network)}><i className={network} aria-hidden="true"/>{network==="instagram"?"Instagram":"Messenger"}</button>)}
    </div>
    <p className="hint">The preview opens this draft. Central links to {planUrl(plan.id)}{instagram?" and may shorten the link when it sends the message.":"."}</p>
  </>;
}

function CentralPreview({plan,index,openDay}) {
  const day = plan.days[index];
  const days = useRef(null);
  useEffect(()=>{
    const active = days.current?.querySelector('[aria-pressed="true"]');
    if (active) days.current.scrollLeft = active.offsetLeft - 14;
  },[index]);
  return <div className="read-card">
    <div className="read-brand"><img src="/favicon.svg" alt=""/><strong>CrossPointe Central</strong></div>
    <div className="read-cover">
      {validArtwork(plan.artwork) && <img key={plan.artwork} src={plan.artwork} alt="" referrerPolicy="no-referrer"
        onError={event=>{event.currentTarget.hidden=true;}}/>}
      <div>
        <b>{[seriesPosition(plan),plan.days.length+"-day devotional"].filter(Boolean).join(" · ")}</b>
        <strong>{plan.title || "Your devotional"}</strong>
        {plan.subtitle && <span className="read-subtitle">{plan.subtitle}</span>}
        <DevotionalText value={plan.description}/>
      </div>
    </div>
    <div className="read-mini-days" ref={days} role="group" aria-label="Preview day">
      {plan.days.map((item,i)=><button key={item.id} aria-pressed={index===i} onClick={()=>openDay(i)}>Day {i+1}</button>)}
    </div>
    {day && <article key={day.id} tabIndex={0} aria-label={"Day "+(index+1)+" preview"}>
      <h3>{day.title || "Day "+(index+1)}</h3>
      <h4>Read</h4>
      {day.refs.map((ref,i)=>{
        const passage = parsePassage(ref);
        return passage && <div className="read-ref" key={i}>
          <a href={"/bible?passage="+encodeURIComponent(passage.code)} target="_blank" rel="noopener noreferrer">{passage.label}</a>
          <CopyLink key={passage.code} url={passageUrl(passage.code)} label={passage.label}/>
        </div>;
      })}
      {day.body?.trim() && <DevotionalText value={day.body}/>}
      {day.reflect && <><h4>Reflect</h4><DevotionalText value={day.reflect}/></>}
      {day.respond && <><h4>Respond</h4><DevotionalText value={day.respond}/></>}
      {day.links.map(({label,url},i)=>secureUrl(url) && <a key={i} href={url} target="_blank" rel="noopener noreferrer">{label || url} ↗</a>)}
    </article>}
  </div>;
}

export function DevotionalPreview({plan,index,openDay,preview,setPreview,channel,setChannel,formRef,previewRef}) {
  return <section className="read-preview" ref={previewRef} aria-label="Live preview">
    <div className="reels-heading">
      <h2>Live preview</h2>
      <div className="tabs" role="group" aria-label="Preview type">
        {["Central","DM"].map(type=><button key={type} aria-pressed={preview===type} onClick={()=>setPreview(type)}>{type}</button>)}
      </div>
    </div>
    {preview==="DM" ? <ChannelPreview {...{plan,channel,setChannel}} openReader={()=>setPreview("Central")}/> :
      <CentralPreview {...{plan,index,openDay}}/>}
    <button className="text read-jump" onClick={()=>formRef.current.scrollIntoView()}>↑ Back to editor</button>
  </section>;
}
