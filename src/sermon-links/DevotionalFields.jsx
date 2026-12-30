import React, {useEffect, useState} from "react";
import {parsePassage} from "../../functions/scripture.js";
import {key} from "./domain.mjs";
import {socialChannels} from "./workflows.mjs";
import {maxPosts,planTitle,planUrl,postRows,positionTaken,secureUrl,seriesPosition,suggestedId} from "./devotionals.mjs";
import {DevotionalArtwork} from "./DevotionalArtwork.jsx";
import {WritingField} from "./DevotionalWriting.jsx";

const icons = {
  publishing:"M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 14h4m-4 3h7",
  overview:"M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  reply:"M4 4h16v13H10l-6 4V4zM8 9h8m-8 4h5",
  posts:"M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  up:"m6 15 6-6 6 6",down:"m6 9 6 6 6-6",close:"M6 6l12 12M18 6 6 18",
  trash:"M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
};
export function ReadIcon({name}) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none"><path d={icons[name]}/></svg>;
}
function Tool({name,label,...props}) {
  return <button className="read-tool" title={label} aria-label={label} {...props}><ReadIcon name={name}/></button>;
}
function Field({label,value,change,rows,...props}) {
  const Control = rows ? "textarea" : "input";
  return <label>{label}<Control value={value} rows={rows} onChange={e=>change(e.target.value)} {...props}/></label>;
}

export function Overview({plan,plans=[],patch,go,manualSlug,setManualSlug,request,setBusy,disabled,
  following,createNext}) {
  function updateSeries(change) {
    if (!plan.revision && !manualSlug) change.id = suggestedId({...plan,...change},plans);
    patch(change);
  }
  const orderInput = (key,label) => <Field label={label} value={plan[key] ?? ""}
    type="number" min={1} max={999} step={1} inputMode="numeric" placeholder="Optional"
    change={value=>updateSeries({[key]:value==="" ? null : Number(value)})}/>;
  return <>
    <h2>Overview</h2>
    <Field label="Devotional title" maxLength={160} value={plan.title}
      change={title=>updateSeries({title})}/>
    <Field label="Subtitle" placeholder="This week’s message or theme" maxLength={100}
      value={plan.subtitle || ""} change={subtitle=>updateSeries({subtitle})}/>
    <div className="read-order">
      {orderInput("week","Week")}{orderInput("part","Part")}
    </div>
    <small>Use the same title for the series. Number both parts within each week, or leave Week blank to count parts straight through.</small>
    {positionTaken(plans,plan) && <p role="status" className="notice">Another plan in this series already uses {seriesPosition(plan)}. Check the order before publishing.</p>}
    {following && <button type="button" className="text read-following" onClick={createNext}>
      ＋ Start {seriesPosition(following)} with blank days
    </button>}
    <WritingField label="Introduction" rows={4} maxLength={2000} value={plan.description} change={description=>patch({description})}/>
    <Field label="Plan URL slug" maxLength={80} readOnly={!!plan.revision} spellCheck={false}
      placeholder="your-plan" value={plan.id} change={id=>{setManualSlug(true);patch({id:id.toLowerCase()});}}/>
    <small>{planUrl(plan.id)}<br/>{plan.revision ? "The URL stays the same when you edit this plan." :
      "Use lowercase letters, numbers and hyphens. The URL is permanent after the first save."}</small>
    <DevotionalArtwork artwork={plan.artwork} onChange={artwork=>patch({artwork})}
      {...{request,setBusy,disabled}}/>
    <button className="km-action" onClick={()=>go("day-0")}>Edit Day 1 →</button>
  </>;
}

export function Reply({plan,patch,go}) {
  return <>
    <h2>READ reply</h2>
    <p className="hint">Write the private message for this devotional. Central adds the plan link.</p>
    <Field label="Message" rows={6} maxLength={240} value={plan.reply} change={reply=>patch({reply})}/>
    <div className="reels-heading"><small>Facebook and Instagram</small><small>{plan.reply.length}/240</small></div>
    <Field label="Messenger button label" maxLength={20} value={plan.button} change={button=>patch({button})}/>
    <div className="read-info">
      <strong>Devotional link</strong>
      <p>{planUrl(plan.id)}</p>
      <p>Instagram includes a link in the message. Messenger shows the button.</p>
    </div>
    <button className="km-action" onClick={()=>go("posts")}>Choose linked posts</button>
  </>;
}

function Passages({refs,change}) {
  return <div className="read-passages">
    <div className="reels-heading">
      <strong>Read</strong>
      <button className="text" disabled={refs.length>=12} onClick={()=>change([...refs,""])}>＋ Add passage</button>
    </div>
    {!refs.length && <p className="hint">Add one or more passages, such as Acts 21:27–22:22.</p>}
    {refs.map((ref,i)=>{
      const parsed = parsePassage(ref);
      const invalid = !!ref.trim() && !parsed;
      return <div className="read-item" key={i}>
        <div>
          <input aria-label={"Scripture passage "+(i+1)} value={ref} maxLength={100} placeholder="Acts 21:27–22:22"
            aria-invalid={invalid} onChange={e=>change(refs.map((v,j)=>j===i?e.target.value:v))}/>
          {invalid && <small className="notice">Use a Bible reference such as Acts 21:27–22:22.</small>}
        </div>
        <Tool name="close" label={"Remove passage "+(i+1)} onClick={()=>change(refs.filter((_,j)=>j!==i))}/>
      </div>;
    })}
  </div>;
}

