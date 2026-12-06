import { isLocalHostname, uploadDescriptor } from "./model.mjs";

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function fetchJson(path, request, { retryNetwork = false } = {}) {
  let response;
  try {
    response = await fetch(path, request);
  } catch (error) {
    if (!retryNetwork || request.signal?.aborted) throw error;
    response = await fetch(path, request);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const message = result?.error?.message || result?.message || result?.error;
    throw new ApiError(
      typeof message === "string" ? message : `Central could not complete this request (${response.status}).`,
      response.status,
      result?.error?.code || result?.code,
    );
  }
  return result;
}

export function createCommandRunner(execute, newActionId = () => crypto.randomUUID()) {
  const retryIds = new Map();
  return async (action, fields) => {
    const key = JSON.stringify([action, fields]);
    const actionId = retryIds.get(key) || newActionId();
    retryIds.set(key, actionId);
    try {
      const result = await execute(action, fields, actionId);
      retryIds.delete(key);
      return result;
    } catch (error) {
      if (error.status >= 400 && error.status < 500) retryIds.delete(key);
      throw error;
    }
  };
}

export function createClient(session, onUnauthorized) {
  async function request(path = "", body) {
    try {
      const token = await session.user.getIdToken();
      return await fetchJson(`/api/approvals${path}`, {
        method: body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
        cache: "no-store",
        body: body && JSON.stringify(body),
      }, { retryNetwork: true });
    } catch (error) {
      if (error.status === 401 || error.code === "auth/user-token-expired") onUnauthorized?.(session.user);
      throw error;
    }
  }

  function execute(action, fields, actionId = crypto.randomUUID()) {
    return request("", { ...fields, action, actionId });
  }

  return {
    list: () => request(),
    listStudio: projectId => request(`?studioProjectId=${encodeURIComponent(projectId)}`),
    get: id => request(`?packageId=${encodeURIComponent(id)}`),
    execute,
    watch: (id, onUpdate, onError) => session.firestore.doc(`centralApprovalSignals/${id}`).onSnapshot(
      { includeMetadataChanges: true },
      snapshot => {
        if (snapshot.metadata.fromCache) onError();
        else onUpdate(snapshot.exists ? snapshot.data().revision : null);
      },
      onError,
    ),
    async upload(packageId, entry, type, onProgress) {
      const metadata = uploadDescriptor(entry.file, type);
      async function uploadReservedFile() {
        entry.reservation ??= await execute("createUpload", { packageId, ...metadata }, entry.createId);
        const { assetId, storagePath, maxBytes } = entry.reservation;
        if (metadata.size > maxBytes) throw Error("The selected file exceeds the server upload limit.");
        async function completeUpload() {
          const { asset } = await execute("completeUpload", { packageId, assetId }, entry.completeId);
          if (asset?.status === "deleted") {
            throw new ApiError("This upload expired. Start a new upload.", 409, "upload_expired");
          }
        }

        if (entry.uploadAttempted || entry.uploaded) {
          try {
            // Storage may have committed a write even if the browser lost the response.
            await completeUpload();
            entry.uploaded = true;
            onProgress(1);
            return assetId;
          } catch (error) {
            if (!(error instanceof ApiError) || error.code !== "upload_pending") throw error;
          }
          // Revalidate the same reservation before retrying a missing object.
          // This also restores grants issued before the upload-rules migration.
          entry.reservation = await execute("createUpload", { packageId, ...metadata }, entry.createId);
          if (entry.reservation.assetId !== assetId || entry.reservation.storagePath !== storagePath) {
            throw new ApiError("The upload reservation changed. Choose the file again.", 409, "upload_conflict");
          }
        }

        entry.uploadAttempted = true;
        const task = session.storage.ref(storagePath).put(entry.file, { contentType: metadata.contentType });
        await new Promise((resolve, reject) => task.on("state_changed",
          progress => onProgress(progress.bytesTransferred / progress.totalBytes), reject, resolve,
        ));
        entry.uploaded = true;
        onProgress(1);
        await completeUpload();
        return assetId;
      }

      try {
        return await uploadReservedFile();
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "upload_expired") throw error;
        // Replace this reservation once. Persist its new IDs before making any request.
        Object.assign(entry, {
          createId: crypto.randomUUID(),
          completeId: crypto.randomUUID(),
          reservation: null,
          uploaded: false,
          uploadAttempted: false,
        });
        return uploadReservedFile();
      }
    },
  };
}

function requestAccess(action, fields, signal) {
  return fetchJson("/api/approvals/access", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...fields, action }),
    cache: "no-store",
    signal,
  });
}

export function requestReviewLink(packageId, email) {
  return requestAccess("requestLink", { packageId, email });
}

export function exchangeReviewLink(fields, signal) {
  return requestAccess("exchangeLink", fields, signal);
}

export async function initializeSessions() {
  await window.CENTRAL_APPROVALS_LOAD_FIREBASE();
  const firebase = window.firebase;
  const staffApp = firebase.app();
  const guestApp = firebase.apps.find(app => app.name === "central-approvals-guest") ||
    firebase.initializeApp(staffApp.options, "central-approvals-guest");
  const local = isLocalHostname(location.hostname);
  const host = location.hostname.replace(/[\[\]]/g, "");
  const session = app => {
    const auth = app.auth();
    const firestore = app.firestore();
    const storage = app.storage();
    if (local) {
      auth.useEmulator(`http://${host === "::1" ? "[::1]" : host}:9099`, { disableWarnings: true });
      firestore.useEmulator(host, 8080);
      storage.useEmulator(host, 9199);
    }
    return { auth, firestore, storage };
  };
  const staff = session(staffApp);
  const guest = session(guestApp);
  await guest.auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
  return { staff, guest, googleProvider: () => new firebase.auth.GoogleAuthProvider() };
}
