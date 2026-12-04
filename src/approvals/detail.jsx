import { useEffect, useRef, useState } from "react";
import { availableToSend, canReviewItem, emailKey, formatDueDate, formatTime, GENERAL_ANCHOR, isClosed, ITEM_TYPES, partitionReviewDrafts, reviewDecision, STATUS_LABELS, videoTime } from "./model.mjs";
import { Avatar, Badge, Button, Empty, ErrorLine, Field, Icon, Modal, TypeMark } from "./ui.jsx";
import { ConfirmForm, ItemForm, PackageForm, SendForm } from "./forms.jsx";
import { MediaPreview } from "./media.jsx";

function anchorLabel(anchor, number) {
  if (anchor?.kind === "time") return videoTime(anchor.seconds);
  if (anchor?.kind === "pin") return `${number ? `Pin ${number}` : "Pin"}${anchor.page > 1 ? ` · Page ${anchor.page}` : ""}`;
  if (anchor?.kind === "text") return `“${anchor.quote.length > 60 ? anchor.quote.slice(0, 57) + "…" : anchor.quote}”`;
  return "General comment";
}
const anchorIcon = { time: "clock", pin: "pin", text: "copy" };

function CommentCard({ comment, replies, selected, canManage, commentable, onReply, onResolve, onLocate }) {
  return <article id={`comment-${comment.id}`} tabIndex="-1" className={`comment-card ${selected ? "selected" : ""}`}>
    <div className="comment-person"><Avatar name={comment.authorName || comment.authorEmail} tone={comment.anchor?.kind === "pin" ? "rose" : "green"}/><div><strong>{comment.authorName || comment.authorEmail}</strong><small>{formatTime(comment.createdAtMs)}</small></div>{comment.resolved && <span className="resolved-label">Resolved</span>}</div>
    {anchorIcon[comment.anchor?.kind] && <button className="anchor-chip" type="button" onClick={() => onLocate(comment, false)}>
      <Icon name={anchorIcon[comment.anchor.kind]} size={13}/>{anchorLabel(comment.anchor, comment.pinNumber)}
    </button>}
    <p>{comment.text}</p>
    {(commentable || canManage) && <div className="comment-actions">
      {commentable && <button type="button" onClick={() => onReply(comment)}>Reply</button>}
      {canManage && <button type="button" onClick={() => onResolve(comment)}>{comment.resolved ? "Unresolve" : "Resolve"}</button>}
    </div>}
    {replies.length > 0 && <div className="replies">
      {replies.map(reply => <div key={reply.id} id={`comment-${reply.id}`} tabIndex="-1" className="reply">
        <Avatar name={reply.authorName || reply.authorEmail}/><div><strong>{reply.authorName || reply.authorEmail}</strong><small>{formatTime(reply.createdAtMs)}</small><p>{reply.text}</p></div>
      </div>)}
    </div>}
  </article>;
}

function ReviewHistory({ item, selectedVersion, onVersion }) {
  const versions = [...item.versions].reverse();
  return <div className="history-list">
    {versions.map(version => {
      const decisions = item.decisions.filter(entry => entry.version === version.version);
      return <section key={version.version}>
        <button type="button" className="history-version" onClick={() => onVersion(version.version)} aria-current={selectedVersion === version.version ? "true" : undefined}>
          <Icon name="clock" size={16}/><span><strong>Version {version.version}</strong><small>{formatTime(version.createdAtMs)}</small></span><Icon name="chevronRight" size={15}/>
        </button>
        {decisions.map((decision, index) => <div className="history-decision" key={`${decision.email}:${index}`}>
          <span>{item.reviewers.find(person => emailKey(person.email) === emailKey(decision.email))?.name || decision.email}</span>
          <Badge status={decision.decision}/>
          {decision.summary && <p>{decision.summary}</p>}
          <small>{formatTime(decision.createdAtMs)}</small>
        </div>)}
      </section>;
    })}
  </div>;
}

