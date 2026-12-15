import {normalizeCreativeFilenameToken} from "./creative-filename.js";

export const STUDIO_ORGANIZATION_COLLECTION = "centralStudioOrganization";
export const MAX_STUDIO_FOLDERS = 100;
export const MAX_STUDIO_FOLDER_ASSIGNMENTS = 2000;
const empty = () => ({schemaVersion: 1, folders: {}, assignments: {}});
const validId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id) && !["__proto__", "constructor", "prototype", "__create__"].includes(id);

function folderFields({name, slug = ""} = {}) {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 80) {
    throw new Error("Folder name must contain 1–80 characters.");
  }
  if (typeof slug !== "string") throw new Error("Folder slug must be text.");
  const normalized = normalizeCreativeFilenameToken(slug);
  if (normalized.length > 48) throw new Error("Folder slug must be 48 characters or fewer.");
  return {name: name.trim(), slug: normalized};
}

function validate(data) {
  if (!data || data.schemaVersion !== 1 || !data.folders || !data.assignments ||
      Array.isArray(data.folders) || Array.isArray(data.assignments) ||
      typeof data.folders !== "object" || typeof data.assignments !== "object") {
    throw new Error("Saved Studio folders are invalid.");
  }
  if (Object.keys(data.folders).length > MAX_STUDIO_FOLDERS || Object.keys(data.assignments).length > MAX_STUDIO_FOLDER_ASSIGNMENTS) {
    throw new Error("Studio folder storage limit reached.");
  }
  for (const [id, folder] of Object.entries(data.folders)) {
    if (!validId(id) || !folder || folderFields(folder).slug !== folder.slug) throw new Error("Saved Studio folder is invalid.");
  }
  for (const [projectId, folderId] of Object.entries(data.assignments)) {
    if (!validId(projectId) || !validId(folderId) || !Object.hasOwn(data.folders, folderId)) throw new Error("Saved Studio folder assignment is invalid.");
  }
  return data;
}

function state(data) {
  return {
    folders: Object.entries(data.folders).map(([id, folder]) => ({id, ...folder})).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    assignments: {...data.assignments},
  };
}

export function folderAudience(folder) {
  return {
    expectedShareId: folder?.shareId || "",
    expectedMemberUids: (folder?.members || []).map((member) => member.uid),
  };
}

// A shared organization is server-managed. A stale private transaction cannot
// overwrite it because the rules also check the stored organization's flag.
export async function saveStudioFolder({store, cloud, folders, action, args}) {
  if (!cloud || (action !== "share" && !folders.some((folder) => folder.shareId))) {
    return store[action](...args);
  }
  const [id, value] = args;
  let body;
  switch (action) {
    case "share": body = {id, ...value}; break;
    case "move": body = {projectId: id, folderId: value, ...folderAudience(folders.find((folder) => folder.id === value))}; break;
    case "create": body = {...folderFields(id), projectId: value}; break;
    case "update": body = {id, ...folderFields(value)}; break;
    case "remove": body = {id}; break;
    default: throw new Error("Unknown folder action.");
  }
  const result = await cloud.changeFolder({...body, action});
  return {...state(validate(result.data)), createdFolderId: result.createdFolderId};
}

