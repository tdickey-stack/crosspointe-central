import React, {useEffect, useMemo, useRef, useState} from "react";
import {createStudioFolderStore} from "./project-folders.js";
import {normalizeCreativeFilenameToken} from "./creative-filename.js";

const emptyLibrary = {folders: [], assignments: {}, selectedId: null};

function applyLibraryData(previous, store, data) {
  if (previous.store !== store) return previous;
  const id = data.createdFolderId ?? previous.selectedId;
  return {
    store, ready: true, folders: data.folders, assignments: data.assignments,
    selectedId: id && !data.folders.some((item) => item.id === id) ? null : id,
  };
}

// Folder membership is private to the viewer, including for shared projects.
export function useStudioFolders({firestore, user}) {
  const store = useMemo(() => createStudioFolderStore({
    firestore, user, storage: firestore ? null : window.localStorage,
  }), [firestore, user]);
  const [library, setLibrary] = useState(emptyLibrary);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    setLibrary({...emptyLibrary, store});
    return store.subscribe(
      (data) => setLibrary((previous) => applyLibraryData(previous, store, data)),
      () => setLibrary({...emptyLibrary, store, failed: true}),
    );
  }, [store, reload]);

  const current = library.store === store ? library : emptyLibrary;
  const {folders, assignments, selectedId} = current;
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const selected = byId.get(selectedId);
  const folderFor = (projectId) => byId.get(assignments[projectId]);
  const select = (id) => setLibrary((previous) => ({...previous, selectedId: id}));
  const save = async (action, ...args) => {
    const data = await store[action](...args);
    setLibrary((previous) => applyLibraryData(previous, store, data));
  };
  return {
    folders, selected, selectedId, select, folderFor, save,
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
    {library.ready && <button className="studio-project-action" title="Move to folder"
      aria-label={`Move ${project.name} to folder`} onClick={() => onMove(project)}>
      <LibraryIcon />
    </button>}
    {onDuplicate && <button className="studio-project-action" title="Duplicate project"
      aria-label={`Duplicate ${project.name}`} onClick={() => onDuplicate(project.id)}>
      <LibraryIcon copy />
    </button>}
  </>;
}

export function FolderBar({library, projects, onDialog}) {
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
  return (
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
            <small>{counts.get(folder.id) || 0}</small>
          </button>
        ))}
      </div>
      <div className="studio-folder-buttons">
        {library.selected && <button className="studio-button is-secondary"
          onClick={() => onDialog({folder: library.selected})}>Edit folder</button>}
        <button className="studio-button is-primary" onClick={() => onDialog({})}>
          <span aria-hidden="true">+</span> New folder
        </button>
      </div>
    </div>
  );
}

export function FolderDialog({library, folder, project, onClose}) {
  const dialog = useRef(null);
  const [name, setName] = useState(folder?.name || "");
  const [slug, setSlug] = useState(folder?.slug || "");
  const [target, setTarget] = useState(library.folderFor(project?.id)?.id || "");
  const [creating, setCreating] = useState(Boolean(project && !library.folders.length));
  const [removing, setRemoving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const moving = project && !creating;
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
          <p>{removing ? `Projects in “${folder.name}” will move to Unfiled. All projects will be kept.`
            : project ? `Choose where to file “${project.name}” in your Studio account.`
            : "Folders organize your own workspace. Project sharing stays the same."}</p>
        </div>
        {!removing && (moving ? (
          <label className="studio-field">
            <span>Folder</span>
            <select value={target} disabled={saving} onChange={(event) => {
              if (event.target.value === "__create__") setCreating(true);
              else setTarget(event.target.value);
            }}>
              <option value="">Unfiled</option>
              {library.folders.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              <option value="__create__">+ New folder…</option>
            </select>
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
