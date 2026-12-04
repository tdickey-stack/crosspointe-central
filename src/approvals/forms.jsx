import { useRef, useState } from "react";
import { Button, ErrorLine, Field, Icon, Modal, TypeMark } from "./ui.jsx";
import { emailKey, fileRules, formatDueDate, ITEM_TYPES, safePreviewUrl, uploadDescriptor } from "./model.mjs";

export function PackageForm({ current, sources, initialSource, run, onClose, onSaved }) {
  const [sourceId, setSourceId] = useState(initialSource?.id || "");
  const [title, setTitle] = useState(current?.title || initialSource?.title || "");
  const [brief, setBrief] = useState(current?.brief || initialSource?.brief || "");
  const [dueDate, setDueDate] = useState(current?.dueDate || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changeSource = (id) => {
    const previous = sources.find(source => source.id === sourceId);
    const next = sources.find(source => source.id === id);
    setSourceId(id);
    if (!title || title === previous?.title) setTitle(next?.title || "");
    if (!brief || brief === previous?.brief) setBrief(next?.brief || "");
  };
  async function submit(event) {
    event.preventDefault();
    if (!title.trim()) return setError("Enter a package title.");
    setBusy(true);
    setError("");
    try {
      const fields = { title: title.trim(), brief: brief.trim(), dueDate };
      if (current) fields.packageId = current.id;
      else if (sourceId) fields.sourceId = sourceId;
      onSaved(await run(current ? "updatePackage" : "createPackage", fields));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return <Modal title={current ? "Edit package" : "New approval package"} onClose={onClose} busy={busy}>
    <form className="modal-form" onSubmit={submit}>
      {!current && <Field label="Source"><select value={sourceId} onChange={event => changeSource(event.target.value)}>
        <option value="">Manual package</option>
        {sources.map(source => <option key={source.id} value={source.id}>{source.title}</option>)}
      </select></Field>}
      <Field label="Package title"><input autoFocus required maxLength={240} value={title} onChange={event => setTitle(event.target.value)} placeholder="e.g. Christmas Eve campaign"/></Field>
      <Field label="Review brief"><textarea rows={5} maxLength={50000} value={brief} onChange={event => setBrief(event.target.value)} placeholder="What should reviewers check?"/></Field>
      <Field label="Due date (optional)"><input type="date" value={dueDate} onChange={event => setDueDate(event.target.value)}/></Field>
      <ErrorLine>{error}</ErrorLine>
      <footer className="modal-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button className="primary" type="submit" disabled={busy}>{busy ? "Saving…" : current ? "Save package" : "Create package"}</Button></footer>
    </form>
  </Modal>;
}

function fileHint(type) {
  if (type === "pdf") return "PDF up to 25 MiB";
  if (type === "video") return "MP4 or MOV up to 1 GiB and 20 minutes";
  return "JPG, PNG, or WebP up to 25 MiB each";
}

export function ItemForm({ item, pkg, client, run, onClose, onSaved }) {
  const current = item?.versions.find(version => version.version === item.currentVersion);
  const [title, setTitle] = useState(item?.title || "");
  const [type, setType] = useState(item?.type || "image");
  const [text, setText] = useState(current?.text || "");
  const [url, setUrl] = useState(current?.url || "");
  const [retained, setRetained] = useState(() => (current?.assetIds || []).map(id => ({
    id, fileName: current.assets?.find(asset => asset.id === id)?.fileName || "Current attachment",
  })));
  const [uploads, setUploads] = useState([]);
  const [reviewers, setReviewers] = useState(() => item?.reviewers?.length ?
    item.reviewers.map(person => ({ ...person, key: crypto.randomUUID() })) :
    [{ email: "", name: "", key: crypto.randomUUID() }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState({});
  const fileInput = useRef(null);

  function addFiles(fileList) {
    setError("");
    const files = [...fileList];
    if (!files.length) return;
    if (type === "webpage" && retained.length + uploads.length + files.length > 20) {
      setError("Add up to 20 screenshots.");
      return;
    }
    try {
      for (const file of files) uploadDescriptor(file, type);
    } catch (err) {
      setError(err.message);
      return;
    }
    const next = files.map(file => ({
      file, key: crypto.randomUUID(), createId: crypto.randomUUID(), completeId: crypto.randomUUID(),
    }));
    if (type !== "webpage") {
      setRetained([]);
      setUploads(next.slice(0, 1));
    } else {
      setUploads(existing => [...existing, ...next]);
    }
  }

  function updatePerson(key, field, value) {
    setReviewers(existing => existing.map(person => person.key === key ? { ...person, [field]: value } : person));
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    const people = reviewers.filter(person => person.email.trim() || person.name.trim()).map(person => ({
      email: emailKey(person.email), name: person.name.trim(),
    }));
    if (!title.trim() || !people.length || people.some(person => !person.email)) return setError("Add a title and at least one reviewer email.");
    if (new Set(people.map(person => person.email)).size !== people.length) return setError("Each reviewer email can be added once.");
    if (type === "copy" && !text.trim()) return setError("Enter copy for reviewers to read.");
    if (type !== "copy" && !retained.length && !uploads.length) return setError("Add a file before saving.");
    const previewUrl = type === "webpage" ? safePreviewUrl(url) : "";
    if (type === "webpage" && !previewUrl) return setError("Enter a valid HTTPS preview URL.");
    setBusy(true);
    try {
      const assetIds = retained.map(asset => asset.id);
      for (const entry of uploads) {
        entry.assetId ??= await client.upload(pkg.id, entry, type, fraction => {
          setProgress(existing => ({ ...existing, [entry.key]: fraction }));
        });
        assetIds.push(entry.assetId);
      }
      const fields = { packageId: pkg.id, title: title.trim(), type, reviewers: people, content: { text: type === "copy" ? text : "", url: previewUrl, assetIds } };
      if (item) fields.itemId = item.id;
      onSaved(await run("saveItem", fields), fields);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return <Modal title={item ? "Edit item or add a revision" : "Add a review item"} onClose={onClose} busy={busy} wide>
    <form className="modal-form" onSubmit={submit}>
      <Field label="Item title"><input autoFocus value={title} required maxLength={240} onChange={event => setTitle(event.target.value)} placeholder="e.g. Invitation copy"/></Field>
      {item ? <div className="edit-type"><TypeMark type={type}/><span>{ITEM_TYPES[type].label} · Current version {item.currentVersion}<br/>Saving creates a new draft version.</span></div> :
        <fieldset><legend>Content type</legend><div className="type-options">
          {Object.entries(ITEM_TYPES).map(([key, info]) => <label key={key} className={type === key ? "chosen" : ""}>
            <input type="radio" name="item-type" checked={type === key} onChange={() => { setType(key); setUploads([]); setError(""); }} />
            <TypeMark type={key}/><span>{info.label}</span>
          </label>)}
        </div></fieldset>}
      {type === "copy" ? <Field label="Copy"><textarea value={text} onChange={event => setText(event.target.value)} required rows={8} maxLength={100000} placeholder="Paste review copy here"/></Field> : <>
        {type === "webpage" && <Field label="HTTPS preview link"><input required type="url" maxLength={3000} value={url} onChange={event => setUrl(event.target.value)} placeholder="https://…"/></Field>}
        <fieldset><legend>{type === "webpage" ? "Screenshots" : "File"}</legend>
          <input ref={fileInput} type="file" hidden accept={fileRules(type).accept} multiple={type === "webpage"} onChange={event => {
            addFiles(event.target.files);
            event.target.value = "";
          }}/>
          <button className="dropzone" type="button" disabled={busy} onClick={() => fileInput.current.click()} onDragOver={event => event.preventDefault()} onDrop={event => {
            event.preventDefault();
            if (!busy) addFiles(event.dataTransfer.files);
          }}><Icon name="upload" size={22}/><strong>{retained.length && type !== "webpage" ? "Replace file" : "Choose or drop files"}</strong><small>{fileHint(type)}</small></button>
          {[...retained, ...uploads].map(entry => <div className="file-row" key={entry.id || entry.key}>
            <span>{entry.fileName || entry.file.name}</span>
            {progress[entry.key] != null && <progress max="1" value={progress[entry.key]} aria-label={`Upload ${entry.file.name}`}/>}
            <Button icon="x" className="icon-button" aria-label={`Remove ${entry.fileName || entry.file.name}`} disabled={busy} onClick={() => {
              if (entry.id) setRetained(existing => existing.filter(asset => asset.id !== entry.id));
              else setUploads(existing => existing.filter(asset => asset.key !== entry.key));
            }}/>
          </div>)}
        </fieldset>
      </>}
      <fieldset><legend>Reviewers</legend>
        <span className="field-hint">Each assigned reviewer must approve the current sent version.</span>
        {reviewers.map((person, index) => <div className="reviewer-fields" key={person.key}>
          <Field label={`Reviewer ${index + 1} email`}><input type="email" maxLength={254} placeholder="name@example.com" value={person.email} onChange={event => updatePerson(person.key, "email", event.target.value)}/></Field>
          <Field label="Name (optional)"><input maxLength={160} placeholder="Full name" value={person.name} onChange={event => updatePerson(person.key, "name", event.target.value)}/></Field>
          <Button icon="x" className="icon-button" aria-label={`Remove reviewer ${index + 1}`} disabled={reviewers.length === 1 || busy} onClick={() => setReviewers(existing => existing.filter(candidate => candidate.key !== person.key))}/>
        </div>)}
        <Button icon="plus" className="text-button" disabled={busy || reviewers.length >= 40} onClick={() => setReviewers(existing => [...existing, { email: "", name: "", key: crypto.randomUUID() }])}>Add reviewer</Button>
      </fieldset>
      <ErrorLine>{error}</ErrorLine>
      <footer className="modal-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" className="primary" disabled={busy}>{busy ? (uploads.length ? "Uploading and saving…" : "Saving…") : item ? "Save new version" : "Save item"}</Button></footer>
    </form>
  </Modal>;
}

export function SendForm({ pkg, items, run, onClose, onSaved }) {
  const [selected, setSelected] = useState(items.map(item => item.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await run("sendItems", { packageId: pkg.id, itemIds: selected });
      onSaved(result);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return <Modal title="Send items for review" onClose={onClose} busy={busy}>
    <form className="modal-form" onSubmit={submit}>
      <p className="muted">Central will notify the assigned reviewers. Processing videos are sent when their review copies are ready.</p>
      {items.map(item => <label key={item.id} className="check-row"><input type="checkbox" checked={selected.includes(item.id)}
        onChange={event => setSelected(values => event.target.checked ? [...values, item.id] : values.filter(id => id !== item.id))}/>
        <TypeMark type={item.type}/><span><b>{item.title}</b><small>Version {item.currentVersion} · {item.reviewers.length} reviewer{item.reviewers.length === 1 ? "" : "s"}</small></span>
      </label>)}
      {!items.length && <p className="muted">There are no unsent versions with assigned reviewers.</p>}
      <ErrorLine>{error}</ErrorLine>
      <footer className="modal-actions"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button icon="send" className="primary" type="submit" disabled={!selected.length || busy}>{busy ? "Sending…" : `Send ${selected.length} ${selected.length === 1 ? "item" : "items"}`}</Button></footer>
    </form>
  </Modal>;
}

export function ConfirmForm({ title, actionLabel, onClose, onConfirm, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <Modal title={title} onClose={onClose} busy={busy}>
    <form className="modal-form" onSubmit={async event => {
      event.preventDefault();
      setBusy(true);
      setError("");
      try { await onConfirm(); }
      catch (err) { setError(err.message); setBusy(false); }
    }}>
      <p className="muted">{children}</p>
      <ErrorLine>{error}</ErrorLine>
      <footer className="modal-actions"><Button onClick={onClose} disabled={busy}>Back</Button><Button className="primary" type="submit" disabled={busy}>{busy ? "Working…" : actionLabel}</Button></footer>
    </form>
  </Modal>;
}

export function PreferencesForm({ preferences, actor, run, refresh, onClose }) {
  const [email, setEmail] = useState(actor.guest || preferences?.email !== false);
  const [pumble, setPumble] = useState(Boolean(!actor.guest && preferences?.pumbleLinked && preferences.pumble));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <Modal title="Approval notifications" onClose={onClose} busy={busy}>
    <form className="modal-form" onSubmit={async event => {
      event.preventDefault();
      setBusy(true);
      setError("");
      try { await run("setPreferences", { email, pumble }); refresh(); onClose(); }
      catch (err) { setError(err.message); setBusy(false); }
    }}>
      <p className="muted">Choose where Central sends approval invitations and review updates.</p>
      <label className="check-row"><input type="checkbox" checked={email} disabled={actor.guest} onChange={event => setEmail(event.target.checked)}/><span><b>Email</b><small>{actor.email}</small></span></label>
      {!actor.guest && <label className="check-row"><input type="checkbox" checked={pumble} disabled={!preferences?.pumbleLinked} onChange={event => setPumble(event.target.checked)}/><span><b>Pumble</b><small>{preferences?.pumbleLinked ? "Direct message from Central" : "Link a Pumble account in Central settings."}</small></span></label>}
      {!actor.guest && !preferences?.pumbleLinked && <a className="inline-link" href={preferences?.pumbleLinkUrl || "/admin/settings"} target="_blank" rel="noreferrer">Open Central settings <Icon name="arrowOut" size={14}/></a>}
      {!email && !pumble && <p className="muted">Choose at least one notification channel.</p>}
      <ErrorLine>{error}</ErrorLine>
      <footer className="modal-actions"><Button onClick={onClose} disabled={busy}>{actor.guest ? "Done" : "Cancel"}</Button>{!actor.guest && <Button className="primary" type="submit" disabled={busy || (!email && !pumble)}>{busy ? "Saving…" : "Save preferences"}</Button>}</footer>
    </form>
  </Modal>;
}

export function SourceDate({ source }) {
  const date = source.submittedAtMs ? new Date(source.submittedAtMs).toISOString().slice(0, 10) : "";
  return date ? <span>Submitted {formatDueDate(date)}</span> : null;
}