// Cloud transactions re-read the latest organization on every retry so two tabs
// cannot overwrite unrelated edits. Preview data is isolated from signed-in data.
export function createStudioFolderStore({firestore = null, user = null, storage = null} = {}) {
  if (firestore && (typeof user?.uid !== "string" || !user.uid || user.uid.length > 128 || user.uid.includes("/"))) {
    throw new Error("Sign in to organize Studio projects.");
  }
  const reference = firestore?.collection(STUDIO_ORGANIZATION_COLLECTION).doc(user.uid);
  const key = `crosspointe-central-studio-folders-preview-v1:${user?.uid || "guest"}`;
  let memory = empty();
  const previewListeners = new Set();
  const readPreview = () => {
    const raw = storage?.getItem(key);
    return validate(raw ? JSON.parse(raw) : structuredClone(memory));
  };
  async function mutate(change, operation) {
    let result;
    if (firestore) {
      for (let attempt = 0; attempt < 5; attempt++) {
        let original;
        try {
          result = await firestore.runTransaction(async (transaction) => {
            const snapshot = await transaction.get(reference);
            const data = validate(snapshot.exists ? snapshot.data() : empty());
            original = JSON.stringify(data);
            const extra = change(data);
            data.change = operation;
            validate(data);
            transaction.set(reference, data);
            return {...state(data), ...extra};
          });
          break;
        } catch (error) {
          // Rules validate the changed keys against the latest resource. A
          // concurrent commit can therefore deny a stale write before the SDK
          // receives its normal transaction-conflict retry signal.
          if (attempt === 4 || error.code !== "permission-denied" || !original) throw error;
          const latest = await reference.get({source: "server"});
          if (JSON.stringify(latest.exists ? latest.data() : empty()) === original) throw error;
        }
      }
    } else {
      const data = readPreview();
      const extra = change(data);
      data.change = operation;
      validate(data);
      storage?.setItem(key, JSON.stringify(data));
      memory = structuredClone(data);
      result = {...state(data), ...extra};
      for (const listener of previewListeners) listener(state(data));
    }
    return result;
  }
  function requireFolder(data, id) {
    if (!validId(id) || !Object.hasOwn(data.folders, id)) throw new Error("This folder no longer exists.");
  }
  return {
    subscribe(onData, onError = () => {}) {
      let disposed = false;
      const deliver = (data) => { if (!disposed) onData(data); };
      const fail = (error) => { if (!disposed) onError(error); };
      if (firestore) {
        const unsubscribe = reference.onSnapshot({includeMetadataChanges: true}, (snapshot) => {
          if (snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites) return;
          try { deliver(state(validate(snapshot.exists ? snapshot.data() : empty()))); }
          catch (error) { fail(error); }
        }, fail);
        return () => { disposed = true; unsubscribe(); };
      }
      const refresh = () => {
        try { deliver(state(readPreview())); } catch (error) { fail(error); }
      };
      const changed = (event) => {
        if ((event.key === key || event.key === null) && (!event.storageArea || event.storageArea === storage)) refresh();
      };
      previewListeners.add(deliver);
      globalThis.addEventListener?.("storage", changed);
      queueMicrotask(refresh);
      return () => {
        disposed = true;
        previewListeners.delete(deliver);
        globalThis.removeEventListener?.("storage", changed);
      };
    },
    async load() {
      if (!firestore) return state(readPreview());
      const snapshot = await reference.get({source: "server"});
      return state(validate(snapshot.exists ? snapshot.data() : empty()));
    },
    async create(fields, projectId) {
      const folder = folderFields(fields);
      if (projectId !== undefined && !validId(projectId)) throw new Error("Choose a valid Studio project.");
      const id = firestore ? firestore.collection(STUDIO_ORGANIZATION_COLLECTION).doc().id : globalThis.crypto.randomUUID();
      return mutate((data) => {
        data.folders[id] = folder;
        if (projectId !== undefined) data.assignments[projectId] = id;
        return {createdFolderId: id};
      }, {kind: "folder", id, projectId: projectId || ""});
    },
    async update(id, fields) {
      const folder = folderFields(fields);
      return mutate((data) => { requireFolder(data, id); data.folders[id] = folder; }, {kind: "folder", id});
    },
    async remove(id) {
      return mutate((data) => {
        requireFolder(data, id);
        delete data.folders[id];
        for (const [projectId, folderId] of Object.entries(data.assignments)) {
          if (folderId === id) delete data.assignments[projectId];
        }
      }, {kind: "folder", id});
    },
    async move(projectId, folderId) {
      if (!validId(projectId)) throw new Error("Choose a valid Studio project.");
      return mutate((data) => {
        if (folderId === "") delete data.assignments[projectId];
        else { requireFolder(data, folderId); data.assignments[projectId] = folderId; }
      }, {kind: "assignment", id: projectId});
    },
  };
}
