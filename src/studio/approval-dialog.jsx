import React, {useEffect, useRef, useState} from "react";
import {createStudioApprovalHandoff, parseApprovalReviewers} from "./approvals.js";
import {getSocialProjectSlides, isSocialTemplateId} from "./templates.js";

export function StudioApprovalDialog({project, client, renderPngs, onClose}) {
  const dialog = useRef(null);
  const handoff = useRef(null);
  const [snapshot] = useState(() => structuredClone(project));
  const [title, setTitle] = useState(snapshot.name || "");
  const [brief, setBrief] = useState("");
  const [emails, setEmails] = useState("");
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const isSocial = isSocialTemplateId(snapshot.templateId);
  const slideCount = isSocial && snapshot.postMode === "carousel"
    ? getSocialProjectSlides(snapshot).length : 1;
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (busy || result) return;
    setError("");
    try {
      if (!client) throw Error("Sign in to Central to create an approval draft. This local preview only shows the form.");
      handoff.current ||= createStudioApprovalHandoff({
        client, project: snapshot, title, brief,
        reviewers: parseApprovalReviewers(emails), caption: isSocial ? caption : "",
        renderPngs,
      });
      setBusy(true);
      setResult(await handoff.current.run(setProgress));
    } catch (failure) {
      setError(failure.message || "The approval draft could not be prepared. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="studio-approval-dialog"
    aria-labelledby="studio-approval-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="studio-page-dialog-heading">
      <div>
        <span className="studio-kicker">CENTRAL APPROVALS</span>
        <h2 id="studio-approval-title">{result ? "Your approval draft is ready" : "Submit for Approval"}</h2>
        <p>{result ? "Open the package to check the items, adjust assignments, and send the review invitation."
          : `Prepare ${slideCount > 1 ? `all ${slideCount} carousel slides` : "this graphic"} for review. Finish and send the package in Central Approvals.`}</p>
      </div>
      <button type="button" disabled={busy} onClick={onClose} aria-label="Close approval draft">×</button>
    </div>
    {result ? <div className="studio-approval-success">
      <strong>{title}</strong>
      <p>{slideCount} {slideCount === 1 ? "image" : "images"}{caption.trim() ? " and post copy" : ""} attached to your draft.</p>
      <div className="studio-approval-actions">
        <button className="studio-button is-secondary" type="button" onClick={onClose}>Back to Studio</button>
        <a className="studio-button is-primary" href={result.url} target="_blank" rel="noopener noreferrer">Open in Approvals ↗</a>
      </div>
    </div> : <form onSubmit={submit}>
      <fieldset className="studio-approval-fields" disabled={busy || Boolean(handoff.current)}>
        <label className="studio-field"><span>Package title</span>
          <input autoFocus required maxLength={240} value={title} onChange={event => setTitle(event.target.value)}/>
        </label>
        <label className="studio-field"><span>Reviewer emails</span>
          <textarea required rows={3} maxLength={10200} value={emails} onChange={event => setEmails(event.target.value)} placeholder="name@crosspointe.tv"/>
          <small>Separate addresses with commas or new lines. You can adjust reviewers for individual items in Approvals.</small>
        </label>
        <label className="studio-field"><span>Review brief <i>OPTIONAL</i></span>
          <textarea rows={3} maxLength={50000} value={brief} onChange={event => setBrief(event.target.value)} placeholder="What should reviewers check?"/>
        </label>
        {isSocial && <label className="studio-field"><span>Post copy <i>OPTIONAL</i></span>
          <textarea rows={4} maxLength={100000} value={caption} onChange={event => setCaption(event.target.value)} placeholder="Add the caption or text that will accompany this post."/>
          <small>Included as a separate item so reviewers can comment on specific wording.</small>
        </label>}
      </fieldset>
      {busy && <p className="studio-approval-progress" role="status">{progress || "Preparing your approval draft…"}</p>}
      {error && <div className="studio-approval-error" role="alert"><p>{error}</p>
        {handoff.current?.packageId && <p>Your draft has been started. Retry to finish attaching the items, or <a href={`/approvals?packageId=${encodeURIComponent(handoff.current.packageId)}`} target="_blank" rel="noopener noreferrer">open the saved draft ↗</a>.</p>}
      </div>}
      <div className="studio-approval-actions">
        <button className="studio-button is-secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="studio-button is-primary" type="submit" disabled={busy}>{busy ? "Preparing…" : handoff.current ? "Retry" : "Create approval draft"}</button>
      </div>
    </form>}
  </dialog>;
}
