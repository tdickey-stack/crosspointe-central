import React, {useCallback, useEffect, useMemo, useState} from "react";
import {createRoot} from "react-dom/client";
import {caption, groupClips, key, sermonChoices, sermonLinkVideoId, watch} from "./domain.mjs";
import {Analytics} from "./Analytics.jsx";
import {Keywords} from "./Keywords.jsx";
import {ScheduledLinks} from "./ScheduledLinks.jsx";
import {scheduledTime} from "./scheduled.mjs";
import {CentralHeader} from "./CentralHeader.jsx";
import {getKeywordManagerPageAccess_} from "../../functions/conversations/keyword-access.js";
import "./style.css";
import "./devotionals.css";

const icons = {
  check: "M5 12l4 4L19 6",
  refresh: "M20 10a8 8 0 1 0-1 6M20 4v6h-6",
  link: "M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  search: "M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 6 5 5",
  open: "M10 5H4v15h15v-6M14 4h6v6M20 4l-10 10",
  reel: "M4 4h16v16H4zM4 9h16M8 4l3 5m3-5 3 5m-7 3 4 2.5-4 2.5z",
  play: "M6 4l13 8-13 8z",
  close: "M6 6l12 12M18 6 6 18",
};
function Icon({name}) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]}/></svg>;
}
const platformName = {instagram:"Instagram", facebook:"Facebook", youtube:"YouTube"};
const date = value => !value ? "Original link" : new Date(value).toLocaleDateString("en-US", {
  month:"short", day:"numeric", year:"numeric", timeZone:"America/Chicago",
});
const countText = n => n + (n === 1 ? " Reel" : " Reels");
function Thumbnail({src, wide}) {
  return <span className={wide ? "thumb wide" : "thumb"}>
    <Icon name={wide ? "play" : "reel"}/>
    {src && <img key={src} loading="lazy" alt="" src={src} onError={e => {e.target.hidden = true;}}/>}
  </span>;
}
function Preview({url, label}) {
  if (!url) return null;
  return <a className="preview" href={url} aria-label={"Open " + label} title={"Open " + label}
    target="_blank" rel="noopener noreferrer"><Icon name="open"/></a>;
}