function Discussion({ comments, item, version, locate, onLocate, onVersion, anchor, setAnchor, canManage, commentable, submit, resolve, composer }) {
  const [tab, setTab] = useState("comments");
  const [reply, setReply] = useState(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const replies = new Map();
  const roots = [];
  for (const comment of comments) {
    if (comment.parentId) replies.set(comment.parentId, [...(replies.get(comment.parentId) || []), comment]);
    else roots.push(comment);
  }

  useEffect(() => {
    if (anchor.kind !== "general") {
      setTab("comments");
      setReply(null);
      requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }));
    }
  }, [anchor, composer]);

  useEffect(() => {
    if (!locate?.scroll) return;
    setTab("comments");
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(`comment-${locate.id}`);
      target?.scrollIntoView({ block: "nearest" });
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [locate]);

  function respond(comment) {
    setReply(comment);
    setAnchor(GENERAL_ANCHOR);
    composer.current?.focus();
  }

  return <aside className="discussion" aria-label="Item feedback">
    <div className="panel-tabs">
      <button type="button" aria-pressed={tab === "comments"} onClick={() => setTab("comments")}><Icon name="message" size={16}/> Comments <span>{comments.length}</span></button>
      <button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}><Icon name="clock" size={16}/> History</button>
    </div>
    {tab === "history" ? <ReviewHistory item={item} selectedVersion={version.version} onVersion={value => { onVersion(value); setTab("comments"); }}/> : <>
      <div className="comment-list">
        {roots.length ? roots.map(comment => <CommentCard key={comment.id} comment={comment} replies={replies.get(comment.id) || []}
          selected={locate?.id === comment.id} commentable={commentable} canManage={canManage} onReply={respond} onLocate={onLocate}
          onResolve={async entry => {
            setError("");
            try { await resolve(entry); } catch (err) { setError(err.message); }
          }}/>) : <Empty icon="message" title="No comments yet">{commentable && "Add a general comment or annotate the preview."}</Empty>}
      </div>
      {commentable && <form className="comment-form" onSubmit={async event => {
        event.preventDefault();
        if (!text.trim() || busy) return;
        setBusy(true);
        setError("");
        try {
          await submit({ text: text.trim(), anchor, parentId: reply?.id });
          setText("");
          setReply(null);
          setAnchor(GENERAL_ANCHOR);
        } catch (err) { setError(err.message); }
        finally { setBusy(false); }
      }}>
        {(reply || anchor.kind !== "general") && <div className="draft-anchor"><span>
          <Icon name={anchorIcon[anchor.kind] || "message"} size={14}/>{reply ? `Reply to ${reply.authorName || reply.authorEmail}` : anchorLabel(anchor)}
        </span><Button className="icon-button" icon="x" aria-label="Remove comment context" onClick={() => { setReply(null); setAnchor(GENERAL_ANCHOR); }}/></div>}
        <textarea ref={composer} rows={3} aria-label={reply ? "Reply" : "Comment"} placeholder={reply ? "Write a reply…" : "Leave a comment…"} value={text} maxLength={5000} onChange={event => setText(event.target.value)} disabled={busy}/>
        <div><Button type="submit" className="primary small" icon="send" disabled={!text.trim() || busy}>{busy ? "Posting…" : reply ? "Post reply" : "Post comment"}</Button></div>
      </form>}
      <ErrorLine>{error}</ErrorLine>
    </>}
  </aside>;
}

function ReviewControls({ item, actor, draft, onDraft }) {
  const stored = reviewDecision(item, actor);
  const decision = draft?.decision || stored?.decision;
  return <div className="review-controls">
    <div><h3>Your review</h3><small>{draft ? "Decision ready to submit" : stored ? "Decision submitted" : "Choose a decision for this version"}</small></div>
    <div className="choice-actions">
      <Button className={decision === "approved" ? "success active" : ""} icon="check" aria-pressed={decision === "approved"} onClick={() => onDraft("approved")}>Approve</Button>
      <Button className={decision === "changes_requested" ? "warning active" : ""} icon="edit" aria-pressed={decision === "changes_requested"} onClick={() => onDraft("changes_requested")}>Request changes</Button>
    </div>
  </div>;
}

