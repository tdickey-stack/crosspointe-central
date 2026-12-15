import React, {useEffect, useMemo, useRef, useState} from "react";
import {createStudioFolderStore, folderAudience, saveStudioFolder} from "./project-folders.js";
import {normalizeCreativeFilenameToken} from "./creative-filename.js";

const emptyLibrary = {folders: [], assignments: {}, selectedId: null};

function applyLibraryData(previous, store, data) {
  if (previous.store !== store) return previous;
  const id = data.createdFolderId ?? previous.selectedId;
  return {
    store, ready: true, folders: data.folders, assignments: data.assignments,
    selectedId: id && !id.startsWith("team:") && !data.folders.some((item) => item.id === id) ? null : id,
  };
}

export function useStudioFolders({firestore, user}, cloud) {
  const store = useMemo(() => createStudioFolderStore({
    firestore, user, storage: firestore ? null : window.localStorage,
  }), [firestore, user]);
  const [library, setLibrary] = useState(emptyLibrary);
  const [incoming, setIncoming] = useState(null);
  const [incomingFailed, setIncomingFailed] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!cloud) return;
    setIncomingFailed(false);
    return cloud.sharedFolders().onSnapshot({includeMetadataChanges: true}, (snapshot) => {
      if (snapshot.metadata.fromCache) return;
      const shared = snapshot.docs.map((doc) => {
        const {name, slug, ownerUid, projectIds} = doc.data();
        return {id: `team:${doc.id}`, name, slug, ownerUid, projectIds, incoming: true};
      }).sort((a, b) => a.name.localeCompare(b.name));
      setIncoming(shared);
      setLibrary((current) => current.selectedId?.startsWith("team:") && !shared.some((item) => item.id === current.selectedId)
        ? {...current, selectedId: null} : current);
    }, () => setIncomingFailed(true));
  }, [cloud, reload]);
  useEffect(() => {
    setLibrary({...emptyLibrary, store});
    return store.subscribe(
      (data) => setLibrary((previous) => applyLibraryData(previous, store, data)),
      () => setLibrary({...emptyLibrary, store, failed: true}),
    );
  }, [store, reload]);

  const current = library.store === store ? library : emptyLibrary;
  const {folders: ownFolders, assignments, selectedId} = current;
  const folders = [...ownFolders, ...(incoming || [])];
  const incomingByProject = useMemo(() => incoming && new Map(incoming.flatMap(
    (item) => item.projectIds.map((id) => [id, item]),
  )), [incoming]);
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const selected = byId.get(selectedId);
  const folderFor = (projectId) => incomingByProject?.get(projectId) || byId.get(assignments[projectId]);
  const select = (id) => setLibrary((previous) => ({...previous, selectedId: id}));
  const save = async (action, ...args) => {
    const data = await saveStudioFolder({store, cloud, folders: ownFolders, action, args});
    setLibrary((previous) => applyLibraryData(previous, store, data));
  };
  return {
    folders, ownFolders, assignments, incomingByProject, incomingFailed, selected, selectedId, select, folderFor, save,
    ready: current.ready, failed: current.failed, retry: () => setReload((n) => n + 1),
    includes: (project) => selectedId === null || (folderFor(project.id)?.id || "") === selectedId,
  };
}

function LibraryIcon({copy = false}) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
      {copy ? <>
        <rect x="8" y="8" width="13" height="13" rx="2.5" />
        <path d="M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2" />
      </> : <path d="M3 19V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18" />}
    </svg>
  );
}

export function ProjectActions({project, library, onDuplicate, onMove}) {
  return <>
    {library.ready && !library.folderFor(project.id)?.incoming && <button className="studio-project-action" title="Move to folder"
      aria-label={`Move ${project.name} to folder`} onClick={() => onMove(project)}>
      <LibraryIcon />
    </button>}
    {onDuplicate && <button className="studio-project-action" title="Duplicate project"
      aria-label={`Duplicate ${project.name}`} onClick={() => onDuplicate(project.id)}>
      <LibraryIcon copy />
    </button>}
  </>;
}

