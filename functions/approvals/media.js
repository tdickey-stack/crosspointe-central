/* eslint-disable max-len */

import {randomUUID} from "node:crypto";
import {assertActor, assertPackageScope, canManage, check, hash, identifier, text, visibleVersions} from "./domain.js";
import {inspectMedia, isVideo, MediaValidationError} from "./media-inspect.js";
import {
  createTranscoderClient, reviewFitsDimensions, reviewPath, targetVideoBitrate,
  TRANSCODER_MIN_SECONDS, TranscoderRequestError,
} from "./media-transcoder.js";

export const APPROVAL_ASSETS_COLLECTION = "centralApprovalAssets";
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;
export const APPROVAL_MEDIA_FORMATS = Object.freeze({
  "image/jpeg": {extension: "jpg", maxBytes: MAX_DOCUMENT_BYTES},
  "image/png": {extension: "png", maxBytes: MAX_DOCUMENT_BYTES},
  "image/webp": {extension: "webp", maxBytes: MAX_DOCUMENT_BYTES},
  "application/pdf": {extension: "pdf", maxBytes: MAX_DOCUMENT_BYTES},
  "video/mp4": {extension: "mp4", maxBytes: MAX_VIDEO_BYTES},
  "video/quicktime": {extension: "mov", maxBytes: MAX_VIDEO_BYTES},
});
const MINUTE = 60000;
const UPLOAD_WINDOW = 24 * 60 * MINUTE;
const FAILED_SOURCE_RETENTION = 7 * UPLOAD_WINDOW;
const READ_URL_WINDOW = 30 * MINUTE;
const CLAIM_WINDOW = 5 * MINUTE;
const RECONCILIATION_WINDOW = 30 * MINUTE;
const WORK_BATCH = 12;
const MAX_PENDING_UPLOADS = 100;

function uploadReservation(asset) {
  const {packageId, uploaderUid, storagePath, status, size, maxBytes, contentType, uploadExpiresAtMs} = asset;
  return {packageId, uploaderUid, storagePath, status, size, maxBytes, contentType, uploadExpiresAtMs};
}

function pendingUploads(pkg, time, omitId) {
  return Object.fromEntries(Object.entries(pkg.uploadReservations || {}).filter(([id, entry]) =>
    id !== omitId && entry?.status === "uploading" && Number.isSafeInteger(entry.uploadExpiresAtMs) && entry.uploadExpiresAtMs > time));
}

function assertActionId(actionId) {
  check(typeof actionId === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(actionId),
      400, "invalid_action_id", "A UUID actionId is required.");
  return actionId.toLowerCase();
}

function isClosed(pkg) {
  return pkg.status === "approved" || pkg.status === "canceled";
}

function assertWritable(actor, pkg) {
  check(pkg, 404, "not_found", "Package not found.");
  check(canManage(actor, pkg), 403, "forbidden", "You do not have permission to manage this package.");
  check(!isClosed(pkg), 409, "package_closed", "Reopen the package to change its assets.");
  check(!pkg.mediaPurgeLock, 409, "media_cleanup_running", "Video cleanup is finishing. Try again shortly.");
}

function assetView(asset, url = "") {
  const info = asset.reviewInfo || asset.sourceInfo || {};
  return {
    id: asset.id,
    fileName: asset.fileName,
    contentType: asset.outputPath ? "video/mp4" : asset.contentType,
    size: asset.size,
    status: asset.status,
    url,
    thumbnailUrl: "",
    error: asset.error || "",
    duration: info.duration ?? null,
    width: info.width ?? null,
    height: info.height ?? null,
    pageCount: info.pageCount ?? null,
  };
}

function withGeneration(bucket, path, generation) {
  return generation ? bucket.file(path, {generation}) : bucket.file(path);
}

async function defaultSignedReadUrl(file, {expires, generation, asset}) {
  const [url] = await file.getSignedUrl({
    version: "v4",
    action: "read",
    expires,
    responseType: asset.outputPath ? "video/mp4" : asset.contentType,
    responseDisposition: "inline",
    queryParams: {generation},
  });
  return url;
}