function ReviewSubmit({ drafts, pkg, actor, onRemove, onSubmit, onClose, refresh }) {
  const { ready, stale } = partitionReviewDrafts(pkg, actor, drafts);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <Modal title="Submit your review" onClose={onClose} busy={busy}>
    <form className="modal-form" onSubmit={async event => {
      event.preventDefault();
      if (busy || stale.length || !ready.length) return;
      setBusy(true);
      setError("");
      try { await onSubmit(ready); }
      catch (err) { setError(err.message); refresh(); setBusy(false); }
    }}>
      <p className="muted">Central sends these decisions together to {pkg.ownerName || pkg.ownerEmail || "the package owner"}.</p>
      {Object.values(drafts).map(draft => <div className="check-row queued-review" key={draft.itemId}>
        <span><b>{pkg.items.find(item => item.id === draft.itemId)?.title || "Unavailable item"}</b><small>Version {draft.version}</small>
          {draft.summary && <small className="decision-summary">{draft.summary}</small>}
        </span>
        {stale.includes(draft) ? <span className="stale-label">Outdated</span> : <Badge status={draft.decision}/>}
        <Button className="icon-button" icon="x" aria-label={`Remove decision for ${pkg.items.find(item => item.id === draft.itemId)?.title || "unavailable item"}`} disabled={busy} onClick={() => onRemove(draft.itemId)}/>
      </div>)}
      {stale.length > 0 && <ErrorLine>Review the new version and replace or remove the outdated decision.</ErrorLine>}
      <ErrorLine>{error}</ErrorLine>
      <footer className="modal-actions"><Button onClick={onClose} disabled={busy}>Back</Button><Button type="submit" className="primary" icon="send" disabled={busy || stale.length > 0 || !ready.length}>{busy ? "Submitting…" : "Submit review"}</Button></footer>
    </form>
  </Modal>;
}

function DecisionForm({ item, version, decision, initial, onClose, onSave }) {
  const [summary, setSummary] = useState(initial || "");
  return <Modal title={decision === "approved" ? "Approve this version" : "Request changes"} onClose={onClose}>
    <form className="modal-form" onSubmit={event => { event.preventDefault(); onSave(summary.trim()); }}>
      <p className="muted">{item.title} · Version {version.version}</p>
      <Field label={decision === "approved" ? "Note (optional)" : "Summary of requested changes"}>
        <textarea autoFocus rows={4} maxLength={2500} value={summary} onChange={event => setSummary(event.target.value)} placeholder={decision === "approved" ? "Add a note for the package owner" : "What should the creator revise?"}/>
      </Field>
      <p className="muted">This decision is saved for your review. Submit when your decisions are ready.</p>
      <footer className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button className="primary" type="submit">Save decision</Button></footer>
    </form>
  </Modal>;
}

