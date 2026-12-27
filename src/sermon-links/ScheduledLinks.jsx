import React, {useEffect, useState} from "react";
import {watch} from "./domain.mjs";
import {matchingWindowEnded, maxCaptionLength, minCaptionLength, planRequest, reelPlatforms, scheduledTime} from "./scheduled.mjs";

export function ScheduledLinks({visible, plans, selected, showForm, closeForm, create, cancel, busy}) {
  const [platforms, setPlatforms] = useState([]);
  const [localTime, setLocalTime] = useState("");
  const [caption, setCaption] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!visible || !plans.length) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [visible, plans.length]);

  async function submit(event) {
    event.preventDefault();
    if (busy || !selected) return;
    setError("");
    let body;
    try {
      body = planRequest({platforms, caption, localTime, videoId:selected.videoId});
    } catch (err) {
      setError(err.message);
      return;
    }
    if (await create(body)) {
      setPlatforms([]);
      setLocalTime("");
      setCaption("");
      closeForm();
    }
  }

  return <div className="scheduled-reels" hidden={!visible}>
    {showForm && <form className="schedule-form" onSubmit={submit}>
      <div className="schedule-heading">
        <h3>Schedule a Reel link</h3>
        <button type="button" className="text" onClick={() => {setError(""); closeForm();}}>Close form</button>
      </div>
      <p>Schedule or publish the Reel in Meta. Central schedules only the link.</p>
      <p className="schedule-target">
        {selected ? <>YouTube destination <strong>{selected.title}</strong></> : "Choose a YouTube video to schedule this link."}
      </p>
      {selected?.scheduledAt && <p>YouTube is scheduled for {scheduledTime(selected.scheduledAt)}. Early comments won’t receive a link while YouTube is private.</p>}
      <fieldset className="schedule-platforms">
        <legend>Where will the Reel publish?</legend>
        {Object.entries(reelPlatforms).map(([id, name]) => <label key={id}>
          <input type="checkbox" checked={platforms.includes(id)}
            onChange={e => {
              setError("");
              setPlatforms(e.target.checked ? [...platforms, id] : platforms.filter(p => p !== id));
            }}/>
          {name}
        </label>)}
      </fieldset>
      <div className="schedule-field">
        <label htmlFor="reel-publish-time">Expected Reel publish date and time (Central)</label>
        <input id="reel-publish-time" type="datetime-local" required value={localTime}
          onChange={e => {setError(""); setLocalTime(e.target.value);}}/>
      </div>
      <div className="schedule-field">
        <label htmlFor="reel-caption">Exact full caption</label>
        <p id="reel-caption-hint">Paste the caption from Meta, including hashtags and punctuation. Use at least 10 characters.</p>
        <textarea id="reel-caption" rows={4} required minLength={minCaptionLength} maxLength={maxCaptionLength}
          value={caption} aria-describedby="reel-caption-hint reel-caption-limit"
          onChange={e => {setError(""); setCaption(e.target.value);}}/>
        <small id="reel-caption-limit">{caption.length.toLocaleString("en-US")} / 2,200 characters</small>
      </div>
      {error && <p className="schedule-review" role="alert">{error}</p>}
      <button className="primary" disabled={!!busy || !selected}>Save scheduled link</button>
    </form>}
    <div className="scheduled-reels-list">
      <h3>Scheduled links</h3>
      <p className="hint">Central links a Reel when exactly one on the selected platform has the full caption and publishes within 10 minutes of the expected time. Refresh to see matches.</p>
      {!plans.length && <p className="scheduled-empty">No scheduled links yet.</p>}
      {plans.length > 0 && <ul>
        {[...plans].sort((a,b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt)).map(plan => {
          const review = matchingWindowEnded(plan.scheduledAt, now);
          return <li key={plan.id}>
            <div className="scheduled-plan-heading">
              <span className={plan.platform} aria-hidden="true"/>
              <strong>{reelPlatforms[plan.platform]}</strong>
              <small className={review ? "schedule-review" : ""}>{review ? "Needs review" : "Pending"}</small>
            </div>
            <time dateTime={plan.scheduledAt}>{scheduledTime(plan.scheduledAt)}</time>
            <a href={watch(plan.videoId)} target="_blank" rel="noreferrer">{plan.title || "YouTube video"}</a>
            {review && <p>Central hasn’t confirmed a unique match. Refresh, then check published Reels. If needed, link the correct Reel manually and cancel this plan.</p>}
            <details>
              <summary>View caption</summary>
              <p>{plan.caption}</p>
            </details>
            <button className="text cancel-schedule" type="button" disabled={!!busy}
              aria-label={"Cancel link for " + reelPlatforms[plan.platform] + " Reel for " + (plan.title || "YouTube video")}
              onClick={() => cancel(plan)}>Cancel link</button>
          </li>;
        })}
      </ul>}
    </div>
  </div>;
}
