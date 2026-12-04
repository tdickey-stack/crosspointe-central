import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createClient, createCommandRunner, exchangeReviewLink, initializeSessions, requestReviewLink } from "./client.mjs";
import { chooseApprovalSession, consumeReviewFragment, createReviewLinkExchange, guestPackageId, takeInitialReviewLink } from "./magic-link.mjs";
import { emailKey, formatDueDate, isLocalPreview, STATUS_LABELS } from "./model.mjs";
import { PackageForm, PreferencesForm, SourceDate } from "./forms.jsx";
import { PackageDetail } from "./detail.jsx";
import { Avatar, Badge, Brand, Button, Empty, ErrorLine, Field, Icon } from "./ui.jsx";
import "./approvals.css";

const preview = isLocalPreview(location);
const mediaRefreshInterval = 20 * 60 * 1000;
const params = () => new URLSearchParams(location.search);
const routePackage = () => params().get("packageId") || "";
const routeMode = () => params().get("role") === "reviewer" ? "reviewer" : "creator";

function changeRoute(values) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (url.href !== location.href) history.pushState(null, "", url);
}

function linkFlow(link) {
  return { exchange: createReviewLinkExchange(link, exchangeReviewLink), status: "opening" };
}

const initialFlow = (() => {
  const link = takeInitialReviewLink(window);
  return link && !preview ? linkFlow(link) : null;
})();

function Gate({ packageId, sessions, hydrated, error, linkStatus, retryLink, retryConnection, signIn }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const [notice, setNotice] = useState("");
  const opening = linkStatus === "opening";
  const invalid = linkStatus === "invalid";
  const retry = linkStatus === "retry";
  const connecting = !hydrated && !error;
  async function attempt(action) {
    setLocalError("");
    setBusy(true);
    try { await action(); }
    catch (err) { setLocalError(err.message); }
    finally { setBusy(false); }
  }
  return <div className="gate-shell">
    <header className="header"><Brand /></header>
    <main className="gate-card" aria-busy={opening || connecting}>
      <span className="empty-symbol"><Icon name="checkSquare" size={26}/></span>
      <h1>{opening ? "Opening your review…" : packageId ? "Open your review" : "Creative approvals"}</h1>
      {opening ? <p role="status">Signing you in with your review link.</p> :
        <p>{packageId ? "Enter the email address that received the invitation to get a review link." : "Sign in to prepare creative packages and review your assignments."}</p>}
      <ErrorLine>{localError || error || (invalid ? "This review link is invalid or has expired." : retry ? "Central couldn’t open this review link. Try again." : "")}</ErrorLine>
      {error && !hydrated && <Button icon="refresh" onClick={retryConnection}>Retry connection</Button>}
      {retry && <Button className="primary" icon="refresh" onClick={retryLink} disabled={busy}>Try link again</Button>}
      {!opening && <>
        {connecting && <p role="status">Connecting to Central…</p>}
        {packageId && <form className="gate-form" onSubmit={event => {
          event.preventDefault();
          attempt(async () => {
            await requestReviewLink(packageId, emailKey(email));
            setNotice("If this email was invited, a review link is on its way.");
          });
        }}>
          <Field label="Invited email address"><input type="email" autoComplete="email" required value={email} disabled={busy} onChange={event => { setEmail(event.target.value); setNotice(""); }}/></Field>
          {notice && <p className="session-notice" role="status">{notice}</p>}
          <Button className={retry ? "" : "primary"} icon="mail" type="submit" disabled={busy}>{busy ? "Please wait…" : invalid || retry ? "Email me a new link" : "Email me a review link"}</Button>
        </form>}
        {sessions && <Button className={packageId ? "staff-sign-in" : "primary staff-sign-in"} disabled={busy} onClick={() => attempt(signIn)}>Sign in with Google</Button>}
      </>}
    </main>
  </div>;
}

async function verifiedGuest(user) {
  return { user, packageId: guestPackageId((await user.getIdTokenResult()).claims) };
}