function ItemDetail({ pkg, item, version, canManage, actor, draft, run, refresh, onVersion, onEdit, onChoose }) {
  const [anchor, setAnchor] = useState(GENERAL_ANCHOR);
  const [locate, setLocate] = useState(null);
  const composer = useRef(null);
  const commentable = version.sentAtMs !== undefined ? version.sentAtMs !== null : version.version <= (item.sentVersion || 0);
  const comments = (item.comments || []).filter(comment => comment.version === version.version);
  let pinNumber = 0;
  const annotated = comments.map(comment => comment.anchor?.kind === "pin" && !comment.parentId ? { ...comment, pinNumber: ++pinNumber } : comment);
  const send = (action, fields) => run(action, { packageId: pkg.id, itemId: item.id, ...fields });
  const selectComment = (comment, scroll = true) => setLocate({ ...comment, scroll });
  const reviewerVersion = canReviewItem(pkg, item, actor) && item.sentVersion === version.version;
  return <>
    <section className="proof" aria-label={`${item.title} preview`}>
      <div className="proof-heading">
        <div><div className="proof-type"><Icon name={item.type} size={15}/>{ITEM_TYPES[item.type].label} {item.sendRequested && <span className="queue-indicator">· Queued to send</span>}</div><h2>{item.title}</h2></div>
        <div className="proof-actions">
          <label className="version-picker"><span className="sr-only">Item version</span><select value={version.version} onChange={event => onVersion(Number(event.target.value))}>
            {[...item.versions].reverse().map(entry => <option value={entry.version} key={entry.version}>V{entry.version}{entry.version === item.currentVersion && item.currentVersion > (item.sentVersion || 0) ? " · Draft" : ""}</option>)}
          </select></label>
          {canManage && !isClosed(pkg) && <Button icon="edit" onClick={onEdit}>Edit <span className="desktop-text">item</span></Button>}
        </div>
      </div>
      <MediaPreview item={item} version={version} comments={annotated} canManage={canManage} commentable={commentable}
        anchor={anchor} locate={locate} selected={locate?.id} onLocate={selectComment} onAnchor={setAnchor}
        pins={annotated.filter(comment => comment.pinNumber)} onRetry={async assetId => { await send("retryAsset", { assetId }); refresh(); }} refresh={refresh}/>
      {reviewerVersion && <ReviewControls item={item} actor={actor} draft={draft?.version === version.version ? draft : null} onDraft={onChoose}/>}
      {canManage && <div className="reviewer-status">
        <span><Icon name="users" size={16}/><strong>Reviewers</strong></span>
        {(item.reviewers || []).map(person => {
          const decision = [...item.decisions].reverse().find(entry => entry.version === version.version && emailKey(entry.email) === emailKey(person.email));
          return <span className="reviewer-chip" key={person.email} title={person.email}><Avatar name={person.name || person.email}/>{person.name || person.email}{decision && <span className={`decision-icon ${decision.decision}`} title={STATUS_LABELS[decision.decision]}><Icon name={decision.decision === "approved" ? "check" : "edit"} size={14}/><span className="sr-only">{STATUS_LABELS[decision.decision]}</span></span>}</span>;
        })}
      </div>}
      {!canManage && !reviewerVersion && <div className="reviewer-status"><small>{isClosed(pkg) ? "Review closed" : "Decisions are available on the current sent version."}</small>{reviewDecision(item, actor)?.version === version.version && <Badge status={reviewDecision(item, actor).decision}/>}</div>}
    </section>
    <Discussion comments={annotated} item={item} version={version} locate={locate} onLocate={selectComment} onVersion={onVersion}
      anchor={anchor} setAnchor={setAnchor} canManage={canManage} commentable={commentable} composer={composer}
      submit={fields => send("comment", { ...fields, version: version.version })}
      resolve={comment => send("resolveComment", { commentId: comment.id, resolved: !comment.resolved })}/>
  </>;
}

function DeliveryIssues({ issues, retry }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (!issues?.length) return null;
  return <details className="delivery-issues">
    <summary>{issues.length} delivery {issues.length === 1 ? "issue" : "issues"}</summary>
    <div>{issues.map(issue => <div className="delivery-row" key={issue.id}>
      <span><strong>{issue.recipientEmail}</strong><small>{issue.error || "Central could not deliver this update."}</small></span>
      <Button icon="refresh" disabled={Boolean(busy)} onClick={async () => {
        setBusy(issue.id); setError("");
        try { await retry(issue.id); } catch (err) { setError(err.message); }
        finally { setBusy(""); }
      }}>{busy === issue.id ? "Retrying…" : "Retry delivery"}</Button>
    </div>)}<ErrorLine>{error}</ErrorLine></div>
  </details>;
}