async function request(user, body) {
  const token = await user.getIdToken();
  const path = ["analytics","catalog"].includes(body.action) ? "/api/keyword-analytics" :
    ["createSms","reviewSmsDelete","deleteSms"].includes(body.action) ? "/api/keyword-setup" : "/api/sermon-links";
  const response = await fetch(path, {
    method:"POST", headers:{Authorization:"Bearer " + token, "Content-Type":"application/json"},
    body:JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw Object.assign(new Error(result?.error || "Central couldn’t load the links. Try again."), {
      status:response.status, code:result?.status,
    });
  }
  return result;
}

function LatestSermon({data}) {
  const {latest, fallback, direct, mode} = data;
  const status = enabled => !enabled || mode === "off" ? "Off" : mode === "test" ? "Test only" : "On";
  return <section className="latest" aria-label="Latest sermon">
    <div className="latest-info">
      <div className="latest-label">Latest sermon {latest && <span>· {date(latest.publishedAt)}</span>}</div>
      {latest ? <a href={watch(latest.videoId)} target="_blank" rel="noopener noreferrer">
        {latest.title} <Icon name="open"/>
      </a> : <strong>Couldn’t verify the latest video. Refresh to try again.</strong>}
      <p>Linked Reels use their YouTube destination once it’s available. Other posts, unlinked Reels and direct messages use the latest sermon.</p>
    </div>
    <details className="latest-details">
      <summary>How SERMON works</summary>
      <div>
        <p>Comment or message just the word SERMON. Capitalization doesn’t matter.</p>
        <p>Replies for unlinked posts · <b>{status(fallback)}</b><br/>Direct message replies · <b>{status(direct)}</b></p>
        <p>New sermons appear automatically after they’re published in the <a href="https://www.youtube.com/playlist?list=PLOKt-ynwCa9pEVdFFzdAXuXGru6urJoPF" target="_blank" rel="noopener noreferrer">church playlist</a>.</p>
        <strong>Clearstream text preview</strong>
        <blockquote>CrossPointe Church: Watch the latest sermon here: https://central.crosspointe.tv/sermon</blockquote>
        <p>Clearstream runs separately. Each text request gets one link and leaves list memberships unchanged.</p>
      </div>
    </details>
  </section>;
}

function VideoList({choices, selected, choose, canEdit, paste, view, changeView, scheduledUnavailable}) {
  const [expanded, setExpanded] = useState(false);
  const [input, setInput] = useState("");
  const visible = expanded ? [...choices] : choices.slice(0, 4);
  if (selected && !visible.some(v => v.videoId === selected.videoId)) visible.unshift(selected);
  return <section className="panel sermons">
    <h2>YouTube videos</h2>
    {canEdit && <div className="tabs video-tabs" role="group" aria-label="YouTube video availability">
      {[["published","Published"],["scheduled","Scheduled"]].map(([id,label]) => <button key={id}
        aria-pressed={view === id} onClick={() => {setExpanded(false); changeView(id);}}>{label}</button>)}
    </div>}
    {view === "scheduled" && scheduledUnavailable && <p className="notice">Couldn’t load scheduled YouTube videos. Paste a YouTube link to check it directly.</p>}
    <div className="video-list">
      {visible.map(v => <div key={v.videoId} className="video" data-selected={selected?.videoId === v.videoId}>
        <button className="choose" disabled={!canEdit} onClick={() => choose(v)} aria-pressed={selected?.videoId === v.videoId}>
          <Thumbnail wide src={"https://i.ytimg.com/vi/" + v.videoId + "/mqdefault.jpg"}/>
          <span className="description"><strong>{v.title}</strong>
            <span className="video-meta">
              {v.short && <small className="short-badge">Short</small>}
              {v.scheduledAt ? <time dateTime={v.scheduledAt}>{scheduledTime(v.scheduledAt)}</time> :
                <small>{v.publishedAt ? date(v.publishedAt) : "YouTube"}</small>}
            </span></span>
          <span className="radio"><Icon name="check"/></span>
        </button>
        <Preview url={watch(v.videoId)} label={v.title}/>
      </div>)}
      {!visible.length && (view !== "scheduled" || !scheduledUnavailable) &&
        <p className="video-empty">{view === "scheduled" ? "No scheduled YouTube videos found." : "No published YouTube videos found."}</p>}
    </div>
    {choices.length > visible.length || expanded ? <button className="text more" onClick={() => setExpanded(!expanded)}>
      {expanded ? "Show fewer" : "More videos"}</button> : null}
    {canEdit && <form className="paste" onSubmit={async e => {
      e.preventDefault();
      if (await paste(input)) setInput("");
    }}>
      <label htmlFor="youtube">Use a YouTube link</label>
      <div className="field"><Icon name="link"/><input id="youtube" type="url" required value={input}
        placeholder="Paste a video or Short link" onChange={e => setInput(e.target.value)}
        onPaste={async e => {
          const url = e.clipboardData.getData("text").trim();
          if (!sermonLinkVideoId(url)) return;
          e.preventDefault();
          setInput(url);
          if (await paste(url)) setInput("");
        }}/>
        <button disabled={!input.trim()}>Use link</button></div>
    </form>}
  </section>;
}

function ClipRow({group, chosen, toggle, canEdit, upcoming = false}) {
  const first = group[0];
  const count = group.filter(c => chosen.has(key(c))).length;
  const youtubeTime = upcoming ? first.videoScheduledAt : first.scheduledAt;
  const instagramMatch = group.find(c => c.platform === "facebook")?.instagramMatch;
  return <div className="clip" data-selected={count > 0}>
    <button className="pick" onClick={() => toggle(group)} disabled={!canEdit}
      aria-pressed={count === group.length ? true : count ? "mixed" : false}
      aria-label={"Select " + caption(first) + " on " + group.map(c => platformName[c.platform]).join(" and ")}>
      <span className="box">{count === group.length ? <Icon name="check"/> : count ? "–" : ""}</span>
      <Thumbnail src={group.find(c => c.thumbnail)?.thumbnail}/>
      <span className="description">
        <strong>{caption(first)}</strong>
        <small>{upcoming ? (first.scheduledAt ?
          <time dateTime={first.scheduledAt}>{scheduledTime(first.scheduledAt)}</time> : "Time unavailable") :
          date(first.publishedAt)}</small>
        {upcoming && first.missing && <small className="schedule-review">Missing from the unpublished feed</small>}
      </span>
    </button>
    {upcoming ? <div className="networks upcoming-networks">
      <span><i className="facebook" aria-hidden="true"/>Facebook</span>
      <span><i className="instagram" aria-hidden="true"/>Instagram auto-match</span>
    </div> : <div className="networks">{group.map(c => <div className="network" key={key(c)}>
        <button disabled={!canEdit} aria-label={platformName[c.platform] + " · " + caption(c)} aria-pressed={chosen.has(key(c))} onClick={() => toggle([c])}
          title={"Toggle " + platformName[c.platform] + " for " + caption(c)}><span className={c.platform} aria-hidden="true"/>
          {platformName[c.platform]}{chosen.has(key(c)) && <Icon name="check"/>}</button>
        <Preview url={c.url} label={platformName[c.platform] + " Reel"}/>
      </div>)}</div>}
    {(first.videoId || instagramMatch) && <div className="clip-destination">
      {first.videoId && <a className="destination" href={watch(first.videoId)} target="_blank" rel="noreferrer">
        <Icon name="link"/>{first.title || "View video on YouTube"}</a>}
      {first.pending && <small className="clip-status schedule-review">Waiting for YouTube publication
        {youtubeTime && <> · <time dateTime={youtubeTime}>{scheduledTime(youtubeTime)}</time></>}
      </small>}
      {!upcoming && instagramMatch === "waiting" && <small className="clip-status schedule-review">Waiting for Instagram</small>}
      {!upcoming && instagramMatch === "review" && <small className="clip-status schedule-review">
        Check Instagram · Link the published Instagram Reel manually if it’s available.
      </small>}
    </div>}
  </div>;
}

function Editor({user, profile}) {
  const keywordRequest = useCallback(body=>request(user,body),[user]);
  const [tab,setTab] = useState(() => {
    const requested = new URLSearchParams(location.search).get("tab");
    if (["analytics","sermons","keywords"].includes(requested)) return requested;
    return location.pathname === "/sermon-links" ? "sermons" : "keywords";
  });
  const words = tab === "keywords";
  const [filter,setFilter] = useState("");
  const [editing, setEditing] = useState(false);
  const [library, setLibrary] = useState(null);
  useEffect(()=>{
    const warn = e => { e.preventDefault(); e.returnValue = ""; };
    if (editing) window.addEventListener("beforeunload", warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  }, [editing]);
  function loadLibrary() {
    run("Loading keywords…",async()=>{
      const [social,sms] = await Promise.all([
        request(user,{action:"listWorkflows"}),
        request(user,{action:"catalog"}).catch(()=>null),
      ]);
      setLibrary(current=>({...social,sms,smsReview:current?.smsReview}));
    });
  }
  function switchPage(next,keyword="") {
    if (tab === next || busy) return;
    if (editing && !confirm("Discard unsaved keyword changes?")) return;
    setFilter(keyword);
    setEditing(false); setTab(next); notify(null);
    if (next==="keywords") loadLibrary();
    if (next==="sermons" && !data) refresh();
  }
  const [data, setData] = useState(null);
  const [selected, choose] = useState(null);
  const [videoView, setVideoView] = useState("published");
  const [reelView, setReelView] = useState("published");
  const [chosen, setChosen] = useState(new Set());
  const [linked, setLinked] = useState(false);
  const [query, search] = useState("");
  const [busy, setBusy] = useState("");
  const [message, notify] = useState(null);
  const scheduledReels = data?.canEdit && reelView === "scheduled";
  const source = scheduledReels ? "upcomingClips" : "clips";
  const clips = data?.[source];
  const groups = useMemo(() => scheduledReels ? (clips || []).map(c => [c]) : groupClips(clips || []), [clips, scheduledReels]);
  const picked = (clips || []).filter(c => chosen.has(key(c)));
  const changes = picked.filter(c => c.videoId !== selected?.videoId);
  const displayedVideoView = data?.canEdit ? videoView : "published";
  async function run(label, task) {
    setBusy(label);
    notify(null);
    try { await task(); return true; }
    catch (err) { notify({error:true, text:err.message || "Couldn’t connect. Try again."}); return false; }
    finally { setBusy(""); }
  }
  function reset() { setChosen(new Set()); notify(null); }
  function refresh() {
    if (chosen.size && !confirm("Refresh and clear your Reel selections?")) return;
    run("Loading videos…", async () => {
      const next = await request(user, {action:"list"});
      setData(next);
      choose(null);
      reset();
    });
  }
  useEffect(() => {
    if (words) loadLibrary();
    else if (tab==="sermons") refresh();
  }, []);
  function older() {
    run("Loading older links…", async () => {
      const page = await request(user, {action:"list", after:data.next});
      const ids = new Set(data.clips.map(key));
      const clips = [...data.clips, ...page.clips.filter(c => !ids.has(key(c)))];
      clips.sort((a,b) => b.publishedAt.localeCompare(a.publishedAt));
      setData({...data, clips, videos:sermonChoices([...data.videos, ...page.videos]), next:page.next, canEdit:page.canEdit});
    });
  }
  function toggle(group) {
    const next = new Set(chosen);
    const remove = group.every(c => next.has(key(c)));
    group.forEach(c => remove ? next.delete(key(c)) : next.add(key(c)));
    if (next.size > 50) return notify({error:true,text:"Save up to 50 Reels at once."});
    setChosen(next);
    notify(null);
  }
  function paste(input) {
    if (busy || !data.canEdit) return false;
    choose(null);
    return run("Checking YouTube…", async () => {
      const videoId = sermonLinkVideoId(input);
      if (!videoId) throw new Error("Paste a YouTube video or Short link.");
      const verified = await request(user, {action:"verify", videoId});
      const videos = data.videos.filter(v => v.videoId !== videoId);
      const scheduledVideos = (data.scheduledVideos || []).filter(v => v.videoId !== videoId);
      if (verified.scheduledAt) scheduledVideos.unshift(verified);
      else videos.unshift(verified);
      setData({...data, videos, scheduledVideos});
      setVideoView(verified.scheduledAt ? "scheduled" : "published");
      choose(verified);
    });
  }
  function changeVideoView(next) {
    if (videoView === next || busy) return;
    setVideoView(next);
    choose(null);
    notify(null);
  }
  function changeReelView(next) {
    if (busy || reelView === next) return;
    setReelView(next);
    setLinked(false);
    search("");
    reset();
  }
  function createPlan(body) {
    if (busy || !data.canEdit || !scheduledReels || body.videoId !== selected?.videoId) return false;
    return run("Scheduling…", async () => {
      const {plans} = await request(user, body);
      if (plans?.length !== body.platforms.length) {
        throw new Error("Central couldn’t confirm the scheduled links. Refresh to check them.");
      }
      const byId = new Map([...(data.plans || []), ...plans].map(plan => [plan.id, plan]));
      setData({...data, plans:[...byId.values()]});
      notify({text:plans.length === 1 ? "Scheduled one Reel link." : "Scheduled " + plans.length + " Reel links."});
    });
  }
  function cancelPlan(plan) {
    if (busy || !data.canEdit || !scheduledReels || !confirm("Cancel this scheduled " + platformName[plan.platform] + " Reel link?")) return;
    run("Canceling…", async () => {
      const {ok} = await request(user, {action:"cancelPlan", id:plan.id});
      if (!ok) throw new Error("Central couldn’t confirm the cancellation. Refresh and try again.");
      setData({...data, plans:data.plans.filter(item => item.id !== plan.id)});
      notify({text:"Canceled the scheduled Reel link."});
    });
  }
  function save(remove) {
    const affected = remove ? picked : changes;
    const count = countText(affected.length);
    if (busy || !data.canEdit || hidden || !affected.length || (!remove && !selected)) return;
    if (linked && !confirm(remove ? "Remove the sermon link from " + count + "?" +
      (scheduledReels ? "" : " Future SERMON requests will use the latest sermon when automatic replies are enabled.") :
      "Replace the link on " + count + " with “" + selected.title + "”?")) return;
    run("Saving…", async () => {
      const items = affected.map(({platform, mediaId, revision, videoId}) => ({platform, mediaId, revision, videoId}));
      const {updates} = await request(user, {
        action:scheduledReels ? "saveUpcoming" : "save", videoId:remove ? "" : selected.videoId, items,
      });
      const byId = new Map(updates.map(c => [key(c), c]));
      const cleared = scheduledReels ? {pending:false, videoScheduledAt:""} :
        {pending:false, scheduledAt:"", instagramMatch:""};
      const updated = clips.flatMap(c => {
        const update = byId.get(key(c));
        if (!update) return [c];
        if (scheduledReels && remove) {
          if (c.missing) return [];
          const {revision, videoId, title} = update;
          return [{...c, ...cleared, revision, videoId, title}];
        }
        return [{...c, ...cleared, ...update, thumbnail:update.thumbnail || c.thumbnail}];
      });
      setData({...data, [source]:updated});
      setChosen(new Set());
      search("");
      const waiting = updates.some(c => c.pending);
      notify({text:remove ? "Removed links from " + count + "." :
        "Linked " + count + " to “" + selected.title + "”." + (waiting ? " Waiting for YouTube publication." : "")});
    });
  }
  const counts = [false,true].map(tab => groups.filter(([c]) => Boolean(c.videoId) === tab).length);
  const visible = groups.filter(group => Boolean(group[0].videoId) === linked &&
    group.some(c => {
      const reelTime = scheduledReels ? (c.scheduledAt ? scheduledTime(c.scheduledAt) : "Time unavailable") : date(c.publishedAt);
      return [c.caption, c.title, c.platform, c.url, reelTime].join(" ").toLowerCase().includes(query.trim().toLowerCase());
    }));
  const shown = new Set(visible.flat().map(key));
  const hidden = picked.filter(c => !shown.has(key(c))).length;
  return <>
    <CentralHeader profile={profile} user={user} editing={editing}/>
    <main className="container">
      <div className="title"><h1>Keyword Manager</h1></div>
      <div className="subnav">
        <nav aria-label="Keyword Manager">
          {[["keywords","Keywords"],["sermons","Sermon links"],["analytics","Analytics"]].map(([id,name]) =>
            <button key={id} aria-pressed={tab===id} disabled={!!busy} onClick={()=>switchPage(id)}>{name}</button>)}
        </nav>
        {tab !== "analytics" && (words ? library : data) && <span className="delivery">
          {{off:"Social replies off",test:"Social test only",live:"Social replies live"}[(words ? library : data).mode] || "Social replies off"}
        </span>}
      </div>
      {tab === "analytics" ? <Analytics user={user} request={request} filter={filter}
        clips={data?.clips || []}/> : words ? <>
        {message && <p className="notice" role="alert">{message.text}</p>}
        {!library ? <div className="placeholder">{busy || <button onClick={loadLibrary}>Try again</button>}</div> :
          <>
            {!library.canEdit && <p className="notice">View only. Ask a Central admin for Keyword Manager edit access to change replies.</p>}
            <Keywords data={library} navigate={switchPage} request={keywordRequest} refresh={loadLibrary}
              setData={setLibrary} editing={editing} setEditing={setEditing} busy={busy} setBusy={setBusy}/>
          </>}
      </> : <>
      {data && <LatestSermon data={data}/>}
      {!data && <div className="placeholder">{busy || <button onClick={refresh}>Try again</button>}</div>}
      {data && <>
        {!data.canEdit && <p className="notice">View only. Ask a Central admin for Keyword Manager edit access to link Reels.</p>}
        {!!data.unavailable.length && <p className="notice">Couldn’t refresh {data.unavailable.map(k => platformName[k]).join(" or ")}. Saved links are still available.</p>}
        <fieldset className="grid" disabled={!!busy}>
          <VideoList choices={displayedVideoView === "scheduled" ? (data.scheduledVideos || []) :
            sermonChoices(data.latest ? [data.latest,...data.videos] : data.videos)}
            selected={selected} canEdit={data.canEdit} view={displayedVideoView} changeView={changeVideoView}
            scheduledUnavailable={data.scheduledUnavailable} choose={v => {choose(v); notify(null);}} paste={paste}/>
          <section className="panel reels">
            <div className="reels-heading">
              <h2>Reels</h2>
              <button className="text refresh" onClick={refresh}><Icon name="refresh"/>Refresh</button>
            </div>
            {data.canEdit && <div className="tabs reel-tabs" role="group" aria-label="Reel link availability">
              <button aria-pressed={!scheduledReels} onClick={() => changeReelView("published")}>Published Reels</button>
              <button aria-pressed={!!scheduledReels} onClick={() => changeReelView("scheduled")}>Scheduled Reels</button>
            </div>}
            <div className="toolbar">
              <div className="tabs" role="group" aria-label="Filter Reels by link status">{[false,true].map((tab,i) =>
                <button key={i} aria-pressed={linked === tab}
                  onClick={() => {if (linked !== tab) {setLinked(tab); reset(); search("");}}}>
                  {tab ? "Linked" : "Unlinked"} <span>{counts[i]}</span></button>)}</div>
              <div className="field"><Icon name="search"/><input type="search" aria-label="Search clips"
                placeholder="Search clips" value={query} onChange={e => search(e.target.value)}/></div>
            </div>
            {scheduledReels ? <>
              <p className="hint">Choose a Facebook Reel. Central matches Instagram by caption within 10 minutes of publication. Drafts may appear here.</p>
              {data.upcomingUnavailable && <p className="hint schedule-review" role="status">Some Facebook Reels may be missing. Refresh to try again.</p>}
            </> : <p className="hint">Select a row for both platforms, or choose one platform. Link only clips that need a specific sermon.</p>}
            {selected?.scheduledAt && <p className="hint schedule-review">Early comments won’t receive a link while YouTube is private.</p>}
            <div className="rows">{visible.map(group => <ClipRow key={key(group[0])} group={group}
              chosen={chosen} toggle={toggle} canEdit={data.canEdit} upcoming={scheduledReels}/>)}
              {!visible.length && <p className="placeholder">{query ? "No matches. Try another search." :
                linked ? "No linked Reels yet." : scheduledReels ?
                  (data.upcomingUnavailable ? "Use manual caption and time to prepare a link for an unlisted Reel." : "No unpublished Facebook Reels to link.") :
                  "No new Reels. Refresh after posting a clip."}</p>}
            </div>
            {data.canEdit && <ScheduledLinks visible={!!scheduledReels} plans={data.plans || []} selected={selected}
              create={createPlan} cancel={cancelPlan} busy={busy}/>}
            {!scheduledReels && data.next && <button className="text more" onClick={older}>Load older saved links</button>}
          </section>
        </fieldset>
      </>}
      </>}
    </main>
    {tab==="sermons" && <footer><div className="container">
      {message && <div className={"toast" + (message.error ? " error" : "")} role={message.error ? "alert" : "status"}>
        {message.text}<button aria-label="Dismiss" onClick={() => notify(null)}><Icon name="close"/></button></div>}
      {data && <div className="bar">
        {hidden > 0 && <button className="hidden" disabled={!!busy} onClick={() => search("")}>
          {hidden} selected outside this search · Show all
        </button>}
        <div className="summary"><strong>{busy || (picked.length ? countText(picked.length) + " selected" : "No Reels selected")}</strong>
          <small>{selected?.title || "Choose a YouTube video to get started"}</small></div>
        {picked.length > 0 && <button className="text clear" disabled={!!busy} onClick={reset}>Clear</button>}
        {linked && data.canEdit && <button className="unlink" disabled={!!busy || !!hidden || !picked.length} onClick={() => save(true)}>Unlink</button>}
        {data.canEdit && <button className="primary" disabled={!!busy || !!hidden || !selected || !changes.length} onClick={() => save(false)}>
          <Icon name="link"/>{linked ? "Replace link" : changes.length ? "Link " + countText(changes.length) : "Link Reels"}</button>}
      </div>}
    </div></footer>}
  </>;
}

function Workspace({user}) {
  const [profile, setProfile] = useState();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!window.firebase.firestore) {
      setError(true);
      return;
    }
    return window.firebase.firestore().doc(`centralAdmin/root/users/${user.uid}`)
      .onSnapshot(snapshot => setProfile(snapshot.data() || null), () => setError(true));
  }, [user.uid]);

  const access = profile?.active === true ? getKeywordManagerPageAccess_(profile.pageAccess) : "none";
  // Drop cached editor data and reload when the user's permission changes.
  if (!error && access !== "none") return <Editor key={access} user={user} profile={profile}/>;
  return <>
    <CentralHeader profile={profile} user={user}/>
    <main className="container placeholder">
      <h1>Keyword Manager</h1>
      {error ? <><p role="alert">Central couldn’t check your access.</p>
        <button className="primary" onClick={() => location.reload()}>Try again</button></> :
        <p role="status">{profile === undefined ? "Checking access…" :
          "Ask a Central admin to give you Keyword Manager access in Team & Permissions."}</p>}
    </main>
  </>;
}

function App() {
  const [user, setUser] = useState();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!window.firebase?.apps?.length) return setError("Central sign-in didn’t load. Refresh and try again.");
    return window.firebase.auth().onAuthStateChanged(setUser, () => setError("Couldn’t sign in. Refresh and try again."));
  }, []);
  if (user) return <Workspace key={user.uid} user={user}/>;
  return <main className="container placeholder"><h1>Keyword Manager</h1>
    <p>{error || (user === undefined ? "Opening Central…" : "Sign in with your CrossPointe Central account.")}</p>
    {user === null && <button className="primary" onClick={() => window.firebase.auth()
      .signInWithPopup(new window.firebase.auth.GoogleAuthProvider()).catch(() => setError("Couldn’t sign in. Try again."))}>Sign in with Google</button>}
  </main>;
}
createRoot(document.getElementById("root")).render(<App/>);