async function makePrivate(file, metadata, local) {
  if (!metadata.metadata?.firebaseStorageDownloadTokens && metadata.cacheControl === "private, no-store" &&
    metadata.contentDisposition === "inline") return;
  await file.setMetadata({
    metadata: {firebaseStorageDownloadTokens: null},
    cacheControl: "private, no-store",
    contentDisposition: "inline",
  }, {ifMetagenerationMatch: metadata.metageneration});
  if (metadata.metadata?.firebaseStorageDownloadTokens && !local) {
    const [updated] = await file.getMetadata();
    if (updated.metadata?.firebaseStorageDownloadTokens) throw new Error("Upload access token could not be revoked.");
  }
}

function isBrowserCompatible(source) {
  return source.containerType === "video/mp4" && source.browserAvc &&
    source.videoTracks === 1 && source.audioTracks <= 1 && (!source.audioTracks || source.audioCodec === "aac") &&
    reviewFitsDimensions(source.width, source.height) && reviewFitsDimensions(source.codecWidth, source.codecHeight);
}

function shouldCopyReview(source, size) {
  if (!isBrowserCompatible(source)) return false;
  if (source.duration < TRANSCODER_MIN_SECONDS) return true;
  const estimatedBitrate = size * 8 / source.duration;
  const audioAllowance = source.audioTracks ? 192000 : 0;
  return source.frameRate <= 30 && estimatedBitrate <= targetVideoBitrate(source) + audioAllowance;
}