export function PackageDetail({ pkg, canManage, actor, client, run, refresh, toast }) {
  const [activeId, setActiveId] = useState("");
  const [viewVersion, setViewVersion] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [briefOpen, setBriefOpen] = useState(true);
  const item = pkg.items.find(entry => entry.id === activeId) || pkg.items[0];
  const version = item?.versions.find(entry => entry.version === (viewVersion || (canManage ? item.currentVersion : item.sentVersion))) || item?.versions.at(-1);
  const sendable = pkg.items.filter(availableToSend);
  const closed = isClosed(pkg);
  const draftCount = Object.keys(drafts).length;
  const { stale } = partitionReviewDrafts(pkg, actor, drafts);

  function removeDraft(itemId) {
    setDrafts(current => {
      const next = { ...current };
      delete next[itemId];
      return next;
    });
  }
  function selectItem(id) {
    setActiveId(id);
    setViewVersion(null);
  }
  const close = () => setDialog(null);
  function saved(message, selectNewItem = false) {
    return (result, submitted) => {
      if (selectNewItem) {
        const previous = new Set(pkg.items.map(entry => entry.id));
        const created = result.package.items.filter(entry => !previous.has(entry.id) &&
          entry.title === submitted.title && entry.type === submitted.type)
          .sort((a, b) => b.versions[0].createdAtMs - a.versions[0].createdAtMs)[0];
        if (created) selectItem(created.id);
      } else setViewVersion(null);
      close();
      toast(message);
    };
  }

  return <main className="detail-main">
    <header className="package-heading">
      <div>
        <div className="package-meta"><Badge status={pkg.status}/>{pkg.dueDate && <span><Icon name="calendar" size={15}/> Due {formatDueDate(pkg.dueDate)}</span>}{pkg.ownerName && <span><Icon name="users" size={15}/> {pkg.ownerName}</span>}</div>
        <h1>{pkg.title}</h1>
      </div>
      {canManage && <div className="package-actions">
        {!closed && <><Button icon="plus" onClick={() => setDialog("add")}>Add item</Button>
          <Button className="primary" icon="send" onClick={() => setDialog("send")} disabled={!sendable.length}>Send for review{sendable.length ? ` (${sendable.length})` : ""}</Button></>}
        <details className="overflow-menu"><summary className="button icon-button" aria-label="Package actions"><Icon name="more" size={18}/></summary>
          <div>{closed ? <Button icon="refresh" onClick={event => { event.currentTarget.closest("details").open = false; setDialog("reopen"); }}>Reopen package</Button> : <>
            <Button icon="edit" onClick={event => { event.currentTarget.closest("details").open = false; setDialog("package"); }}>Edit package</Button>
            <Button icon="x" className="danger" onClick={event => { event.currentTarget.closest("details").open = false; setDialog("cancel"); }}>Cancel package</Button>
          </>}</div>
        </details>
      </div>}
    </header>
    {pkg.brief && <section className="brief-panel">
      <button type="button" aria-expanded={briefOpen} onClick={() => setBriefOpen(!briefOpen)}><span className="brief-icon"><Icon name="source" size={20}/></span><span><b>Review brief</b>{pkg.source && <small>Planning Center Creative Request</small>}</span><Icon name={briefOpen ? "minus" : "plus"} size={17}/></button>
      {briefOpen && <div><p>{pkg.brief}</p>{canManage && pkg.source?.brief && pkg.source.brief !== pkg.brief && <details className="source-brief"><summary>Original request brief</summary><p>{pkg.source.brief}</p></details>}</div>}
    </section>}
    {canManage && <DeliveryIssues issues={pkg.deliveryIssues} retry={async eventId => { await run("retryNotification", { packageId: pkg.id, eventId }); refresh(); toast("Delivery retry queued"); }}/>}
    {item && version ? <div className="review-grid">
      <aside className="item-rail" aria-label="Review items">
        <div className="item-rail-heading"><h2>Review items</h2><span>{pkg.items.length}</span></div>
        <div className="item-list">
          {pkg.items.map(entry => <button key={entry.id} type="button" className="item-choice" aria-current={entry.id === item.id ? "true" : undefined} onClick={() => selectItem(entry.id)}>
            <TypeMark type={entry.type}/><span><strong>{entry.title}</strong><small>{ITEM_TYPES[entry.type].label} · V{canManage ? entry.currentVersion : entry.sentVersion}</small></span>
            {drafts[entry.id] ? <span className="item-dot review-draft" title="Decision ready to submit"/> : <span className={`item-dot ${entry.status}`} title={STATUS_LABELS[entry.status]}/>}
          </button>)}
        </div>
        {canManage && !closed && <Button icon="plus" className="text-button item-add" onClick={() => setDialog("add")}>Add review item</Button>}
      </aside>
      <ItemDetail key={`${item.id}:${version.version}`} pkg={pkg} item={item} version={version} canManage={canManage}
        actor={actor} draft={drafts[item.id]} run={run} refresh={refresh} onVersion={setViewVersion}
        onEdit={() => setDialog("edit")} onChoose={decision => setDialog({ decision, item, version })}/>
    </div> : <section className="empty-panel"><Empty title="No review items yet" action={canManage && !closed && <Button icon="plus" className="primary" onClick={() => setDialog("add")}>Add review item</Button>}>{canManage && "Add the assets or copy your reviewers will see."}</Empty></section>}
    {draftCount > 0 && <div className="review-tray" aria-live="polite">
      <div><b>{draftCount} {draftCount === 1 ? "decision" : "decisions"} ready to submit</b>{stale.length > 0 && <small>{stale.length} outdated {stale.length === 1 ? "decision" : "decisions"}</small>}</div>
      <Button icon="send" className="primary" onClick={() => setDialog("submit")}>Submit review</Button>
    </div>}
    {dialog === "package" && <PackageForm current={pkg} run={run} onClose={close} onSaved={saved("Package updated")}/>}
    {(dialog === "add" || dialog === "edit") && <ItemForm item={dialog === "edit" ? item : null} pkg={pkg} client={client} run={run} onClose={close} onSaved={saved("Item saved", dialog === "add")}/>}
    {dialog === "send" && <SendForm pkg={pkg} items={sendable} run={run} onClose={close} onSaved={saved("Items queued for review")}/>}
    {dialog === "cancel" && <ConfirmForm title="Cancel this package?" actionLabel="Cancel package" onClose={close}
      onConfirm={async () => saved("Package canceled")(await run("cancelPackage", { packageId: pkg.id }))}>Canceling ends the active review. Earlier comments and decisions remain available in the package history.</ConfirmForm>}
    {dialog === "reopen" && <ConfirmForm title="Reopen this package?" actionLabel="Reopen package" onClose={close}
      onConfirm={async () => saved("Package reopened")(await run("reopenPackage", { packageId: pkg.id }))}>Reopen the package to send another version for review.</ConfirmForm>}
    {dialog?.decision && <DecisionForm item={dialog.item} version={dialog.version} decision={dialog.decision} initial={drafts[dialog.item.id]?.version === dialog.version.version ? drafts[dialog.item.id].summary : ""}
      onClose={close} onSave={summary => {
        const choice = { itemId: dialog.item.id, version: dialog.version.version, decision: dialog.decision, summary };
        setDrafts(current => ({ ...current, [choice.itemId]: choice }));
        close();
      }}/>}
    {dialog === "submit" && <ReviewSubmit drafts={drafts} pkg={pkg} actor={actor} onRemove={removeDraft} onClose={close} refresh={refresh} onSubmit={async reviews => {
      try {
        await run("submitReview", { packageId: pkg.id, reviews });
      } catch (error) {
        if (error.code === "stale_version") {
          // A private revision may invalidate a vote before the next version is sent.
          setDrafts(current => Object.fromEntries(Object.entries(current).map(([id, draft]) =>
            [id, { ...draft, outdated: true }],
          )));
        }
        throw error;
      }
      setDrafts({});
      saved("Review submitted")();
    }}/>}
  </main>;
}
