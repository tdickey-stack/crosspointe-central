import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createClient, createCommandRunner, initializeSessions, requestAccess } from "./client.mjs";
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

function Gate({ packageId, sessions, error, onAuthenticated, signIn }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [phase, setPhase] = useState("email");
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const [notice, setNotice] = useState("");
  const receive = async () => {
    await requestAccess("requestCode", { packageId, email: emailKey(email) });
    setPhase("code");
    setNotice("If this email was invited, a verification code is on its way.");
  };
  async function attempt(action) {
    setLocalError("");
    setBusy(true);
    try { await action(); }
    catch (err) { setLocalError(err.message); }
    finally { setBusy(false); }
  }
  return <div className="gate-shell">
    <header className="header"><Brand /></header>
    <main className="gate-card">
      <span className="empty-symbol"><Icon name="checkSquare" size={26}/></span>
      <h1>{packageId ? "Open your review" : "Creative approvals"}</h1>
      <p>{packageId ? "Verify the email address that received the review invitation." : "Sign in to prepare creative packages and review your assignments."}</p>
      <ErrorLine>{localError || error}</ErrorLine>
      {!sessions && !error && <p role="status">Connecting to Central…</p>}
      {sessions && <>
        {packageId && <form className="gate-form" onSubmit={event => {
          event.preventDefault();
          attempt(phase === "email" ? receive : async () => {
            const result = await requestAccess("verifyCode", { packageId, email: emailKey(email), code: code.trim() });
            const credential = await sessions.guest.auth.signInWithCustomToken(result.customToken);
            onAuthenticated("guest", credential.user);
          });
        }}>
          <Field label="Invited email address"><input type="email" autoComplete="email" required value={email} readOnly={phase === "code"} disabled={busy} onChange={event => setEmail(event.target.value)}/></Field>
          {phase === "code" && <>
            <p className="session-notice" role="status">{notice}</p>
            <Field label="Verification code"><input autoFocus type="text" inputMode="numeric" autoComplete="one-time-code" required maxLength={12} value={code} disabled={busy} onChange={event => setCode(event.target.value)}/></Field>
          </>}
          <Button className="primary" icon={phase === "email" ? "mail" : "check"} type="submit" disabled={busy}>{busy ? "Please wait…" : phase === "email" ? "Send email code" : "Verify and open review"}</Button>
          {phase === "code" && <div className="gate-links">
            <Button className="text-button" disabled={busy} onClick={() => attempt(receive)}>Resend code</Button>
            <Button className="text-button" disabled={busy} onClick={() => { setPhase("email"); setCode(""); setNotice(""); setLocalError(""); }}>Change email</Button>
          </div>}
        </form>}
        <Button className={packageId ? "staff-sign-in" : "primary staff-sign-in"} disabled={busy} onClick={() => attempt(signIn)}>Sign in with Google</Button>
      </>}
      {error && !sessions && <Button icon="refresh" onClick={() => location.reload()}>Reload</Button>}
    </main>
  </div>;
}

function AuthenticatedApp() {
  const [state, setState] = useState({ sessions: null, users: { staff: undefined, guest: undefined }, active: null, error: "" });
  const initialize = useRef(null);
  useEffect(() => {
    let active = true;
    const clean = [];
    initialize.current ??= initializeSessions();
    initialize.current.then(sessions => {
      if (!active) return;
      setState(current => ({ ...current, sessions }));
      for (const kind of ["staff", "guest"]) {
        clean.push(sessions[kind].auth.onAuthStateChanged(user => {
          if (active) setState(current => ({ ...current, users: { ...current.users, [kind]: user } }));
        }, error => { if (active) setState(current => ({ ...current, error: error.message })); }));
      }
    }).catch(error => { if (active) setState(current => ({ ...current, error: error.message })); });
    return () => { active = false; clean.forEach(off => off()); };
  }, []);
  const authenticate = (kind, user) => setState(current => ({ ...current, active: kind, error: "", users: { ...current.users, [kind]: user } }));
  const hydrated = state.users.staff !== undefined && state.users.guest !== undefined;
  const kind = state.active || (routePackage() && state.users.guest ? "guest" : "staff");
  const user = hydrated ? state.users[kind] : null;
  const client = useMemo(() => user ? createClient({ ...state.sessions[kind], user }) : null, [user, state.sessions, kind]);

  async function signOut() {
    await state.sessions[kind].auth.signOut();
    authenticate(kind, null);
  }
  if (client) return <Workspace key={`${kind}:${user.uid}`} client={client} signOut={signOut}/>;
  return <Gate packageId={routePackage()} sessions={hydrated ? state.sessions : null} error={state.error}
    onAuthenticated={authenticate}
    signIn={async () => {
      const credential = await state.sessions.staff.auth.signInWithPopup(state.sessions.googleProvider());
      authenticate("staff", credential.user);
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

function Workspace({ client, signOut, role, setRole, onSimulateRevision }) {
  const [home, setHome] = useState(null);
  const [error, setError] = useState("");
  const [packageId, setPackageId] = useState(routePackage);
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
    const sync = () => setPackageId(routePackage());
    window.addEventListener("popstate", sync);
    return () => { listGeneration.current++; window.removeEventListener("popstate", sync); clearTimeout(toastTimer.current); };
  }, [refresh]);
  const toast = (message) => {
    setNotice(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setNotice(""), 4500);
  };
  const open = (id) => {
    setPackageId(id);
    changeRoute({ packageId: id });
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
  useEffect(() => {
    const sync = () => setRole(routeMode());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const client = useMemo(() => fixtures.createPreviewClient(role), [fixtures, role]);
  return <Workspace key={role} client={client} role={role} onSimulateRevision={fixtures.simulateRevision}
    setRole={next => { changeRoute({ role: next }); setRole(next); }}/>;
}

const root = createRoot(document.getElementById("approvals-root"));
if (preview) import("./preview.mjs").then(fixtures => root.render(<PreviewApp fixtures={fixtures}/>));
else root.render(<AuthenticatedApp/>);
