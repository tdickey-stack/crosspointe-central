import {trackPlanDays, trackPlanStart} from "./devotional-metrics.mjs";
import React, {useEffect, useLayoutEffect, useRef, useState} from "react";
import {createRoot} from "react-dom/client";
import {ScriptureReader, PassageReader, PassageTranslation,
  mountYouVersionReader as mountStudy} from "./youversion-reader.jsx";
import {parsePassage} from "../functions/scripture.js";
import {libraryURL, planURL, passageURL, readBibleRoute, readProgress,
  saveProgress, seriesKey, seriesPosition} from "./devotional-navigation.mjs";
import "./everyday-bible.css";

const paths = {
  book: "M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14",
  check: "M5 12l4 4L19 6", back: "M20 12H4m7-7-7 7 7 7",
  right: "m9 6 6 6-6 6", arrow: "M4 12h16m-7-7 7 7-7 7",
  link: "M10 13a5 5 0 0 0 7 .3l3-3a5 5 0 0 0-7-7L11 5M14 11a5 5 0 0 0-7-.3l-3 3a5 5 0 0 0 7 7l2-2",
  share: "M12 15V3m-4 4 4-4 4 4M5 10H3v11h18V10h-2",
};
function Icon({name}) {
  return <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true"
    fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"
    strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

function Share({href, title}) {
  const [message, setMessage] = useState("");
  const [fallback, setFallback] = useState("");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function share() {
    const url = new URL(href, location.origin).href;
    try {
      if (navigator.share) return await navigator.share({title, url});
      await navigator.clipboard.writeText(url);
      setMessage("Copied");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setMessage(""), 2500);
    } catch (error) {
      if (error.name !== "AbortError") setFallback(url);
    }
  }
  return <div className="dv-share">
    <button type="button" className="dv-text" onClick={share} aria-live="polite"
      aria-label={message || "Share " + title}>
      <Icon name="share" />{message || "Share"}
    </button>
    {fallback && <input type="text" aria-label="Copy link" readOnly value={fallback}
      onFocus={event => event.target.select()} />}
  </div>;
}

function RouteLink({go, href, children, ...props}) {
  return <a href={href} {...props} onClick={event => {
    if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    go(href);
  }}>{children}</a>;
}

function Art({plan}) {
  return plan.artwork ? <img className="dv-art" src={plan.artwork} alt=""
    referrerPolicy="no-referrer" onError={e => { e.currentTarget.hidden = true; }} /> : null;
}
function invite(plan) {
  const {complete, last, done, resume} = readProgress(plan);
  return {label: complete ? "Read again" : (last >= 0 || done.length) ? "Continue" : "Start reading",
    href: planURL(plan.id, resume + 1), done};
}
function readingName(plan) {
  return [plan.title, seriesPosition(plan), plan.subtitle].filter(Boolean).join(" · ");
}
function groupKey(plan) {
  return seriesPosition(plan) ? "series:" + seriesKey(plan) : plan.id;
}
function readingOrder(a, b) {
  return (a.week || 0) - (b.week || 0) || (a.part || 0) - (b.part || 0);
}
function readingGroups(plans) {
  // Keep the catalog's release order between groups. Only numbered readings belong together.
  const groups = new Map();
  for (const plan of plans) {
    const key = groupKey(plan);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(plan);
  }
  for (const group of groups.values()) group.sort(readingOrder);
  return groups;
}
function Cover({plan, go, feature = false}) {
  const {label, href, done} = invite(plan);
  const position = seriesPosition(plan) || (feature && "This week");
  return <div className={"dv-cover" + (plan.title.length > 13 ? " dv-long" : "")}>
    <Art plan={plan} />
    <div className="dv-cover-copy">
      <span className="dv-kicker">{position && position + " · "}{plan.days.length}-day devotional</span>
      <h2>{plan.title}</h2>
      {plan.subtitle && <strong className="dv-subtitle">{plan.subtitle}</strong>}
      {plan.description && <p>{plan.description}</p>}
      {feature && <RouteLink go={go} href={href} className="dv-start">
        {label}<Icon name="arrow" />
      </RouteLink>}
      {feature && done.length > 0 && <small>{done.length} of {plan.days.length} complete</small>}
    </div>
  </div>;
}
function Feature({plan, go}) {
  const {label, href} = invite(plan);
  const position = seriesPosition(plan);
  return <RouteLink go={go} href={href} className="dv-feature">
    <span className="dv-thumb"><Art plan={plan} /></span>
    <span className="dv-feature-name">
      <small>{position ? position + " · " + plan.days.length + "-day devotional" : "This week’s devotional"}</small>
      <strong>{plan.title}</strong>
      {plan.subtitle && <span className="dv-subtitle">{plan.subtitle}</span>}
    </span>
    <span className="dv-feature-cta">{label}<Icon name="right" /></span>
  </RouteLink>;
}
function PlanRow({plan, go, grouped, current}) {
  const {label, href, done} = invite(plan);
  const position = seriesPosition(plan);
  return <RouteLink className="dv-old" href={href} go={go}>
    {!grouped && <span className="dv-thumb"><Art plan={plan} /></span>}
    <span className="dv-row-name">
      {!grouped && <strong>{plan.title}</strong>}
      {position && <span className="dv-position">
        {grouped && <span className="dv-sr">{plan.title} · </span>}{position}
        {current && <span className="dv-current">Current</span>}
      </span>}
      {plan.subtitle && <span className="dv-subtitle">{plan.subtitle}</span>}
      <small>{new Date(plan.publishedAt).toLocaleDateString("en-US", {
        month:"short",day:"numeric",year:"numeric",timeZone:"America/Chicago",
      })} · {done.length} of {plan.days.length} days complete</small>
    </span>
    <span className="dv-feature-cta">{label}<Icon name="right" /></span>
  </RouteLink>;
}
function Series({plans, go, currentId}) {
  return <div className="dv-series">
    {plans.map(plan => <PlanRow key={plan.id} plan={plan} go={go} grouped current={plan.id === currentId}/>)}
  </div>;
}
function Library({catalog, go}) {
  const groups = readingGroups(catalog.plans);
  const current = groups.get(groupKey(catalog.current));
  groups.delete(groupKey(catalog.current));
  return <>
    <Cover plan={catalog.current} go={go} feature />
    {current.length > 1 && <section className="dv-archive">
      <h2>In this series</h2>
      <Series plans={current} go={go} currentId={catalog.current.id} />
    </section>}
    {groups.size > 0 && <section className="dv-archive">
      <h2>Previous devotionals</h2>
      {Array.from(groups, ([key, plans]) => plans.length > 1 ?
        <section key={key}>
          <h3>{plans[0].title}</h3>
          <Series plans={plans} go={go} />
        </section> : <PlanRow key={key} plan={plans[0]} go={go} />)}
    </section>}
  </>;
}