function Links({links,change}) {
  function update(i,delta) {
    change(links.map((item,j)=>j===i?{...item,...delta}:item));
  }
  return <details className="read-links" open={links.length>0}>
    <summary>Additional links{links.length>0 && " ("+links.length+")"}</summary>
    {links.map(({label,url},i)=><div className="read-item" key={i}>
      <div>
        <Field label="Link label" maxLength={100} value={label} change={label=>update(i,{label})} placeholder="Find a group"/>
        <Field label="Destination" maxLength={2048} type="url" value={url} change={url=>update(i,{url})} placeholder="https://crosspointe.tv/"/>
        {url && !secureUrl(url.trim()) && <small className="notice">Enter an HTTPS link.</small>}
      </div>
      <Tool name="trash" label={"Remove link "+(i+1)} onClick={()=>change(links.filter((_,j)=>j!==i))}/>
    </div>)}
    <button className="km-action" disabled={links.length>=12} onClick={()=>change([...links,{label:"",url:""}])}>＋ Add link</button>
  </details>;
}

export function DayFields({plan,index,patch,move,remove}) {
  const day = plan.days[index];
  const edit = delta=>patch({days:plan.days.map(item=>item===day ? {...day,...delta} : item)});
  return <>
    <div className="reels-heading">
      <h2>Day {index+1}</h2>
      <div className="read-tools">
        <Tool name="up" label="Move day earlier" disabled={index===0} onClick={()=>move(-1)}/>
        <Tool name="down" label="Move day later" disabled={index===plan.days.length-1} onClick={()=>move(1)}/>
        <Tool name="trash" label="Remove day" disabled={plan.days.length===1} onClick={remove}/>
      </div>
    </div>
    <Field label="Day title" value={day.title} maxLength={160} placeholder="Name this day" change={title=>edit({title})}/>
    <Passages refs={day.refs} change={refs=>edit({refs})}/>
    <WritingField label="Devotional thought (optional)" rows={4} maxLength={12000} value={day.body} change={body=>edit({body})}
      placeholder="What do you want the reader to notice?"/>
    <WritingField label="Reflect" rows={9} maxLength={4000} value={day.reflect} change={reflect=>edit({reflect})}
      placeholder="What can the reader reflect on today?"/>
    <WritingField label="Respond" rows={5} maxLength={4000} value={day.respond} change={respond=>edit({respond})}
      placeholder="Give the reader one action to take today."/>
    <Links links={day.links} change={links=>edit({links})}/>
  </>;
}

function postDate(value) {
  return Number.isFinite(Date.parse(value)) && new Date(value).toLocaleDateString("en-US",{
    month:"short",day:"numeric",year:"numeric",timeZone:"America/Chicago",
  });
}

export function Posts({plan,plans,patch,request,setChannel,disabled}) {
  const [query,setQuery] = useState("");
  const [feed,setFeed] = useState(null);
  const [refresh,setRefresh] = useState(0);
  useEffect(()=>{
    let active = true;
    setFeed(null);
    request({action:"postLabels"}).then(result=>{
      if (active) setFeed(result.clips || []);
    }).catch(()=>{if (active) setFeed(false);});
    return ()=>{active=false;};
  },[refresh,request]);
  const rows = postRows(plans,plan,feed || []).filter(({post})=>
    [post.platform,post.caption,post.url,post.mediaId,postDate(post.publishedAt)].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <div className="reels-heading">
      <h2>Linked posts</h2>
      <button className="text refresh" disabled={feed===null} onClick={()=>setRefresh(refresh+1)}>Refresh</button>
    </div>
    <p className="hint">A new READ comment on a selected post or Reel gets this devotional, even after a newer plan comes out. Unlinked posts get no READ reply.</p>
    <input type="search" aria-label="Search posts" placeholder="Search Facebook and Instagram" value={query} onChange={e=>setQuery(e.target.value)}/>
    <small>{plan.posts.length} of {maxPosts} selected · Saving a draft leaves live and scheduled links unchanged.</small>
    {feed===null && <p className="hint" role="status">Loading recent posts…</p>}
    {feed===false && <p className="notice" role="alert">Couldn’t refresh recent posts. Saved selections are still available.</p>}
    {feed && !rows.length && <p className="hint">{query?"No matching posts.":"No recent posts found."}</p>}
    <div className="read-posts">
      {rows.map(({post,selected,owner,live,scheduled})=>{
        const date = postDate(post.publishedAt);
        return <div className="read-post" key={key(post)} data-selected={selected}>
          <label>
            <input type="checkbox" checked={selected} disabled={disabled || !selected && (!!owner || plan.posts.length>=maxPosts)}
              onChange={e=>{
                patch({posts:e.target.checked ? [...plan.posts,post] : plan.posts.filter(item=>key(item)!==key(post))});
                setChannel(post.platform);
              }}/>
            <span>
              <small><i className={post.platform} aria-hidden="true"/>{socialChannels[post.platform]}{date && " · "+date}</small>
              <strong>{post.caption || post.mediaId}</strong>
              {owner && <small>Assigned to {planTitle(owner)}</small>}
              {live && <small>Linked now</small>}
              {scheduled && <small>Linked in the scheduled version</small>}
              {(live || scheduled) && !selected && <small className="notice">Excluded from this draft</small>}
            </span>
          </label>
          {secureUrl(post.url) && <a href={post.url} target="_blank" rel="noopener noreferrer"
            aria-label={"Open "+socialChannels[post.platform]+" post "+post.mediaId}>↗</a>}
        </div>;
      })}
    </div>
  </>;
}