export function createApprovalsMediaService({
  firestore,
  bucket,
  now = Date.now,
  fetch = global.fetch,
  getAccessToken,
  projectId,
  location = "us-central1",
  resumePending = async () => {},
  getSignedReadUrl = defaultSignedReadUrl,
  local = false,
}) {
  const assets = firestore.collection(APPROVAL_ASSETS_COLLECTION);
  const packages = firestore.collection("centralApprovalPackages");
  const signals = firestore.collection("centralApprovalSignals");
  const transcoder = createTranscoderClient({fetch, getAccessToken, projectId, location, bucketName: bucket.name});

  function updatePackageSignal(tx, pkgRef, pkg, fields = {}) {
    const signal = {revision: (pkg.revision || 0) + 1, updatedAtMs: now()};
    tx.update(pkgRef, {...fields, ...signal});
    tx.set(signals.doc(pkgRef.id), signal);
  }

  function due(collection, field) {
    return collection.where(field, ">", 0).where(field, "<=", now()).limit(WORK_BATCH).get();
  }

  async function createUpload(actorInput, command) {
    const actor = assertActor(actorInput);
    const packageId = identifier(command.packageId, "Package ID");
    const actionId = assertActionId(command.actionId);
    const fileName = text(command.fileName, "File name", 255, true);
    const {contentType, size} = command;
    const format = typeof contentType === "string" && Object.hasOwn(APPROVAL_MEDIA_FORMATS, contentType) &&
      APPROVAL_MEDIA_FORMATS[contentType];
    check(format, 415, "unsupported_media_type", "Upload JPEG, PNG, WebP, PDF, MP4, or MOV files.");
    check(Number.isSafeInteger(size) && size > 0 && size <= format.maxBytes, 413, "invalid_media_size",
      isVideo(contentType) ? "Video uploads must be no larger than 1 GiB." : "Uploads must be no larger than 25 MiB.");
    const assetId = hash(JSON.stringify([packageId, actor.uid, actionId])).slice(0, 40);
    const storagePath = `approval-assets/${packageId}/${assetId}/source.${format.extension}`;
    const assetRef = assets.doc(assetId);
    const pkgRef = packages.doc(packageId);
    await firestore.runTransaction(async (tx) => {
      const pkg = (await tx.get(pkgRef)).data();
      assertWritable(actor, pkg);
      const existing = (await tx.get(assetRef)).data();
      const time = now();
      const reservations = pendingUploads(pkg, time, assetId);
      if (existing) {
        check(existing.fileName === fileName && existing.contentType === contentType && existing.size === size,
            409, "action_conflict", "This upload action was already used for another file.");
        check(existing.status === "uploading" && !existing.rejected && !existing.sourceCleanupClaimed,
            409, "upload_not_pending", "This upload is no longer pending. Start a new upload.");
        check(existing.uploadExpiresAtMs > time, 409, "upload_expired", "This upload expired. Start a new upload.");
        check(existing.packageId === packageId && existing.uploaderUid === actor.uid && existing.storagePath === storagePath && existing.maxBytes === format.maxBytes,
            409, "action_conflict", "This upload action is not valid for this file.");
      }
      check(Object.keys(reservations).length < MAX_PENDING_UPLOADS, 429, "too_many_pending_uploads",
          "Too many uploads are pending. Finish an upload or try again after pending uploads expire.");
      const expiresAt = time + UPLOAD_WINDOW;
      const asset = existing || {
        id: assetId, packageId, uploaderUid: actor.uid, fileName, storagePath, contentType, size,
        maxBytes: format.maxBytes, status: "uploading", createdAtMs: time, uploadExpiresAtMs: expiresAt,
        sourceCleanupAtMs: expiresAt, processingAttempt: 0, retryActionIds: [],
      };
      if (!existing) tx.set(assetRef, asset);
      tx.update(pkgRef, {uploadReservations: {...reservations, [assetId]: uploadReservation(asset)}});
    });
    return {assetId, storagePath, maxBytes: format.maxBytes};
  }

  async function signAsset(asset, pkg, actor, signUrls = true) {
    if (!signUrls || asset.status !== "ready" || pkg.mediaPurgeLock === asset.id) return assetView(asset);
    const storagePath = asset.outputPath || asset.storagePath;
    const generation = asset.outputGeneration || asset.sourceGeneration;
    if (!generation) return assetView(asset);
    const expiration = canManage(actor, pkg) ? Infinity : pkg.purgeAfterMs ?? Infinity;
    const expires = Math.min(now() + READ_URL_WINDOW, expiration);
    if (expires <= now()) return assetView(asset);
    const url = await getSignedReadUrl(withGeneration(bucket, storagePath, generation), {asset, expires, generation});
    return assetView(asset, url);
  }

  async function resolveAssets(actorInput, packageIdInput, assetIds, context = {}) {
    const actor = assertActor(actorInput);
    const packageId = identifier(packageIdInput, "Package ID");
    assertPackageScope(actor, packageId);
    check(Array.isArray(assetIds) && assetIds.length <= 50, 400, "invalid_assets", "Too many assets were requested.");
    const ids = assetIds.map((id) => identifier(id, "Asset ID"));
    if (!ids.length) return [];
    const pkgRef = packages.doc(packageId);
    async function authorize(tx, suppliedPackage) {
      const pkg = suppliedPackage || (await tx.get(pkgRef)).data();
      check(pkg, 404, "not_found", "Package not found.");
      if (!canManage(actor, pkg)) {
        check(pkg.purgeAfterMs == null || now() < pkg.purgeAfterMs,
            403, "forbidden", "This package is not available to you.");
        const allowedIds = new Set();
        // The workflow already loaded the raw item/versions inside its transaction.
        // Standalone reads must derive the same current access directly from storage.
        if (suppliedPackage) {
          for (const item of pkg.items) {
            for (const version of visibleVersions(actor, item)) {
              for (const id of version.assetIds) allowedIds.add(id);
            }
          }
        } else {
          const items = await tx.get(pkgRef.collection("items"));
          for (const entry of items.docs) {
            const item = entry.data();
            if (!item.reviewers.some((reviewer) => reviewer.email === actor.email)) continue;
            item.versions = (await tx.get(entry.ref.collection("versions"))).docs.map((doc) => doc.data());
            for (const version of visibleVersions(actor, item)) {
              for (const id of version.assetIds) allowedIds.add(id);
            }
          }
        }
        check(ids.every((id) => allowedIds.has(id)), 403, "forbidden", "This asset is not available to you.");
      }
      const resolved = await Promise.all(ids.map(async (id) => {
        const asset = (await tx.get(assets.doc(id))).data();
        check(asset?.packageId === packageId, 404, "asset_not_found", "Asset not found in this package.");
        return asset;
      }));
      return {pkg, resolved};
    }
    const {pkg, resolved} = context.tx ? await authorize(context.tx, context.pkg) :
      await firestore.runTransaction((tx) => authorize(tx), {readOnly: true});
    return Promise.all(resolved.map((asset) => signAsset(asset, pkg, actor, context.signUrls)));
  }

  async function loadWritableUpload(tx, actor, pkgRef, assetRef) {
    const pkg = (await tx.get(pkgRef)).data();
    assertWritable(actor, pkg);
    const asset = (await tx.get(assetRef)).data();
    check(asset?.packageId === pkgRef.id, 404, "asset_not_found", "Asset not found in this package.");
    return {asset, pkg};
  }

  async function completeUpload(actorInput, command) {
    const actor = assertActor(actorInput);
    assertActionId(command.actionId);
    const pkgRef = packages.doc(identifier(command.packageId, "Package ID"));
    const assetRef = assets.doc(identifier(command.assetId, "Asset ID"));
    const {asset, pkg} = await firestore.runTransaction((tx) => loadWritableUpload(tx, actor, pkgRef, assetRef), {readOnly: true});
    if (asset.status !== "uploading") {
      check(!asset.rejected, 422, "invalid_media", asset.error);
      return {asset: await signAsset(asset, pkg, actor)};
    }
    check(asset.uploadExpiresAtMs > now(), 409, "upload_expired", "This upload expired. Start a new upload.");
    let generation;
    let patch;
    try {
      const [metadata] = await bucket.file(asset.storagePath).getMetadata();
      generation = String(metadata.generation || "");
      check(/^\d+$/.test(generation), 503, "storage_unavailable", "The upload could not be verified. Try again.");
      const source = withGeneration(bucket, asset.storagePath, generation);
      try {
        await makePrivate(source, metadata, local);
      } catch (error) {
        // Another completion may have removed the token after we loaded metadata.
        if (Number(error.code) !== 412) throw error;
        const [updated] = await source.getMetadata();
        await makePrivate(source, updated, local);
      }
      const actualSize = Number(metadata.size);
      if (actualSize !== asset.size || actualSize > asset.maxBytes || metadata.contentType !== asset.contentType || metadata.contentEncoding) {
        throw new MediaValidationError("The stored file does not match the upload's type or size.");
      }
      const sourceInfo = await inspectMedia(source, actualSize, asset.contentType);
      const video = isVideo(asset.contentType);
      const copySource = video && shouldCopyReview(sourceInfo, actualSize);
      if (video && sourceInfo.duration < TRANSCODER_MIN_SECONDS && !copySource) {
        throw new MediaValidationError("Videos under 5 seconds must already be an H.264 MP4 with AAC audio or no audio, at 1080p or smaller.");
      }
      patch = {
        sourceInfo,
        sourceGeneration: generation,
        copySource,
        status: video ? "processing" : "ready",
        sourceCleanupAtMs: null,
        processAtMs: video ? now() : null,
        processingAttempt: video ? 1 : 0,
        notifyAtMs: video ? null : now(),
        error: "",
      };
    } catch (error) {
      if (Number(error.code) === 404) check(false, 409, "upload_pending", "The file has not finished uploading. Try again.");
      if (!(error instanceof MediaValidationError)) throw error;
      patch = {
        status: "failed", rejected: true, sourceGeneration: generation || null, error: error.message,
        sourceCleanupAtMs: now() + FAILED_SOURCE_RETENTION, notifyAtMs: now(),
      };
    }
    const result = await firestore.runTransaction(async (tx) => {
      const {asset: current, pkg: currentPkg} = await loadWritableUpload(tx, actor, pkgRef, assetRef);
      if (current.status !== "uploading") return {asset: current, pkg: currentPkg};
      check(current.uploadExpiresAtMs > now(), 409, "upload_expired", "This upload expired. Start a new upload.");
      tx.update(assetRef, patch);
      updatePackageSignal(tx, pkgRef, currentPkg, {uploadReservations: pendingUploads(currentPkg, now(), assetRef.id)});
      return {asset: {...current, ...patch}, pkg: currentPkg};
    });
    check(!result.asset.rejected, 422, "invalid_media", result.asset.error);
    return {asset: await signAsset(result.asset, result.pkg, actor)};
  }

  async function retryAsset(actorInput, command) {
    const actor = assertActor(actorInput);
    const actionId = assertActionId(command.actionId);
    const pkgRef = packages.doc(identifier(command.packageId, "Package ID"));
    const assetRef = assets.doc(identifier(command.assetId, "Asset ID"));
    const result = await firestore.runTransaction(async (tx) => {
      const {asset, pkg} = await loadWritableUpload(tx, actor, pkgRef, assetRef);
      if (asset.retryActionIds.includes(actionId)) return {asset, pkg};
      check(asset.status === "failed" && isVideo(asset.contentType) && asset.sourceGeneration &&
        !asset.rejected && !asset.sourceCleanupClaimed && asset.sourceCleanupAtMs > now(),
      409, "asset_not_retryable", "This upload cannot be retried. Upload a new source file.");
      const patch = {
        status: "processing", processingAttempt: asset.processingAttempt + 1, processAtMs: now(),
        jobRequestedAtMs: null, jobName: null, error: "", sourceCleanupAtMs: null,
        retryActionIds: [...asset.retryActionIds, actionId], notifyAtMs: now(),
      };
      tx.update(assetRef, patch);
      updatePackageSignal(tx, pkgRef, pkg);
      return {asset: {...asset, ...patch}, pkg};
    });
    return {asset: await signAsset(result.asset, result.pkg, actor)};
  }

  async function finishWork(ref, claim, patch) {
    return firestore.runTransaction(async (tx) => {
      const asset = (await tx.get(ref)).data();
      if (!asset || asset.processingClaim !== claim || asset.status !== "processing") return;
      const pkgRef = packages.doc(asset.packageId);
      const pkg = (await tx.get(pkgRef)).data();
      tx.update(ref, {...patch, processingClaim: null});
      if (pkg && patch.status) {
        const scheduleCleanup = patch.status === "ready" && isClosed(pkg) && pkg.purgeAfterMs;
        updatePackageSignal(tx, pkgRef, pkg, scheduleCleanup ? {mediaCleanupDueAtMs: pkg.purgeAfterMs} : {});
      }
    });
  }

  async function validateReview(asset) {
    const outputPath = reviewPath(asset);
    const [metadata] = await bucket.file(outputPath).getMetadata();
    const outputGeneration = String(metadata.generation || "");
    const size = Number(metadata.size);
    if (!/^\d+$/.test(outputGeneration) || !Number.isSafeInteger(size) || size <= 0 || metadata.contentEncoding) {
      throw new MediaValidationError("The generated video file is incomplete.");
    }
    const output = withGeneration(bucket, outputPath, outputGeneration);
    const reviewInfo = await inspectMedia(output, size, "video/mp4", {durationAllowance: 0.5, requireMp4: true});
    const originalRatio = asset.sourceInfo.width / asset.sourceInfo.height;
    const outputRatio = reviewInfo.width / reviewInfo.height;
    if (!reviewInfo.browserAvc || reviewInfo.videoTracks !== 1 ||
      reviewInfo.audioTracks !== Number(!!asset.sourceInfo.audioTracks) ||
      (reviewInfo.audioTracks && reviewInfo.audioCodec !== "aac") ||
      !reviewFitsDimensions(reviewInfo.width, reviewInfo.height) ||
      Math.abs(outputRatio / originalRatio - 1) > 0.03 ||
      Math.abs(reviewInfo.duration - asset.sourceInfo.duration) > 0.5) {
      throw new MediaValidationError("The generated video did not match the source's timing, orientation, or playback format.");
    }
    await makePrivate(output, metadata, local);
    return {outputPath, outputGeneration, reviewInfo, status: "ready", processAtMs: null,
      sourceCleanupAtMs: now(), notifyAtMs: now(), error: ""};
  }

  async function runWork(ref) {
    const claim = randomUUID();
    const asset = await firestore.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data();
      if (current?.status !== "processing" || !(current.processAtMs > 0 && current.processAtMs <= now())) return null;
      const requestJob = !current.copySource && !current.jobRequestedAtMs;
      tx.update(ref, {
        processingClaim: claim,
        processAtMs: now() + CLAIM_WINDOW,
        ...(requestJob ? {jobRequestedAtMs: now()} : {}),
      });
      return current;
    });
    if (!asset) return;
    const failed = (error) => ({status: "failed", error, processAtMs: null,
      sourceCleanupAtMs: now() + FAILED_SOURCE_RETENTION, notifyAtMs: now()});
    let patch;
    let jobSucceeded = false;
    try {
      if (asset.copySource) {
        const source = withGeneration(bucket, asset.storagePath, asset.sourceGeneration);
        try {
          await source.copy(reviewPath(asset), {metadata: {firebaseStorageDownloadTokens: null},
            contentType: "video/mp4", cacheControl: "private, no-store", preconditionOpts: {ifGenerationMatch: 0}});
        } catch (error) {
          if (Number(error.code) !== 412) throw error;
        }
        patch = await validateReview(asset);
      } else {
        const job = asset.jobName ? await transcoder.get(asset.jobName) :
          asset.jobRequestedAtMs ? await transcoder.find(asset) : await transcoder.start(asset);
        if (job?.state === "SUCCEEDED") {
          jobSucceeded = true;
          patch = await validateReview(asset);
        } else if (job?.state === "FAILED") patch = failed("The video could not be processed. Retry processing or upload a new export.");
        else if (job?.name) patch = {jobName: job.name, processAtMs: now() + MINUTE};
        else if (asset.jobRequestedAtMs && now() - asset.jobRequestedAtMs > RECONCILIATION_WINDOW) {
          patch = failed("The video processing job could not be confirmed. Retry processing.");
        }
      }
    } catch (error) {
      if (error instanceof MediaValidationError) patch = failed(error.message);
      if (error instanceof TranscoderRequestError && error.status >= 400 && error.status < 500 && error.status !== 429) {
        patch = failed("Cloud Transcoder rejected the job or is unavailable. Retry after checking the video processing setup.");
      }
      if (Number(error.code) === 404 && (jobSucceeded || asset.copySource)) {
        patch = failed("The video source or review file is missing. Retry processing or upload the video again.");
      }
      if ([401, 403].includes(Number(error.code))) {
        patch = failed("Video processing could not access storage. Retry after checking the video processing setup.");
      }
      // A timeout or 5xx response can occur after the service accepts a job.
      // Recover by looking up the existing attempt before allowing a new one.
      if (!patch && asset.jobRequestedAtMs && !asset.jobName && now() - asset.jobRequestedAtMs > RECONCILIATION_WINDOW) {
        patch = failed("The video processing job could not be confirmed. Retry processing.");
      }
    }
    await finishWork(ref, claim, patch || {processAtMs: now() + MINUTE});
    if (patch?.status === "ready") await removeSource(ref);
  }

  async function removeObject(path, generation) {
    const file = withGeneration(bucket, path, generation);
    try {
      await file.delete(generation ? {ifGenerationMatch: generation} : {});
    } catch (error) {
      if (Number(error.code) !== 404) throw error;
    }
  }

  async function removeSource(ref) {
    const asset = await firestore.runTransaction(async (tx) => {
      const entry = (await tx.get(ref)).data();
      if (!entry || !(entry.sourceCleanupAtMs > 0 && entry.sourceCleanupAtMs <= now())) return null;
      if (!["uploading", "failed", "ready", "deleted"].includes(entry.status)) return null;
      const pkgRef = packages.doc(entry.packageId);
      const pkg = entry.status === "uploading" ? (await tx.get(pkgRef)).data() : null;
      tx.update(ref, {sourceCleanupClaimed: true, ...(entry.status === "uploading" ? {
        status: "deleted", error: "The upload was not completed before it expired.",
      } : {})});
      if (pkg) updatePackageSignal(tx, pkgRef, pkg, {uploadReservations: pendingUploads(pkg, now(), ref.id)});
      return entry;
    });
    if (!asset) return;
    await removeObject(asset.storagePath, asset.sourceGeneration);
    if (asset.processingAttempt > 0) {
      const lastObsoleteAttempt = asset.outputPath ? asset.processingAttempt - 1 : asset.processingAttempt;
      for (let processingAttempt = 1; processingAttempt <= lastObsoleteAttempt; processingAttempt++) {
        await removeObject(reviewPath({...asset, processingAttempt}));
      }
    }
    await ref.update({sourceCleanupClaimed: false, sourceCleanupAtMs: null, sourceDeletedAtMs: now()});
  }

  async function purgeNextReview(pkgRef) {
    const asset = await firestore.runTransaction(async (tx) => {
      const pkg = (await tx.get(pkgRef)).data();
      if (!pkg || !isClosed(pkg) || !(pkg.purgeAfterMs > 0 && pkg.purgeAfterMs <= now())) return null;
      if (pkg.mediaPurgeLock) {
        const locked = (await tx.get(assets.doc(pkg.mediaPurgeLock))).data();
        if (locked?.status === "ready" && locked.outputPath && locked.packageId === pkgRef.id) return locked;
        tx.update(pkgRef, {mediaPurgeLock: null});
        return null;
      }
      const entries = await tx.get(assets.where("packageId", "==", pkgRef.id));
      const video = entries.docs.map((entry) => entry.data()).find((entry) => entry.status === "ready" && entry.outputPath);
      if (!video) {
        tx.update(pkgRef, {mediaCleanupDueAtMs: null});
        return null;
      }
      tx.update(pkgRef, {mediaPurgeLock: video.id});
      return video;
    });
    if (!asset) return false;
    await removeObject(asset.outputPath, asset.outputGeneration);
    await firestore.runTransaction(async (tx) => {
      const pkg = (await tx.get(pkgRef)).data();
      if (!pkg || pkg.mediaPurgeLock !== asset.id) return;
      tx.update(assets.doc(asset.id), {
        status: "deleted", error: "The review video was removed after the retention period.", reviewDeletedAtMs: now(),
      });
      updatePackageSignal(tx, pkgRef, pkg, {mediaPurgeLock: null});
    });
    return true;
  }

  async function notifyWorkflow(ref) {
    const asset = (await ref.get()).data();
    const notice = asset?.notifyAtMs;
    if (!notice) return;
    await resumePending(asset.packageId);
    await firestore.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data();
      if (current?.notifyAtMs === notice && current?.status === asset.status &&
        current?.processingAttempt === asset.processingAttempt) tx.update(ref, {notifyAtMs: null});
    });
  }

  async function runBatch(query, work) {
    const {docs} = await query;
    const results = await Promise.allSettled(docs.map((entry) => work(entry.ref)));
    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed) throw new Error(`${failed} approval media tasks could not be completed and will be retried.`);
    return docs.length;
  }

  return {
    createUpload,
    completeUpload,
    retryAsset,
    resolveAssets,
    async processPending() {
      try {
        await runBatch(due(assets, "processAtMs"), runWork);
      } finally {
        await runBatch(due(assets, "notifyAtMs"), notifyWorkflow);
      }
    },
    async cleanup() {
      try {
        await runBatch(due(assets, "sourceCleanupAtMs"), removeSource);
      } finally {
        await runBatch(due(packages, "mediaCleanupDueAtMs"), async (pkgRef) => {
          for (let i = 0; i < WORK_BATCH; i++) {
            if (!await purgeNextReview(pkgRef)) break;
          }
        });
      }
    },
  };
}