export function FolderBar({library, projects, onDialog, canShare}) {
  if (library.failed) return (
    <div className="studio-folder-notice" role="alert">
      Folders couldn’t load. You can still open projects and enter a Content ID manually.
      <button type="button" onClick={library.retry}>Retry</button>
    </div>
  );
  if (!library.ready) return <p role="status" className="studio-browser-save-note">Loading folders…</p>;
  const counts = new Map();
  for (const project of projects) {
    const id = library.folderFor(project.id)?.id || "";
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  const selected = library.selected;
  return (<>
    {library.incomingFailed && <div className="studio-folder-notice" role="alert">
      Shared folders couldn’t load. <button type="button" onClick={library.retry}>Retry</button>
    </div>}
    <div className="studio-folder-bar">
      <div className="studio-folder-list" role="group" aria-label="Project folders">
        <button aria-pressed={library.selectedId === null} onClick={() => library.select(null)}>
          All projects <small>{projects.length}</small>
        </button>
        {library.folders.length > 0 && <button aria-pressed={library.selectedId === ""}
          onClick={() => library.select("")}>Unfiled <small>{counts.get("") || 0}</small></button>}
        {library.folders.map((folder) => (
          <button key={folder.id} title={folder.name} aria-pressed={library.selectedId === folder.id}
            onClick={() => library.select(folder.id)}>
            <LibraryIcon /><span>{folder.name}</span>
            {folder.slug && <b>{folder.slug}</b>}
            {(folder.shareId || folder.incoming) && <b>{folder.incoming ? "Shared with you" : "Shared"}</b>}
            <small>{counts.get(folder.id) || 0}</small>
          </button>
        ))}
      </div>
      <div className="studio-folder-buttons">
        {selected && !selected.incoming && <>
          <button className="studio-button is-secondary" onClick={() => onDialog({folder: selected})}>Edit folder</button>
          {canShare && <button className="studio-button is-secondary"
            onClick={() => onDialog({folder: selected, sharing: true,
              projectIds: Object.keys(library.assignments).filter((id) => library.assignments[id] === selected.id)})}>
            {selected.shareId ? "Manage access" : "Share folder"}
          </button>}
        </>}
        <button className="studio-button is-primary" onClick={() => onDialog({})}>
          <span aria-hidden="true">+</span> New folder
        </button>
      </div>
    </div>
    {selected?.incoming && <p className="studio-folder-notice">Shared with you. The owner manages this folder. New projects and your duplicates go to Unfiled.</p>}
    {selected?.shareId && <p className="studio-folder-notice">
      Shared with {selected.members.length} {selected.members.length === 1 ? "teammate" : "teammates"}. They can edit all projects you add here, including duplicates.
    </p>}
  </>);
}

export function ShareFolderDialog({library, folder, projects, projectIds, onClose}) {
  const dialog = useRef(null);
  const [emails, setEmails] = useState(() => folder.members?.map(({email}) => email) || []);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const typed = text.toLowerCase().split(/[,;\s]+/u).filter(Boolean);
  const recipients = Array.from(new Set([...emails, ...typed]));
  const recent = [...new Set(library.ownFolders.flatMap((item) => item.members?.map((m) => m.email) || []))]
    .filter((email) => !recipients.includes(email));
  const owned = new Set(projects.filter((item) => !item.shared).map((item) => item.id));
  const excludedProjectIds = projectIds.filter((id) => !owned.has(id));
  const count = projectIds.length - excludedProjectIds.length;
  const [unfile, setUnfile] = useState(false);
  const revoking = folder.shareId && !recipients.length;
  const needsReview = !revoking && excludedProjectIds.length > 0;
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  const submit = async (event) => {
    event.preventDefault();
    if (saving || (needsReview && !unfile) || (!recipients.length && !folder.shareId)) return;
    setSaving(true);
    setError("");
    try {
      await library.save("share", folder.id, {
        ...folderAudience(folder), emails: recipients, expectedProjectIds: projectIds,
        excludedProjectIds: needsReview ? excludedProjectIds : [],
      });
      onClose();
    } catch (failure) {
      setError(failure.message || "Couldn’t update folder access. Try again.");
      setSaving(false);
    }
  };
  return (
    <dialog ref={dialog} className="studio-folder-dialog" aria-labelledby="studio-share-title"
      onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}>
      <form onSubmit={submit}>
        <div>
          <span className="studio-kicker">CREATIVE TEAM</span>
          <h2 id="studio-share-title">{folder.shareId ? "Manage access" : "Share folder"}</h2>
          <p><strong>{folder.name}</strong> · {count} {count === 1 ? "project" : "projects"}</p>
          <p>Teammates can open and edit every project here and any you add later. Only you can manage the folder and delete its projects.</p>
        </div>
        <label className="studio-field">
          <span>Teammates’ Central emails</span>
          <textarea rows={2} value={text} disabled={saving} autoCapitalize="none" spellCheck={false}
            onChange={(event) => setText(event.target.value)} placeholder="Enter one or more emails" />
          <small>Separate addresses with commas. Choose up to 20 active Studio editors.</small>
        </label>
        {recent.length > 0 && <div className="studio-folder-people">
          <small>From your other shared folders</small>
          {recent.map((email) => <button key={email} type="button" disabled={saving}
            onClick={() => setEmails([...emails, email])}>+ {email}</button>)}
        </div>}
        {emails.length > 0 && <div className="studio-folder-people">
          <small>Editors after saving</small>
          {emails.map((email) => <button key={email} type="button" disabled={saving}
            aria-label={`Remove ${email}`} onClick={() => setEmails(emails.filter((item) => item !== email))}>{email} ×</button>)}
        </div>}
        {needsReview && <label className="studio-folder-review">
          <input type="checkbox" checked={unfile} disabled={saving} onChange={(event) => setUnfile(event.target.checked)} />
          <small>Unfile {excludedProjectIds.length} unavailable or externally owned {excludedProjectIds.length === 1 ? "project" : "projects"} before sharing. These projects won’t be shared or deleted.</small>
        </label>}
        {folder.shareId && <p>Removing a teammate ends their access through this folder. Separate project shares stay in place.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="studio-folder-buttons">
          <button className="studio-button is-secondary" type="button" disabled={saving} onClick={onClose}>Cancel</button>
          <button type="submit" className={`studio-button ${revoking ? "is-danger" : "is-primary"}`}
            disabled={saving || (!revoking && (!recipients.length || (needsReview && !unfile)))}>
            {saving ? "Saving…" : revoking ? "Stop sharing" : folder.shareId ? "Save access" : "Share folder"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function FolderDialog({library, folder, project, onClose}) {
  const dialog = useRef(null);
  const [name, setName] = useState(folder?.name || "");
  const [slug, setSlug] = useState(folder?.slug || "");
  const [target, setTarget] = useState(library.folderFor(project?.id)?.id || "");
  const [creating, setCreating] = useState(Boolean(project && !library.ownFolders.length));
  const [removing, setRemoving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const moving = project && !creating;
  const destination = moving && library.ownFolders.find((item) => item.id === target);
  const source = project && library.folderFor(project.id);
  const title = removing ? "Remove folder?" : moving ? "Move to folder" : folder ? "Edit folder" : "New folder";
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      if (removing) await library.save("remove", folder.id);
      else if (moving) await library.save("move", project.id, target);
      else if (folder) await library.save("update", folder.id, {name, slug});
      else await library.save("create", {name, slug}, project?.id);
      onClose();
    } catch (failure) {
      setError(failure.message || "Couldn’t save this folder. Try again.");
      setSaving(false);
    }
  };
  return (
    <dialog ref={dialog} className="studio-folder-dialog" aria-labelledby="studio-folder-title"
      onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}>
      <form onSubmit={submit}>
        <div>
          <span className="studio-kicker">YOUR PROJECTS</span>
          <h2 id="studio-folder-title">{title}</h2>
          <p>{removing ? `Projects in “${folder.name}” will move to Unfiled. All projects will be kept.${folder.shareId ? " Teammates will lose access through this folder." : ""}`
            : project ? `Choose where to file “${project.name}” in your Studio account.`
            : folder?.shareId ? "Changes to this folder and naming slug will appear for everyone with access."
            : "Folders are private until you share them."}</p>
        </div>
        {!removing && (moving ? (
          <label className="studio-field">
            <span>Folder</span>
            <select value={target} disabled={saving} onChange={(event) => {
              if (event.target.value === "__create__") setCreating(true);
              else setTarget(event.target.value);
            }}>
              <option value="">Unfiled</option>
              {library.ownFolders.map((item) => <option key={item.id} value={item.id} disabled={Boolean(project.shared && item.shareId)}>
                {item.name}{item.shareId ? " (shared)" : ""}
              </option>)}
              <option value="__create__">+ New folder…</option>
            </select>
            {destination?.shareId && <small>Everyone in this folder will be able to edit this project.</small>}
            {project.shared && library.ownFolders.some((item) => item.shareId) && <small>Only projects you own can go in a shared folder.</small>}
          </label>
        ) : <>
          <label className="studio-field">
            <span>Folder name</span>
            <input required maxLength={80} placeholder="Christmas At The Movies"
              value={name} onChange={(event) => setName(event.target.value)} disabled={saving}/>
          </label>
          <label className="studio-field">
            <span>Naming slug <i>OPTIONAL</i></span>
            <input maxLength={48} placeholder="CATM" value={slug}
              onChange={(event) => setSlug(event.target.value)} disabled={saving}/>
            <small>Prefills the Creative Team Content ID for every project in this folder.</small>
          </label>
          {normalizeCreativeFilenameToken(slug) && <code>{normalizeCreativeFilenameToken(slug)}_SOCIAL_INVITE_YYYYMMDD_V001.png</code>}
        </>)}
        {source?.shareId && source.id !== destination?.id && <p>Moving out of “{source.name}” removes access through that folder.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="studio-folder-buttons">
          {folder && !removing && <button className="studio-button is-danger" type="button" disabled={saving}
            onClick={() => { setRemoving(true); setError(""); }}>Remove folder</button>}
          <button className="studio-button is-secondary" type="button" disabled={saving} onClick={onClose}>Cancel</button>
          <button type="submit" className={`studio-button ${removing ? "is-danger" : "is-primary"}`} disabled={saving}>
            {saving ? "Saving…" : removing ? "Remove folder" : moving ? "Move project" : folder ? "Save changes" : project ? "Create and move" : "Create folder"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