function AuthenticatedApp() {
  const [state, setState] = useState({ sessions: null, staff: undefined, guest: undefined, mode: null, error: "" });
  const [route, setRoute] = useState(() => ({ packageId: routePackage(), flow: initialFlow }));
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const routeRef = useRef(route);
  const initialize = useRef(null);
  const guestSignIns = useRef(Promise.resolve());
  const setCurrentRoute = useCallback(next => {
    routeRef.current = next;
    setRoute(next);
  }, []);

  useEffect(() => {
    const sync = () => {
      const link = consumeReviewFragment(location, history);
      const packageId = routePackage();
      const current = routeRef.current;
      if (!link && packageId === current.packageId) return;
      current.flow?.exchange.clear();
      setCurrentRoute({ packageId, flow: link ? linkFlow(link) : null });
    };
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
    };
  }, [setCurrentRoute]);

  useEffect(() => {
    let active = true;
    const clean = [];
    let guestGeneration = 0;
    initialize.current ??= initializeSessions();
    initialize.current.then(sessions => {
      if (!active) return;
      setState(current => ({ ...current, sessions }));
      const connectError = error => { if (active) setState(current => ({ ...current, error: error.message })); };
      clean.push(sessions.staff.auth.onAuthStateChanged(user => {
        if (active) setState(current => ({ ...current, staff: user }));
      }, connectError));
      clean.push(sessions.guest.auth.onAuthStateChanged(async user => {
        const generation = ++guestGeneration;
        if (!user) {
          if (active) setState(current => ({ ...current, guest: null }));
          return;
        }
        const guest = await verifiedGuest(user).catch(() => ({ user, packageId: "" }));
        if (!active || generation !== guestGeneration) return;
        if (!guest.packageId && !routeRef.current.flow) {
          setState(current => ({
            ...current, guest: null,
            mode: current.mode || (routeRef.current.packageId ? "signedOut" : null),
          }));
          if (sessions.guest.auth.currentUser === user) sessions.guest.auth.signOut().catch(() => {});
        } else {
          setState(current => ({ ...current, guest }));
        }
      }, connectError));
    }).catch(error => {
      if (active) setState(current => ({ ...current, error: error.message }));
    });
    return () => { active = false; clean.forEach(off => off()); };
  }, [connectionAttempt]);

  useEffect(() => {
    const { flow } = route;
    const session = state.sessions?.guest;
    if (flow?.status !== "opening" || !session) return;
    let active = true;
    flow.exchange.open((token, signal) => {
      const signIn = guestSignIns.current.then(async () => {
        if (signal.aborted) return null;
        const credential = await session.auth.signInWithCustomToken(token);
        const guest = await verifiedGuest(credential.user);
        if (guest.packageId !== flow.exchange.packageId) {
          throw Object.assign(new Error("Review sign-in could not be verified."), { status: 403 });
        }
        return guest;
      });
      guestSignIns.current = signIn.catch(() => {});
      return signIn;
    }).then(result => {
      if (!active || routeRef.current.flow !== flow || result.status === "canceled") return;
      if (result.status === "ready") {
        flow.exchange.clear();
        setState(current => ({ ...current, guest: result.user, mode: "guest", error: "" }));
        setCurrentRoute({ packageId: route.packageId, flow: null });
      } else {
        setCurrentRoute({ ...route, flow: { ...flow, status: result.status } });
      }
    });
    return () => { active = false; };
  }, [route, state.sessions, setCurrentRoute]);

  const hydrated = state.staff !== undefined && state.guest !== undefined;
  const selected = hydrated && chooseApprovalSession({
    packageId: route.packageId,
    mode: state.mode,
    staff: state.staff,
    guest: state.guest,
    openingLink: Boolean(route.flow),
  });
  const { kind, user } = selected || {};
  const expireGuest = useCallback(expiredUser => {
    if (routeRef.current.flow) return;
    setState(current => current.guest?.user === expiredUser ?
      { ...current, guest: null, mode: "signedOut", error: "Your review session expired. Request a new link to continue." } : current);
  }, []);
  const client = useMemo(() => user ?
    createClient({ ...state.sessions[kind], user }, kind === "guest" ? expireGuest : undefined) : null,
  [user, state.sessions, kind, expireGuest]);

  function navigate(packageId) {
    routeRef.current.flow?.exchange.clear();
    changeRoute({ packageId });
    setCurrentRoute({ packageId, flow: null });
  }

  async function signOut() {
    routeRef.current.flow?.exchange.clear();
    await state.sessions[kind].auth.signOut();
    setState(current => ({ ...current, [kind]: null, mode: "signedOut" }));
  }

  if (client) return <Workspace key={`${kind}:${user.uid}`} client={client} packageId={route.packageId} onNavigate={navigate} signOut={signOut}/>;
  return <Gate key={route.packageId} packageId={route.packageId} sessions={state.sessions} hydrated={hydrated}
    error={state.error} linkStatus={route.flow?.status} retryLink={() => setCurrentRoute({ ...route, flow: { ...route.flow, status: "opening" } })}
    retryConnection={() => {
      if (!state.sessions) initialize.current = null;
      setState(current => ({ ...current, error: "" }));
      setConnectionAttempt(value => value + 1);
    }}
    signIn={async () => {
      const initial = routeRef.current.flow;
      const credential = await state.sessions.staff.auth.signInWithPopup(state.sessions.googleProvider());
      if (routeRef.current.flow && routeRef.current.flow !== initial) return;
      routeRef.current.flow?.exchange.clear();
      setCurrentRoute({ ...routeRef.current, flow: null });
      setState(current => ({ ...current, mode: "staff", staff: credential.user, error: "" }));
    }}/>;
}

