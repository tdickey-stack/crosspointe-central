import {packagesForArtwork} from "./approval-status-model.js";
import React, {useEffect, useRef, useState} from "react";
import {createStudioApprovalHandoff, parseApprovalReviewers, studioApprovalSources, studioApprovalMappings} from "./approvals.js";
import {getSocialProjectSlides, isSocialTemplateId} from "./templates.js";

const CHOOSE = "__choose";
export function StudioApprovalDialog({project, client, renderPngs, onClose}) {
  const dialog = useRef(null);
  const handoff = useRef(null);
  const intent = useRef("send");
  const [snapshot] = useState(() => structuredClone(project));
  const [title, setTitle] = useState(snapshot.name || "");
  const [brief, setBrief] = useState("");
  const [emails, setEmails] = useState("");
  const [caption, setCaption] = useState("");
  const [packages, setPackages] = useState([]);
  const [selection, setSelection] = useState("new");
  const [target, setTarget] = useState(null);
  const [mappings, setMappings] = useState({});
  const [loading, setLoading] = useState(Boolean(client));
  const [packageBusy, setPackageBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const isSocial = isSocialTemplateId(snapshot.templateId);
  const slideCount = isSocial && snapshot.postMode === "carousel" ? getSocialProjectSlides(snapshot).length : 1;
  const sources = studioApprovalSources(snapshot, isSocial ? caption : "");
  const existing = selection !== "new";
  const closed = target && ["approved", "canceled"].includes(target.status);
  const mappingValue = source => mappings[source.key] ?? CHOOSE;
  const needsReviewers = !existing || sources.some(source => mappingValue(source) === "");
  const locked = busy || Boolean(handoff.current);
  const unavailable = loading || packageBusy || Boolean(loadError) || (existing && !target) || closed;

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    if (!client) return;
    let canceled = false;
    setLoading(true);
    setLoadError("");
    Promise.all([client.list(), client.listStudio(snapshot.id)]).then(([recent, linked]) => {
      if (canceled) return;
      const manageable = [...new Map([...linked.packages, ...recent.packages].filter(pkg => pkg.canManage).map(pkg => [pkg.id, pkg])).values()];
      setPackages(manageable);
      const latest = packagesForArtwork(snapshot, linked.packages).filter(pkg => pkg.canManage).sort((a, b) => b.updatedAtMs - a.updatedAtMs)[0];
      if (latest) { setSelection(latest.id); setPackageBusy(true); }
    }).catch(failure => { if (!canceled) setLoadError(failure.message || "Could not load approval requests."); })
      .finally(() => { if (!canceled) setLoading(false); });
    return () => { canceled = true; };
  }, [client, snapshot.id, reload]);

  useEffect(() => {
    if (selection === "new" || !client) { setTarget(null); setPackageBusy(false); return; }
    let canceled = false;
    setPackageBusy(true);
    setLoadError("");
    client.get(selection).then(response => {
      if (canceled) return;
      if (!response.canManage) throw Error("You do not have permission to revise this package.");
      const pkg = response.package;
      const linked = pkg.items.some(item => item.studioSource?.projectId === snapshot.id);
      const matches = studioApprovalMappings(snapshot, pkg, "caption");
      setMappings(Object.fromEntries(Object.entries(matches).map(([key, id]) => [key, id || (linked ? "" : CHOOSE)])));
      setTarget(pkg);
      const copy = pkg.items.find(item => item.studioSource?.projectId === snapshot.id && item.studioSource.key === "caption");
      setCaption(copy?.versions.find(version => version.version === copy.currentVersion)?.text || "");
      setEmails((pkg.items[0]?.reviewers || []).map(reviewer => reviewer.email).join("\n"));
    }).catch(failure => { if (!canceled) setLoadError(failure.message || "Could not load the approval package."); })
      .finally(() => { if (!canceled) setPackageBusy(false); });
    return () => { canceled = true; };
  }, [client, selection, snapshot.id, reload]);

  function selectPackage(value) {
    setSelection(value);
    setTarget(null);
    setMappings({});
    setCaption("");
    setError("");
    setPackageBusy(value !== "new");
  }
  function mapSource(source, value) {
    setMappings(current => ({...current, [source.key]: value}));
    if (source.type === "copy" && value && !caption.trim()) {
      const item = target.items.find(item => item.id === value);
      if (item) setCaption(item.versions.find(version => version.version === item.currentVersion)?.text || "");
    }
  }
  async function submit(event) {
    event.preventDefault();
    if (busy || result || unavailable) return;
    setError("");
    try {
      if (!client) throw Error("Sign in to Central to prepare an approval. This local preview only shows the form.");
      if (existing && sources.some(source => mappingValue(source) === CHOOSE)) throw Error("Choose the existing approval item for each graphic or add it as a new item.");
      if (!handoff.current) intent.current = event.nativeEvent.submitter?.value === "draft" ? "draft" : "send";
      handoff.current ||= createStudioApprovalHandoff({
        client, project: snapshot, title: target?.title || title, brief,
        reviewers: needsReviewers ? parseApprovalReviewers(emails) : [], caption: isSocial ? caption : "",
        renderPngs, targetPackage: target, mappings: existing ? mappings : {},
      });
      setBusy(true);
      setResult(await handoff.current[intent.current === "send" ? "send" : "run"](setProgress));
    } catch (failure) {
      setError(failure.code === "stale_version" ? "This approval changed. Close and reopen this dialog before sending the latest artwork." : failure.message || "The approval could not be prepared. Try again.");
    } finally { setBusy(false); }
  }

  async function sendPrepared() {
    if (busy) return;
    intent.current = "send";
    setError("");
    setBusy(true);
    try { setResult(await handoff.current.send(setProgress)); }
    catch (failure) { setError(failure.code === "stale_version" ? "This approval changed. Close and reopen this dialog before sending the latest artwork." : failure.message || "Could not send the approval. Your draft is saved; retry sending."); }
    finally { setBusy(false); }
  }

  const heading = !result ? "Submit for Approval" : result.sent ? result.queuedCount ? "Review is queued" : result.sentCount ? "Sent for review" : "Nothing new to send"
    : result.sendableCount ? "Your draft is ready" : "Artwork is up to date";
  return <dialog ref={dialog} className="studio-approval-dialog" aria-labelledby="studio-approval-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="studio-page-dialog-heading">
      <div><span className="studio-kicker">CENTRAL APPROVALS</span><h2 id="studio-approval-title">{heading}</h2>
        <p>{result ? result.sent ? "You can keep working in Studio and follow the review in Approvals." : "Your items are saved. Send them here whenever you’re ready."
          : "Send this artwork to your reviewers or save it as a draft. Earlier versions and feedback stay in Approvals."}</p></div>
      <button type="button" disabled={busy} onClick={onClose} aria-label="Close approval draft">×</button>
    </div>
    {result ? <div className="studio-approval-success">
      <strong>{target?.title || title}</strong>
      <p>{result.changedCount ? `${result.changedCount} ${result.changedCount === 1 ? "item" : "items"} prepared${result.revisedCount ? `, including ${result.revisedCount} ${result.revisedCount === 1 ? "revision" : "revisions"}` : ""}.` : "The artwork and post copy match the linked approval. No new version was created."}
        {result.unchangedCount > 0 && result.changedCount > 0 ? ` ${result.unchangedCount} unchanged ${result.unchangedCount === 1 ? "item kept its" : "items kept their"} current version.` : ""}</p>
      <p>{result.sent ? result.queuedCount ? "Central will notify the assigned reviewers when the artwork finishes processing."
        : result.sentCount ? "Central is notifying the assigned reviewers. No further sending step is needed."
          : "These versions have already been sent or queued for review. No duplicate invitations were created."
        : "No new invitations were sent."}</p>
      <div className="studio-approval-actions"><button className="studio-button is-secondary" type="button" disabled={busy} onClick={onClose}>Back to Studio</button>
        <a className="studio-button is-secondary" href={result.url} target="_blank" rel="noopener noreferrer">Open in Approvals ↗</a>
        {!result.sent && result.sendableCount > 0 && <button className="studio-button is-primary" type="button" disabled={busy} onClick={sendPrepared}>{busy ? "Sending…" : error ? "Retry sending" : "Send for review"}</button>}</div>
    </div> : <form onSubmit={submit}>
      <fieldset className="studio-approval-fields" disabled={locked || loading || packageBusy}>
        <label className="studio-field"><span>Approval request</span><select value={selection} onChange={event => selectPackage(event.target.value)}>
          <option value="new">Create a new request</option>
          {packages.map(pkg => <option key={pkg.id} value={pkg.id}>{pkg.title} · {pkg.status.replaceAll("_", " ")}</option>)}
        </select><small>{existing ? "Update items in this package. Existing reviewers and feedback are preserved." : `Prepare ${slideCount > 1 ? `all ${slideCount} carousel slides` : "this graphic"} for review.`}</small></label>
        {!existing && <><label className="studio-field"><span>Package title</span><input autoFocus required maxLength={240} value={title} onChange={event => setTitle(event.target.value)}/></label>
          <label className="studio-field"><span>Review brief <i>OPTIONAL</i></span><textarea rows={3} maxLength={50000} value={brief} onChange={event => setBrief(event.target.value)} placeholder="What should reviewers check?"/></label></>}
        {existing && target && !closed && <div className="studio-approval-mappings">
          <strong>Match artwork to review items</strong>
          {sources.filter(source => source.type === "image").map(source => <Mapping key={source.key} source={source} value={mappingValue(source)} target={target} projectId={snapshot.id} mappings={mappings} onChange={value => mapSource(source, value)}/>)}
          <small>Only changed artwork creates a new version. Other package items remain as they are.</small>
        </div>}
        {isSocial && <label className="studio-field"><span>Post copy <i>OPTIONAL</i></span>
          <textarea rows={3} maxLength={100000} value={caption} onChange={event => setCaption(event.target.value)} placeholder="Add the caption or text that will accompany this post."/>
          <small>{existing ? "Leave blank to keep any existing copy item as it is." : "Included as a separate item so reviewers can comment on specific wording."}</small></label>}
        {isSocial && existing && target && !closed && <Mapping source={{key:"caption",type:"copy",label:"Post copy review item (optional)"}} value={mappings.caption ?? CHOOSE} target={target} projectId={snapshot.id} mappings={mappings} onChange={value => mapSource({key:"caption",type:"copy"}, value)}/>}
        {needsReviewers && !closed && <label className="studio-field"><span>{existing ? "Reviewer emails for new items" : "Reviewer emails"}</span>
          <textarea required rows={2} maxLength={10200} value={emails} onChange={event => setEmails(event.target.value)} placeholder="name@crosspointe.tv"/>
          <small>Separate addresses with commas or new lines. You can adjust reviewers for individual items in Approvals.</small></label>}
      </fieldset>
      {closed && <p className="studio-approval-progress">This package is {target.status}. <a href={`/approvals?packageId=${encodeURIComponent(target.id)}`} target="_blank" rel="noopener noreferrer">Reopen it in Approvals ↗</a>, then reload it here. <button className="studio-button is-secondary" type="button" onClick={() => setReload(value => value + 1)}>Reload approval</button></p>}
      {(loading || packageBusy) && <p role="status">Loading your approval requests…</p>}
      {loadError && <div className="studio-approval-error" role="alert"><p>{loadError}</p><button className="studio-button is-secondary" type="button" onClick={() => setReload(value => value + 1)}>Reload approvals</button></div>}
      {!closed && <p className="studio-approval-progress">Send for review notifies the assigned reviewers for this artwork and any included post copy. Other drafts in the package are not sent.</p>}
      <div className="studio-approval-actions"><button className="studio-button is-secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        {!handoff.current && <button className="studio-button is-secondary" type="submit" value="draft" disabled={busy || unavailable}>Save draft</button>}
        <button className="studio-button is-primary" type="submit" value="send" disabled={busy || unavailable}>{busy ? intent.current === "send" ? "Sending…" : "Saving…" : handoff.current ? intent.current === "send" ? "Retry sending" : "Retry saving" : existing ? "Send revisions for review" : "Send for review"}</button></div>
    </form>}
    {busy && <p className="studio-approval-progress" role="status">{progress || "Preparing your approval…"}</p>}
    {error && <div className="studio-approval-error" role="alert"><p>{error}</p>{handoff.current?.packageId && <p>{handoff.current.prepared ? "Your artwork is saved. Retry sending, or " : "You can retry or "}<a href={`/approvals?packageId=${encodeURIComponent(handoff.current.packageId)}`} target="_blank" rel="noopener noreferrer">open the saved package ↗</a>.</p>}</div>}
  </dialog>;
}

function Mapping({source, value, target, projectId, mappings, onChange}) {
  const bound = target.items.find(item => item.studioSource?.projectId === projectId && item.studioSource.key === source.key);
  const eligible = target.items.filter(item => item.type === source.type && (!item.studioSource || (item.studioSource.projectId === projectId && item.studioSource.key === source.key)));
  return <label className="studio-field"><span>{source.label}</span><select value={value} disabled={Boolean(bound)} onChange={event => onChange(event.target.value)}>
    {!bound && <><option value={CHOOSE} disabled>Choose an existing item or add a new one</option><option value="">Add as a new review item</option></>}
    {(bound ? [bound] : eligible).map(item => <option key={item.id} value={item.id} disabled={Object.entries(mappings).some(([key, id]) => key !== source.key && id === item.id)}>{item.title} · V{item.currentVersion} · {item.status.replaceAll("_", " ")}</option>)}
  </select>{target.items.find(item => item.id === value)?.reviewers?.length > 0 && <small>Reviewers: {target.items.find(item => item.id === value).reviewers.map(reviewer => reviewer.email).join(", ")}</small>}</label>;
}