function Text({value}) {
  return value.split(/\n\s*\n/).map((paragraph,i) => <p key={i}>{paragraph}</p>);
}
function Plan({plan, plans, number, go, reader}) {
  const [done, setDone] = useState(() => readProgress(plan).done);
  const index = number - 1;
  const day = plan.days[index];
  const marked = done.includes(day.id);
  const complete = done.length === plan.days.length;
  const following = complete && readingGroups(plans).get(groupKey(plan)).find(p => readingOrder(p, plan) > 0);
  const nextIndex = plan.days.findIndex((item, i) => i > index && !done.includes(item.id));
  const next = nextIndex < 0 ? plan.days.findIndex(d => !done.includes(d.id)) : nextIndex;
  const dayList = useRef(null);
  const article = useRef(null);
  const lastIndex = useRef(index);
  const [large, setLarge] = useState(false);
  useLayoutEffect(() => {
    saveProgress(plan, index, done);
    const list = dayList.current;
    const selected = list.children[index];
    list.scrollLeft = selected.offsetLeft - (list.clientWidth - selected.offsetWidth) / 2;
    if (lastIndex.current !== index) {
      lastIndex.current = index;
      article.current.focus({preventScroll:true});
      const area = document.getElementById("bible");
      const top = list.getBoundingClientRect().top;
      if (window.matchMedia("(max-width:760px)").matches) {
        area.scrollTop += top - area.getBoundingClientRect().top - 16;
      } else if (article.current.getBoundingClientRect().top < 100) {
        window.scrollBy(0, article.current.getBoundingClientRect().top - 100);
      }
    }
  }, [index, plan, done]);
  const select = n => go(planURL(plan.id, n), {replace:true, samePlan:true});
  return <div className="dv-plan">
    <div className="dv-controls">
      <RouteLink href={libraryURL} className="dv-text" go={go}><Icon name="back" />All devotionals</RouteLink>
      <button type="button" className="dv-text dv-size" aria-label="Larger text" aria-pressed={large}
        onClick={() => setLarge(!large)}>Aa</button>
      <Share href={planURL(plan.id)} title={readingName(plan)} />
    </div>
    <Cover plan={plan} go={go} />
    <div className="dv-layout">
      <aside className="dv-days">
        <div className="dv-flex"><strong>Reading plan</strong><small>{done.length} of {plan.days.length} complete</small></div>
        <progress aria-label="Days completed" value={done.length} max={plan.days.length}/>
        <div className="dv-daylist" ref={dayList}>
          {plan.days.map((item, i) => <button type="button" key={item.id}
            aria-current={index === i ? "step" : undefined} onClick={() => select(i+1)}>
            <span className={"dv-dot" + (done.includes(item.id) ? " is-done" : "")}>
              {done.includes(item.id) ? <><Icon name="check"/><span className="dv-sr">Completed</span></> : i + 1}
            </span>
            <span><small>Day {i+1}</small>{item.title}</span>
          </button>)}
        </div>
        <p>Progress is saved on this device.</p>
      </aside>
      <article className={"dv-chapter" + (large ? " dv-large" : "")} ref={article} tabIndex="-1">
        <span className="dv-label">Day {number} of {plan.days.length}</span>
        <h2>{day.title}</h2>
        <section className="dv-read">
          <div className="dv-flex"><h3 className="dv-label">Read</h3><PassageTranslation {...reader} /></div>
          {day.refs.map(parsePassage).filter(Boolean).map((ref,i) =>
            <RouteLink href={passageURL(ref.code, plan.id, number)} key={i} className="dv-ref" go={go}>
              <span><Icon name="book" /></span><strong>{ref.label}</strong><Icon name="right" />
            </RouteLink>)}
        </section>
        {day.body?.trim() && <div className="dv-copy"><Text value={day.body} /></div>}
        <section className="dv-reflect"><h3 className="dv-label">Reflect</h3><Text value={day.reflect}/></section>
        <section className="dv-respond"><h3 className="dv-label">Respond</h3><Text value={day.respond}/></section>
        {day.links?.map(({label,url},i) => <a className="dv-extra" key={i} href={url}
          target="_blank" rel="noopener noreferrer"><Icon name="link"/>{label}</a>)}
        <div className="dv-end">
          <button type="button" className={marked ? "dv-secondary" : "dv-dark"}
            title={marked ? "Undo completion" : undefined} aria-pressed={marked}
            onClick={() => {
              const updated = marked ? done.filter(id => id !== day.id) : [...done, day.id];
              setDone(updated);
              trackPlanDays(plan, updated);
            }}>
            <Icon name="check"/>{marked ? "Day " + number + " complete" : "Mark day complete"}
          </button>
          {marked && !complete && <button type="button" className="dv-next" onClick={() => select(next+1)}>
            Continue to day {next + 1}<Icon name="arrow"/>
          </button>}
        </div>
        {complete && <div className="dv-complete" role="status">
          <strong>You finished {readingName(plan)}!</strong>
          <p>What’s one thing you want to keep doing this week?</p>
          {following ?
            <RouteLink href={invite(following).href} className="dv-text" go={go}>
              Next in this series · {[seriesPosition(following), following.subtitle].filter(Boolean).join(" · ")}
              <Icon name="arrow" />
            </RouteLink> :
            <RouteLink href={libraryURL} className="dv-text" go={go}>Explore devotionals <Icon name="arrow" /></RouteLink>}
        </div>}
        <small className="dv-foot">Progress is saved on this device. Central counts starts and completed days without your name.</small>
      </article>
    </div>
  </div>;
}

