import React, {useState} from "react";
import {browsePlans,followingWeek,hasDraft,liveTitle,planTitle,queuedTitle,scheduleInput,seriesPosition} from "./devotionals.mjs";
import {scheduledTime} from "./scheduled.mjs";

function DateLabel({at}) {
  return <time dateTime={at}>{scheduledTime(at)}</time>;
}

export function PlanStatus({plan,currentId}) {
  return <span className="read-status">
    {plan.scheduledAt && <span className="state read-scheduled">Scheduled · <DateLabel at={plan.scheduledAt}/></span>}
    {plan.publishedAt && <span className="state on">
      Live{currentId===plan.id && " · Current for READ"} · <DateLabel at={plan.publishedAt}/>
    </span>}
    {hasDraft(plan) && <span className="state">
      {plan.scheduledAt || plan.publishedAt ? "Draft changes" : "Draft"}
      {plan.updatedAt && <> · <DateLabel at={plan.updatedAt}/></>}
    </span>}
  </span>;
}

export function PlanBrowser({plans,currentId,selected,open,busy}) {
  const [filter,setFilter] = useState("All");
  const [query,setQuery] = useState("");
  const hasSeries = plans.some(item=>seriesPosition(item));
  const [bySeries,setBySeries] = useState(hasSeries);
  const matches = browsePlans(plans,filter,query,bySeries);
  return <section className="read-library" aria-label="Browse devotionals">
    <div className="reels-heading">
      <div className="tabs" role="group" aria-label="Filter plans">
        {["All","Draft","Scheduled","Live"].map(name=><button key={name}
          aria-pressed={filter===name} onClick={()=>setFilter(name)}>{name}</button>)}
      </div>
      <div className="field"><input type="search" aria-label="Search devotionals" placeholder="Search title, subtitle, week or URL"
        value={query} onChange={e=>setQuery(e.target.value)}/></div>
    </div>
    {hasSeries && <div className="read-sort">
      <label>Sort by <select value={bySeries?"series":"date"} onChange={e=>setBySeries(e.target.value==="series")}>
        <option value="series">Series order</option>
        <option value="date">Status and date</option>
      </select></label>
    </div>}
    <div className="read-plan-list">
      {matches.map(plan=><button key={plan.id} aria-current={selected===plan.id} disabled={!!busy} onClick={()=>open(plan)}>
        <span>
          <strong>{planTitle(plan)}</strong>
          <small>{plan.days.length}-day devotional · {plan.id}</small>
          {plan.scheduledTitle && queuedTitle(plan)!==planTitle(plan) && <small>Scheduled as “{queuedTitle(plan)}”</small>}
          {plan.publishedTitle && liveTitle(plan)!==planTitle(plan) && <small>Live as “{liveTitle(plan)}”</small>}
        </span>
        <PlanStatus {...{plan,currentId}}/>
      </button>)}
      {!matches.length && <p className="hint">No matching plans.</p>}
    </div>
  </section>;
}

export function Publishing({plan,localTime,setLocalTime,save,canEdit,lastRelease}) {
  const scheduled = !!plan.scheduledAt;
  return <>
    <h2>Publishing</h2>
    <p className="hint">Publishing makes this the current devotional in Central and for READ direct messages.</p>
    {scheduled && <div className="read-info">
      <strong>Scheduled for <DateLabel at={plan.scheduledAt}/></strong>
      <p>“{queuedTitle(plan)}” will publish with its saved reply and linked posts. Reschedule to include your latest edits.</p>
      {canEdit && <button className="text" onClick={()=>save("cancel")}>Cancel schedule</button>}
    </div>}
    {canEdit && <>
      <label>Publish date and time (Central)
        <input type="datetime-local" value={localTime} onChange={e=>setLocalTime(e.target.value)}/>
      </label>
      <small>Chicago time (CST or CDT). Saving a draft leaves the schedule unchanged.</small>
      {!scheduled && lastRelease && <button className="text read-next-week"
        onClick={()=>setLocalTime(followingWeek(lastRelease))}>Use one week after {scheduledTime(lastRelease)}</button>}
      <div className="read-schedule-actions">
        <button className="primary" onClick={()=>save("schedule")}>{scheduled?"Reschedule":"Schedule plan"}</button>
        {localTime!==scheduleInput(plan.scheduledAt) && <button className="text"
          onClick={()=>setLocalTime(scheduleInput(plan.scheduledAt))}>Reset time</button>}
      </div>
    </>}
    {plan.publishedAt && <div className="read-info">
      <strong>Live since <DateLabel at={plan.publishedAt}/></strong>
      <p>“{liveTitle(plan)}” is available to readers. Unpublishing removes public access and keeps your edits as a draft.</p>
      {canEdit && <button className="text" onClick={()=>save("unpublish")}>Unpublish</button>}
    </div>}
  </>;
}