function useDetail(client, id) {
  const [state, setState] = useState({ result: null, error: "", live: false });
  const lastSignal = useRef(null);
  const pendingFetch = useRef(null);
  const rerun = useRef(null);
  const authCheckedAt = useRef(0);
  const mediaRefreshedAt = useRef(0);
  const generation = useRef(0);
  const requestDetail = useCallback((renewMedia = false) => {
    if (pendingFetch.current) {
      rerun.current = { renewMedia: renewMedia || Boolean(rerun.current?.renewMedia) };
      return pendingFetch.current;
    }
    const requestGeneration = generation.current;
    const pending = client.get(id).then(result => {
      if (generation.current !== requestGeneration) return;
      authCheckedAt.current = Date.now();
      if (renewMedia || !mediaRefreshedAt.current) mediaRefreshedAt.current = authCheckedAt.current;
      setState(current => ({
        ...current,
        error: "",
        result: mergeDetail(current.result, result, renewMedia),
      }));
    }).catch(error => {
      if (generation.current !== requestGeneration) return;
      setState(current => ({ ...current, error: error.message, result: error.status === 403 || error.status === 404 || error.status === 401 ? null : current.result }));
    }).finally(() => {
      if (pendingFetch.current !== pending) return;
      pendingFetch.current = null;
      if (rerun.current && generation.current === requestGeneration) {
        const queued = rerun.current;
        rerun.current = null;
        requestDetail(queued.renewMedia);
      }
    });
    pendingFetch.current = pending;
    return pending;
  }, [client, id]);
  useEffect(() => {
    requestDetail(true);
    const off = client.watch(id, revision => {
      setState(current => current.live ? current : { ...current, live: true });
      if (revision !== lastSignal.current) { lastSignal.current = revision; requestDetail(); }
    }, () => setState(current => ({ ...current, live: false })));
    return () => { generation.current++; pendingFetch.current = null; rerun.current = null; off(); };
  }, [client, id, requestDetail]);
  useEffect(() => {
    if (preview) return;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (!state.live || now - mediaRefreshedAt.current >= mediaRefreshInterval ||
          now - authCheckedAt.current >= mediaRefreshInterval) {
        requestDetail(now - mediaRefreshedAt.current >= mediaRefreshInterval);
      }
    };
    const timer = window.setInterval(check, state.live ? 60000 : 15000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [state.live, requestDetail]);
  const update = (result) => {
    if (!result?.package || result.package.id !== id) return;
    setState(current => ({
      ...current, error: "", result: mergeDetail(current.result, result),
    }));
  };
  return { ...state, refresh: () => requestDetail(true), update };
}

function mergeDetail(current, next, renewMedia = false) {
  if (!current) return next;
  if (current.package.revision > next.package.revision) return current;
  const pkg = { deliveryIssues: next.canManage ? current.package.deliveryIssues : undefined, ...next.package };
  if (!renewMedia) {
    const assets = new Map(current.package.items.flatMap(item => item.versions.flatMap(version =>
      (version.assets || []).map(asset => [asset.id, asset]),
    )));
    for (const item of pkg.items) {
      for (const version of item.versions) {
        version.assets = version.assets?.map(asset => {
          const previous = assets.get(asset.id);
          return asset.status === previous?.status && asset.url && previous.url ?
            { ...asset, url: previous.url, thumbnailUrl: previous.thumbnailUrl || asset.thumbnailUrl } : asset;
        });
      }
    }
  }
  return { ...next, package: pkg };
}

function DetailRoute({ packageId, client, actor, toast, baseRun, onBack }) {
  const state = useDetail(client, packageId);
  async function run(action, fields) {
    const result = await baseRun(action, fields);
    if (result?.package) state.update(result);
    return result;
  }
  return <>
    {state.error && <div className="detail-notice"><ErrorLine action={<Button icon="refresh" className="soft" onClick={state.refresh}>Refresh</Button>}>{state.error}</ErrorLine></div>}
    {!state.result ? <main className="route-placeholder">{state.error ?
      <Empty icon="layers" title="Package unavailable" action={<Button icon="arrowLeft" onClick={onBack}>Back to packages</Button>}>Check that you signed in with the email address on the invitation.</Empty> :
      <span role="status">Loading review package…</span>}</main> :
      <PackageDetail pkg={state.result.package} canManage={state.result.canManage} actor={actor} client={client} run={run} refresh={state.refresh} toast={toast}/>}
  </>;
}

function WorkspaceNav({ page, setPage, actor, onPreferences, signOut, className = "" }) {
  return <aside className={`workspace-nav ${className}`} aria-label="Workspace navigation">
    <div className="nav-content">
      <span className="nav-caption">Workspace</span>
      {actor.canCreate && <button type="button" aria-current={page === "packages" ? "page" : undefined} onClick={() => setPage("packages")}><Icon name="layers"/> Packages</button>}
      <button type="button" aria-current={page === "reviews" ? "page" : undefined} onClick={() => setPage("reviews")}><Icon name="checkSquare"/> My reviews</button>
      <button type="button" onClick={onPreferences}><Icon name="bell"/> Notifications</button>
    </div>
    <div className="nav-bottom"><Avatar name={actor.name || actor.email}/><div><strong>{actor.name || actor.email}</strong><small>{actor.guest ? "Guest reviewer" : "Central account"}</small></div>{signOut && <Button icon="logout" className="icon-button" onClick={signOut} aria-label="Sign out"/>}</div>
  </aside>;
}

const metrics = [
  { key: "in_review", label: "In review", icon: "clock", color: "blue" },
  { key: "changes_requested", label: "Changes requested", icon: "message", color: "ochre" },
  { key: "approved", label: "Approved", icon: "circleCheck", color: "green" },
  { key: "draft", label: "Drafts", icon: "edit", color: "violet" },
];

function Dashboard({ actor, packages, sources, page, setPage, onOpen, onCreate, onPreferences, signOut }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const mine = page === "reviews";
  const list = packages.filter(pkg => !mine || (pkg.assignedToMe ?? !pkg.canManage));
  const search = query.trim().toLowerCase();
  const visible = list.filter(pkg => (filter === "all" || pkg.status === filter) &&
    (!search || [pkg.title, pkg.brief, pkg.ownerName].some(value => value?.toLowerCase().includes(search))))
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const heading = mine ? "My reviews" : "Creative approvals";
  function switchPage(next) { setPage(next); setQuery(""); setFilter("all"); }
  return <div className="dashboard-shell">
    <WorkspaceNav page={page} setPage={switchPage} actor={actor} onPreferences={onPreferences} signOut={signOut}/>
    <main className="dashboard">
      <div className="dashboard-heading"><div><h1>{heading}</h1>
        <p>{mine ? "Open an assigned package to give feedback and submit your decisions." : "Package creative work, collect feedback, and track sign-off."}</p></div>
        {!mine && actor.canCreate && <Button icon="plus" className="primary" onClick={() => onCreate(null)}>New package</Button>}
      </div>
      {!mine && <div className="metric-grid">
        {metrics.map(metric => <button className="metric" type="button" key={metric.key} aria-pressed={filter === metric.key} onClick={() => setFilter(filter === metric.key ? "all" : metric.key)}>
          <span className={`metric-icon ${metric.color}`}><Icon name={metric.icon} size={20}/></span>
          <strong>{list.filter(pkg => pkg.status === metric.key).length}</strong><span>{metric.label}</span>
        </button>)}
      </div>}
      <div className={`dashboard-columns ${!mine && actor.canCreate ? "with-intake" : ""}`}>
        <section className="package-list-panel">
          <header><div><h2>{mine ? "Assigned packages" : "Packages"}</h2><span className="count">{list.length}</span></div></header>
          <div className="list-filters">
            <label className="search"><Icon name="search" size={17}/><span className="sr-only">Search packages</span><input type="search" placeholder="Search packages" value={query} onChange={event => setQuery(event.target.value)}/></label>
            <label className="status-select"><span className="sr-only">Filter packages by status</span><select value={filter} onChange={event => setFilter(event.target.value)}>
              <option value="all">All statuses</option>{Object.entries(STATUS_LABELS).filter(([key]) => key !== "processing").map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select></label>
          </div>
          {visible.length ? <div className="package-rows">
            {visible.map(pkg => {
              const count = pkg.itemCount ?? pkg.items?.length ?? 0;
              const approved = pkg.approvedItemCount ?? 0;
              return <button className="package-row" type="button" key={pkg.id} onClick={() => onOpen(pkg.id)}>
                <span className={`package-symbol ${pkg.status}`}><Icon name="layers" size={19}/></span>
                <span className="package-row-title"><strong>{pkg.title}</strong><small>{count ? `${count} review ${count === 1 ? "item" : "items"}` : "No review items"}{approved > 0 && ` · ${approved} approved`}{mine && pkg.awaitingMyReview && " · Awaiting your review"}</small></span>
                <Badge status={pkg.status}/>
                {pkg.dueDate && <span className="row-date"><Icon name="calendar" size={15}/>{formatDueDate(pkg.dueDate)}</span>}
                <Icon name="chevronRight" size={17}/>
              </button>;
            })}
          </div> : <Empty icon={search ? "search" : "layers"} title={list.length ? "No packages match" : mine ? "No assigned packages" : "No packages yet"}>
            {list.length ? "Try another search or status." : mine ? "An assigned package will appear when Central sends it for review." : "Create a package to organize creative work for review."}
          </Empty>}
        </section>
        {!mine && actor.canCreate && <aside className="intake-panel">
          <div className="intake-heading"><span className="source-icon"><Icon name="source" size={21}/></span><div><h2>Creative requests</h2><p>Planning Center intake</p></div></div>
          {sources.length ? <div className="intake-list">{sources.map(source => <button type="button" className="intake-row" key={source.id} onClick={() => onCreate(source)}>
            <span><strong>{source.title}</strong><small><SourceDate source={source}/></small></span><Icon name="arrowRight" size={17}/>
          </button>)}</div> : <div className="intake-empty">New creative requests will appear here.</div>}
        </aside>}
      </div>
    </main>
  </div>;
}

function Workspace({ client, packageId, onNavigate, signOut, role, setRole, onSimulateRevision }) {
  const [home, setHome] = useState(null);
  const [error, setError] = useState("");
  const [page, setPage] = useState("packages");
  const [source, setSource] = useState(undefined);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const toastTimer = useRef(null);
  const listGeneration = useRef(0);
  const refresh = useCallback(async () => {
    const attempt = ++listGeneration.current;
    try {
      const result = await client.list();
      if (attempt !== listGeneration.current) return;
      setHome(result);
      setError("");
    } catch (err) {
      if (attempt === listGeneration.current) setError(err.message);
    }
  }, [client]);
  useEffect(() => {
    refresh();
    return () => { listGeneration.current++; clearTimeout(toastTimer.current); };
  }, [refresh]);
  const toast = (message) => {
    setNotice(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setNotice(""), 4500);
  };
  const open = (id) => {
    onNavigate(id);
    window.scrollTo(0, 0);
    if (!id) refresh();
  };
  const run = useMemo(() => createCommandRunner(client.execute), [client]);
  const actor = home?.actor;
  const currentPage = actor?.canCreate ? page : "reviews";
  const logout = signOut && (() => signOut().catch(err => setError(err.message)));
  return <>
    <header className="header">
      <Brand />
      <div className="header-location">
        <button type="button" onClick={() => open("")}>Approvals</button>
        {packageId && <><Icon name="chevronRight" size={14}/><span>Review package</span></>}
      </div>
      <div className="header-tools">
        {role && <div className="preview-control"><span>Local preview</span><select aria-label="Preview role" value={role} onChange={event => setRole(event.target.value)}><option value="creator">Creator</option><option value="reviewer">Reviewer</option></select></div>}
        {actor && <>
          <Button className="icon-button" icon="bell" aria-label="Approval notifications" onClick={() => setPreferencesOpen(true)}/>
          <span className="header-avatar" title={actor.name || actor.email}><Avatar name={actor.name || actor.email}/></span>
          {logout && <Button className="icon-button" icon="logout" aria-label="Sign out" onClick={logout}/>}
        </>}
      </div>
    </header>
    {error && <div className="detail-notice"><ErrorLine action={<Button className="soft" onClick={refresh}>Retry</Button>}>{error}</ErrorLine></div>}
    {!actor ? <main className="route-placeholder">{!error && <span role="status">Loading approvals…</span>}</main> : packageId ? <>
      <div className="detail-back">
        <Button icon="arrowLeft" className="text-button" onClick={() => open("")}>Back to {currentPage === "reviews" ? "my reviews" : "packages"}</Button>
        {role === "reviewer" && <Button icon="refresh" className="soft" onClick={() => toast(onSimulateRevision(packageId) ? "Preview sent a new version" : "No active review item to revise")}>Simulate new version</Button>}
      </div>
      <DetailRoute key={packageId} packageId={packageId} client={client} actor={actor} baseRun={run} toast={toast} onBack={() => open("")}/>
    </> : <Dashboard actor={actor} packages={home.packages} sources={home.sources} page={currentPage} setPage={setPage} onOpen={open} onCreate={setSource}
      onPreferences={() => setPreferencesOpen(true)} signOut={logout}/>}
    {source !== undefined && <PackageForm initialSource={source} sources={home?.sources || []} run={run} onClose={() => setSource(undefined)}
      onSaved={result => { setSource(undefined); toast("Package created"); open(result.package.id); }}/>}
    {preferencesOpen && actor && <PreferencesForm preferences={home.preferences} actor={actor} run={run} refresh={refresh} onClose={() => setPreferencesOpen(false)}/>}
    {notice && <div className="toast" role="status"><Icon name="circleCheck"/><span>{notice}</span><Button icon="x" className="icon-button" aria-label="Dismiss status" onClick={() => setNotice("")}/></div>}
  </>;
}

function PreviewApp({ fixtures }) {
  const [role, setRole] = useState(routeMode);
  const [packageId, setPackageId] = useState(routePackage);
  useEffect(() => {
    const sync = () => { setRole(routeMode()); setPackageId(routePackage()); };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const client = useMemo(() => fixtures.createPreviewClient(role), [fixtures, role]);
  return <Workspace key={role} client={client} packageId={packageId} onNavigate={id => {
    changeRoute({ packageId: id });
    setPackageId(id);
  }} role={role} onSimulateRevision={fixtures.simulateRevision}
    setRole={next => { changeRoute({ role: next }); setRole(next); }}/>;
}

const root = createRoot(document.getElementById("approvals-root"));
if (preview) import("./preview.mjs").then(fixtures => root.render(<PreviewApp fixtures={fixtures}/>));
else root.render(<AuthenticatedApp/>);