function getLocation() {
  return {route: readBibleRoute(window.location), state: history.state};
}

function currentOffset() {
  return window.matchMedia("(max-width:760px)").matches ?
    document.getElementById("bible").scrollTop : window.scrollY;
}

export function EverydayBible({initialCatalog = null, ...props}) {
  const [{route, state}, setLocation] = useState(getLocation);
  const [catalog, setCatalog] = useState(initialCatalog);
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [pendingScroll, setPendingScroll] = useState(null);
  const pageRoot = useRef(null);
  const {id, screen, passage} = route;
  useEffect(() => {
    if (id && route.day && passage) trackPlanStart(id, route.day, passage.code);
  }, [id, route.day, passage?.code]);
  const reader = {appKey: props.appKey, theme: props.theme};
  const plan = id && catalog?.plans.find(p => p.id === id);
  const isPlan = screen === "plan";
  const standalone = screen === "bible";
  const activeLibrary = isPlan || screen === "library" || !!id;
  const day = route.day || (plan ? readProgress(plan).resume + 1 : 1);
  const needsCatalog = screen !== "passage" && screen !== "missing";
  useEffect(() => {
    if (!needsCatalog || catalog) return;
    const request = new AbortController();
    const timer = setTimeout(() => request.abort(), 15000);
    let mounted = true;
    (async () => {
      try {
        const res = await fetch("/api/devotionals", {signal:request.signal, cache:"no-store"});
        if (!res.ok) throw Error("Unable to load devotionals.");
        const data = await res.json();
        const current = data.plans.find(p => p.id === data.currentId);
        if (data.plans.length && !current?.days?.length) throw Error("Invalid devotional catalog.");
        if (mounted) setCatalog({plans:data.plans,current});
      } catch {
        if (mounted) setFailed(true);
      } finally { clearTimeout(timer); }
    })();
    return () => {mounted = false; clearTimeout(timer); request.abort();};
  }, [retry, needsCatalog, catalog]);

  useEffect(() => {
    function update() {
      if (location.hash && location.hash !== "#bible") return;
      const snapshot = getLocation();
      setLocation(snapshot);
      setPendingScroll(snapshot.state?.readingOffset || 0);
    }
    window.addEventListener("popstate",update);
    window.addEventListener("central:bible-route",update);
    return () => {
      window.removeEventListener("popstate",update);
      window.removeEventListener("central:bible-route",update);
    };
  }, []);
  useLayoutEffect(() => {
    if (pendingScroll === null || (needsCatalog && !standalone && !failed && !catalog)) return;
    if (window.matchMedia("(max-width:760px)").matches) {
      document.getElementById("bible").scrollTop = pendingScroll;
    } else window.scrollTo({top:pendingScroll,behavior:"instant"});
    pageRoot.current?.focus({preventScroll:true});
    setPendingScroll(null);
  }, [pendingScroll, needsCatalog, standalone, failed, catalog]);

  function go(url, {replace=false, samePlan=false}={}) {
    const opening = readBibleRoute(new URL(url,location.href));
    const fromPlan = isPlan && opening.screen === "passage" && opening.id === id;
    if (fromPlan) {
      // Even a generic shared plan URL must go back to the exact day read.
      history.replaceState({readingOffset:currentOffset()}, "", planURL(id, day));
    }
    const nextState = fromPlan ? {fromDevotional:planURL(id, day)} : {};
    history[replace ? "replaceState" : "pushState"](nextState, "", url);
    setLocation(getLocation());
    if (!samePlan) setPendingScroll(0);
  }
  const backURL = id ? planURL(id,route.day) : "/bible";
  const tab = (href,label,selected) => <RouteLink go={go} href={href}
    aria-current={selected ? "page" : undefined}>{label}</RouteLink>;
  const missing = screen === "missing" || (isPlan && catalog && (!plan || !plan.days[day-1]));
  return <div className="dv-shell">
    <nav className="dv-tabs" aria-label="Bible views">
      {tab("/bible","Bible",!activeLibrary)}
      {tab(libraryURL,"Devotionals",activeLibrary)}
    </nav>
    <div className="dv-page" ref={pageRoot} tabIndex="-1">
      {standalone && <>
        {catalog?.current && <Feature plan={catalog.current} go={go}/>}
        <div className="lab-study-panel dv-standalone"><div className="lab-study-bible-mount">
          <ScriptureReader {...props} />
        </div></div>
      </>}
      {screen === "passage" && <div className="dv-passage">
        <div className="dv-controls">
          <RouteLink className="dv-text" href={backURL} go={() => {
            if (id && state?.fromDevotional === backURL) history.back();
            else go(backURL,{replace:true});
          }}><Icon name="back"/>{id ? "Back to devotional" : "Back to Bible"}</RouteLink>
          {passage && <Share href={passageURL(passage.code)} title={passage.label}/>}
        </div>
        <div className="dv-paper">
          {passage ? <PassageReader {...reader} passage={passage} key={passage.code} /> :
            <p role="alert">We couldn’t open that Scripture reference. Check the book, chapter and verse, or open the Bible to find the passage.</p>}
        </div>
      </div>}
      {needsCatalog && !catalog && !standalone && <div className="dv-paper" role="status">
        {failed ? <>We couldn’t load devotionals. <button type="button" className="dv-text"
          onClick={() => {setFailed(false);setRetry(n => n+1);}}>Try again</button></> : "Loading devotionals…"}
      </div>}
      {missing && <div className="dv-paper" role="status">
        We couldn’t find this devotional or day. <RouteLink go={go} href={libraryURL} className="dv-text">Browse devotionals</RouteLink>
      </div>}
      {screen === "library" && catalog && (catalog.current ? <Library catalog={catalog} go={go} /> :
        <div className="dv-paper" role="status">No devotionals are available yet. <RouteLink go={go} href="/bible" className="dv-text">Open the Bible</RouteLink></div>)}
      {isPlan && plan && !missing && <Plan key={plan.id} {...{go,plan,reader}} plans={catalog.plans} number={day} />}
    </div>
  </div>;
}

// The Sunday Notes panel continues to mount its own reader and Bible position.
export function mountYouVersionReader(container, options) {
  if (!options?.everyday || !container) return mountStudy(container, options);
  const root = createRoot(container);
  root.render(<EverydayBible {...options} container={container} />);
  return () => root.unmount();
}
