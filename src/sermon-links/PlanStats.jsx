import React, {useEffect, useState} from "react";

export function CompletionSummary({stats}) {
  const {started, participating, completed, days} = stats;
  const percentage = started ? Math.round(100 * completed / started) : null;
  return <>
    <dl className="participation-totals">
      {[["Started", started], ["Marked a day", participating], ["Finished", completed]].map(([label,value]) =>
        <div key={label}><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div>)}
    </dl>
    {started > 0 ? <>
      <p><strong>{percentage}%</strong> of readers who started have marked every day complete.</p>
      <ol className="participation-days">
        {days.map(({id, title, completed}, index) => <li key={id}>
          <span>Day {index + 1} · {title}</span><b>{completed.toLocaleString()}</b>
          <progress value={completed} max={started} aria-label={"Day " + (index + 1) + " completions"}/>
        </li>)}
      </ol>
    </> : <p>No starts recorded yet.</p>}
  </>;
}

export function PlanStats({plan, request}) {
  const live = !!plan.publishedAt;
  const visible = live || !!plan.lastPublishedAt;
  const [attempt, refresh] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    setResult(null);
    request({action:"devotionalStats", id:plan.id}).then(stats => {
      if (active) setResult({id:plan.id, stats});
    }).catch(() => {
      if (active) setResult({id:plan.id, error:true});
    });
    return () => {active = false;};
  }, [request, plan.id, plan.revision, visible, attempt]);
  const loaded = result?.id === plan.id;
  return <section className="participation" aria-label="Reader participation">
    <div>
      <h3>Reader participation</h3>
      {visible && <button className="text" disabled={!loaded} onClick={()=>refresh(attempt+1)}>Refresh</button>}
    </div>
    {!visible ? <p>Starts and completions will appear here once this plan goes live.</p> :
      !loaded ? <p role="status">Loading participation…</p> :
        result.error ? <p role="alert">Couldn’t load participation. Try refreshing.</p> :
          <><small>{live ? "Published plan" : "Last published plan"} · All time</small>
            <CompletionSummary stats={result.stats}/></>}
    <small>Opening an assigned passage or marking a day counts as a start. Counts are estimated by browser.
      The same person can count twice on different devices.</small>
  </section>;
}
