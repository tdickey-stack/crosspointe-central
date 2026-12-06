/* eslint-disable max-len */

import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {crc32} from "node:zlib";
import {PDFDocument} from "pdf-lib";
import sharp from "sharp";
import {APPROVAL_ASSETS_COLLECTION, createApprovalsMediaService} from "./media.js";
import {createApprovalsService} from "./service.js";
import {memoryStore} from "./testing/memory-store.js";

const OWNER = {uid: "owner", email: "owner@example.org", canCreate: true};
const ADMIN = {uid: "admin", email: "admin@example.org", canCreate: true, isAdmin: true};
const GUEST = {uid: "guest", email: "guest@example.org", guest: true};
const PACKAGE = "creative-review";
const MIME = "video/mp4";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const JOB = "projects/project/locations/us-central1/jobs/12345";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAAECAIAAAArjXluAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEElEQVR4nGOoZagFIgZsFABtfAfR2ZJT2QAAAABJRU5ErkJggg==", "base64");

function atom(type, ...parts) {
  const body = Buffer.concat(parts);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(header.length + body.length);
  header.write(type, 4, 4, "latin1");
  return Buffer.concat([header, body]);
}

function video({duration = 10, width = 1920, height = 1080, portrait = false, audio = false,
  codec = "avc1", brand = "isom", movieAtEnd = false, payloadBytes = 8} = {}) {
  const period = 100;
  const clock = 3000;
  const samples = Math.round(duration * 30);
  const ticks = samples * period;
  function timeHeader() {
    const header = Buffer.alloc(20);
    header.writeUInt32BE(clock, 12);
    header.writeUInt32BE(ticks, 16);
    return header;
  }
  function track(handler, description) {
    const hdlr = Buffer.alloc(12);
    hdlr.write(handler, 8, 4);
    const matrix = Buffer.alloc(84);
    matrix.writeInt32BE(65536, portrait ? 44 : 40);
    matrix.writeUInt32BE(width * 65536, 76);
    matrix.writeUInt32BE(height * 65536, 80);
    const stts = Buffer.alloc(16);
    stts.writeUInt32BE(1, 4);
    stts.writeUInt32BE(samples, 8);
    stts.writeUInt32BE(period, 12);
    return atom("trak", atom("tkhd", matrix), atom("mdia", atom("hdlr", hdlr), atom("mdhd", timeHeader()),
        atom("minf", atom("stbl", atom("stsd", Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), description), atom("stts", stts)))));
  }
  const vs = Buffer.alloc(78);
  vs.writeUInt16BE(width, 24);
  vs.writeUInt16BE(height, 26);
  const tracks = [track("vide", atom(codec, vs, atom("avcC", Buffer.from([1, 100, 0, 40]))))];
  if (audio) {
    const config = Buffer.from([5, 2, 0x12, 0x10]);
    const decoder = Buffer.concat([Buffer.from([4, 13 + config.length, 0x40]), Buffer.alloc(12), config]);
    const esds = atom("esds", Buffer.alloc(4), Buffer.from([3, 3 + decoder.length, 0, 1, 0]), decoder);
    tracks.push(track("soun", atom("mp4a", Buffer.alloc(28), esds)));
  }
  const movie = atom("moov", atom("mvhd", timeHeader()), ...tracks);
  const data = atom("mdat", Buffer.alloc(payloadBytes));
  return Buffer.concat([atom("ftyp", Buffer.from(brand, "latin1"), Buffer.alloc(4)),
    ...(movieAtEnd ? [data, movie] : [movie, data])]);
}

function memoryBucket() {
  const files = new Map();
  let generation = 0;
  let onDelete = async () => {};
  const requestedReads = [];
  function missing(code) {
    return Object.assign(new Error("Storage object unavailable"), {code});
  }
  return {
    name: "private-bucket",
    files,
    requestedReads,
    onDelete(handler) {
      onDelete = handler;
    },
    put(path, bytes, contentType, token = "") {
      files.set(path, {bytes, metadata: {generation: String(++generation), metageneration: "1",
        contentType, size: String(bytes.length), metadata: token ? {firebaseStorageDownloadTokens: token} : {}}});
    },
    file(path, options) {
      const get = () => {
        const file = files.get(path);
        if (!file || (options?.generation && options.generation !== file.metadata.generation)) throw missing(404);
        return file;
      };
      return {
        name: path,
        async getMetadata() {
          return [structuredClone(get().metadata)];
        },
        async setMetadata(metadata, preconditions) {
          const file = get();
          if (preconditions?.ifMetagenerationMatch !== file.metadata.metageneration) throw missing(412);
          const nextMetadata = {...file.metadata.metadata, ...metadata.metadata};
          for (const key of Object.keys(nextMetadata)) if (nextMetadata[key] === null) delete nextMetadata[key];
          file.metadata = {...file.metadata, ...metadata, metadata: nextMetadata,
            metageneration: String(Number(file.metadata.metageneration) + 1)};
        },
        async download({start, end} = {}) {
          requestedReads.push({path, start, end});
          return [get().bytes.subarray(start || 0, end === undefined ? undefined : end + 1)];
        },
        async delete() {
          await onDelete(path);
          get();
          files.delete(path);
        },
        async copy(destination, options) {
          if (options.preconditionOpts.ifGenerationMatch === 0 && files.has(destination)) throw missing(412);
          const file = get();
          const token = options.metadata.firebaseStorageDownloadTokens;
          assert.equal(token, null);
          generation++;
          files.set(destination, {bytes: file.bytes, metadata: {...file.metadata, metadata: {},
            contentType: options.contentType, generation: String(generation)}});
        },
      };
    },
  };
}

async function setup(fetch) {
  let currentTime = 1760000000000;
  const firestore = memoryStore();
  const bucket = memoryBucket();
  const calls = [];
  const resumed = [];
  const signed = [];
  const now = () => currentTime;
  const pkg = firestore.collection("centralApprovalPackages").doc(PACKAGE);
  await pkg.set({id: PACKAGE, ownerUid: OWNER.uid, ownerEmail: OWNER.email, title: "Creative Review",
    status: "draft", participantEmails: [GUEST.email], revision: 0, purgeAfterMs: null});
  const media = createApprovalsMediaService({
    firestore, bucket, now, projectId: "project", getAccessToken: async () => "access-token",
    fetch: async (url, options) => {
      calls.push({url, options});
      assert.equal(options.headers.Authorization, "Bearer access-token");
      const result = await fetch?.(url, options);
      if (!result) throw new Error("Unexpected Cloud Transcoder request");
      return {ok: true, json: async () => result};
    },
    getSignedReadUrl: async (file, {expires, generation}) => {
      signed.push({path: file.name, expires, generation});
      return `https://signed.example/${generation}`;
    },
    resumePending: async (id) => resumed.push(id),
  });
  async function upload(bytes, contentType = MIME, overrides = {}) {
    const command = {packageId: PACKAGE, actionId: randomUUID(), fileName: "Review item", contentType, size: bytes.length};
    const upload = await media.createUpload(OWNER, {...command, ...overrides});
    bucket.put(upload.storagePath, bytes, contentType, "original-upload-token");
    return {...upload, packageId: PACKAGE, actionId: randomUUID()};
  }
  function asset(upload) {
    return firestore.collection(APPROVAL_ASSETS_COLLECTION).doc(upload.assetId).get().then((snapshot) => snapshot.data());
  }
  return {media, firestore, bucket, pkg, now, calls, signed, resumed, upload, asset,
    advance(ms) {
      currentTime += ms;
    }};
}

test("upload grants are scoped to current package managers and idempotent inputs", async () => {
  const {media, now, asset} = await setup();
  const command = {packageId: PACKAGE, actionId: randomUUID(), fileName: "Creative.pdf",
    contentType: "application/pdf", size: 2048};
  await assert.rejects(media.createUpload(GUEST, command), {code: "forbidden"});
  await assert.rejects(media.createUpload({...OWNER, canCreate: false}, command), {code: "forbidden"});
  const first = await media.createUpload(OWNER, command);
  assert.deepEqual(await media.createUpload(OWNER, command), first);
  await assert.rejects(media.createUpload(OWNER, {...command, size: 2049}), {code: "action_conflict"});
  await assert.rejects(media.createUpload(ADMIN, {...command, size: 26 * 1024 * 1024}), {code: "invalid_media_size"});
  assert.match(first.storagePath, /^approval-assets\/creative-review\/[0-9a-f]{40}\/source\.pdf$/);
  const record = await asset(first);
  assert.equal(record.uploadExpiresAtMs, now() + DAY);
  assert.equal(record.uploaderUid, OWNER.uid);
  assert.equal(record.maxBytes, 25 * 1024 * 1024);
});

test("media completion independently verifies actual bytes and derives PDF page bounds", async () => {
  const {media, bucket, upload, asset} = await setup();
  const document = await PDFDocument.create();
  document.addPage();
  document.addPage();
  const request = await upload(Buffer.from(await document.save()), "application/pdf");
  const complete = await media.completeUpload(OWNER, {...request, metadata: {pageCount: 50}});
  assert.equal(complete.asset.pageCount, 2);
  assert.equal(complete.asset.status, "ready");
  assert.match(complete.asset.url, /^https:\/\/signed.example\//);
  assert.equal(bucket.files.get(request.storagePath).metadata.metadata.firebaseStorageDownloadTokens, undefined);
  assert.equal(bucket.files.get(request.storagePath).metadata.cacheControl, "private, no-store");
  assert.equal("storagePath" in complete.asset, false);
  const fake = await upload(Buffer.from("malformed"), "image/png");
  await assert.rejects(media.completeUpload(OWNER, fake), {code: "invalid_media"});
  assert.equal((await asset(fake)).status, "failed");
  assert.equal(bucket.files.get(fake.storagePath).metadata.metadata.firebaseStorageDownloadTokens, undefined);
  const wrongSize = await upload(Buffer.from("different size"), "image/png", {size: 500});
  await assert.rejects(media.completeUpload(OWNER, wrongSize), {code: "invalid_media"});
  const tooLong = await upload(video({duration: 1201, movieAtEnd: true}));
  await assert.rejects(media.completeUpload(OWNER, {...tooLong, metadata: {duration: 30}}), /20 minutes/);
});

test("PNG uploads must decode their pixel data and stay within pixel and dimension bounds", async () => {
  const {media, upload, asset} = await setup();
  const headerOnly = Buffer.concat([PNG.subarray(0, 33), PNG.subarray(-12)]);
  const oversizedHeader = Buffer.from(headerOnly);
  oversizedHeader.writeUInt32BE(1_000_000, 16);
  oversizedHeader.writeUInt32BE(1_000_000, 20);
  oversizedHeader.writeUInt32BE(crc32(oversizedHeader.subarray(12, 29)), 29);
  const corrupted = Buffer.from(PNG);
  const tag = corrupted.indexOf("IDAT");
  const chunkEnd = tag + 4 + corrupted.readUInt32BE(tag - 4);
  corrupted[tag + 4] ^= 0xff;
  corrupted.writeUInt32BE(crc32(corrupted.subarray(tag, chunkEnd)), chunkEnd);
  assert.equal((await sharp(corrupted).metadata()).width, 2);
  for (const bytes of [headerOnly, oversizedHeader, corrupted]) {
    const request = await upload(bytes, "image/png");
    await assert.rejects(media.completeUpload(OWNER, request), {code: "invalid_media"});
    assert.equal((await asset(request)).status, "failed");
  }

  const tooWide = await sharp({create: {width: 16_385, height: 1, channels: 3, background: "red"}}).png().toBuffer();
  const request = await upload(tooWide, "image/png");
  await assert.rejects(media.completeUpload(OWNER, request), /16,384 pixels/);
});

test("uploads accept decoded still JPEG, PNG and WebP and report EXIF-oriented dimensions", async () => {
  const {media, upload} = await setup();
  const jpeg = await sharp(PNG).jpeg().withMetadata({orientation: 6}).toBuffer();
  const webp = await sharp(PNG).webp().toBuffer();
  for (const [bytes, type, width, height] of [
    [jpeg, "image/jpeg", 4, 2],
    [PNG, "image/png", 2, 4],
    [webp, "image/webp", 2, 4],
  ]) {
    const request = await upload(bytes, type);
    const {asset} = await media.completeUpload(OWNER, request);
    assert.deepEqual([asset.status, asset.contentType, asset.width, asset.height], ["ready", type, width, height]);
  }
  await assert.rejects(media.completeUpload(OWNER, await upload(jpeg, "image/webp")), {code: "invalid_media"});
});

test("image uploads reject animated PNG and WebP containers", async () => {
  const {media, upload} = await setup();
  const animationControl = Buffer.alloc(20);
  animationControl.writeUInt32BE(8);
  animationControl.write("acTL", 4);
  animationControl.writeUInt32BE(2, 8);
  animationControl.writeUInt32BE(crc32(animationControl.subarray(4, 16)), 16);
  const apng = Buffer.concat([PNG.subarray(0, 33), animationControl, PNG.subarray(33)]);
  const secondFrame = await sharp(PNG).negate().png().toBuffer();
  const animatedWebp = await sharp([PNG, secondFrame], {join: {animated: true}}).webp({delay: [100, 100]}).toBuffer();
  assert.equal((await sharp(animatedWebp).metadata()).pages, 2);
  await assert.rejects(media.completeUpload(OWNER, await upload(apng, "image/png")), /still image/);
  await assert.rejects(media.completeUpload(OWNER, await upload(animatedWebp, "image/webp")), /still image/);
});

test("guest playback is scoped to this package, a currently assigned item, and that sent version", async () => {
  const {media, pkg, upload, now, signed, advance} = await setup();
  const delivered = await upload(PNG, "image/png");
  const draft = await upload(PNG, "image/png");
  await media.completeUpload(OWNER, delivered);
  await media.completeUpload(OWNER, draft);
  const item = pkg.collection("items").doc("image");
  await item.set({reviewers: [{email: GUEST.email}]});
  await item.collection("versions").doc("1").set({sentAtMs: now(), reviewers: [{email: GUEST.email}], assetIds: [delivered.assetId]});
  await item.collection("versions").doc("2").set({sentAtMs: null, reviewers: [{email: GUEST.email}], assetIds: [draft.assetId]});
  await pkg.update({status: "approved", purgeAfterMs: now() + MINUTE});
  const [view] = await media.resolveAssets(GUEST, PACKAGE, [delivered.assetId]);
  assert.equal(view.width, 2);
  assert.equal(view.height, 4);
  assert.ok(view.url);
  assert.equal(signed.at(-1).expires, now() + MINUTE);
  const signedBefore = signed.length;
  await assert.rejects(media.resolveAssets({...GUEST, guestPackageId: "another-package"}, PACKAGE, [delivered.assetId]), {code: "forbidden"});
  assert.equal(signed.length, signedBefore);
  assert.ok((await media.resolveAssets({...GUEST, guestPackageId: PACKAGE}, PACKAGE, [delivered.assetId]))[0].url);
  await assert.rejects(media.resolveAssets(GUEST, PACKAGE, [draft.assetId]), {code: "forbidden"});
  await item.update({reviewers: [{email: "someone@example.org"}]});
  await assert.rejects(media.resolveAssets(GUEST, PACKAGE, [delivered.assetId]), {code: "forbidden"});
  await item.update({reviewers: [{email: GUEST.email}]});
  advance(MINUTE);
  await assert.rejects(media.resolveAssets(GUEST, PACKAGE, [delivered.assetId]), {code: "forbidden"});
  assert.equal((await media.resolveAssets(ADMIN, PACKAGE, [delivered.assetId]))[0].status, "ready");
});

test("silent rotated MOV queues one job across workers, validates MP4, deletes source, and resumes sends", async () => {
  const requestJob = async (_url, options) => ({name: JOB, state: options.method === "POST" ? "PENDING" : "SUCCEEDED"});
  const {media, calls, advance, bucket, upload, resumed, asset} = await setup(requestJob);
  const request = await upload(video({width: 3840, height: 2160, portrait: true, brand: "qt  ", movieAtEnd: true}), "video/quicktime");
  const complete = await media.completeUpload(OWNER, {...request, metadata: {duration: 90, width: 1}});
  assert.deepEqual([complete.asset.status, complete.asset.duration, complete.asset.width, complete.asset.height], ["processing", 10, 2160, 3840]);
  assert.equal(complete.asset.url, "");
  await Promise.all([media.processPending(), media.processPending()]);
  assert.equal(calls.length, 1);
  const job = JSON.parse(calls[0].options.body);
  assert.equal(job.config.elementaryStreams.length, 1);
  assert.equal(job.config.elementaryStreams[0].videoStream.h264.heightPixels, 1080);
  assert.deepEqual(job.config.muxStreams[0].elementaryStreams, ["video"]);
  assert.ok(job.outputUri.endsWith("/review-1/"));
  assert.ok(bucket.files.has(request.storagePath));
  bucket.put(`${job.outputUri.split("private-bucket/")[1]}review.mp4`, video({width: 1080, height: 1920}), MIME);
  advance(MINUTE);
  await media.processPending();
  assert.equal((await asset(request)).status, "ready");
  assert.equal(bucket.files.has(request.storagePath), false);
  assert.deepEqual(resumed, [PACKAGE]);
  const [view] = await media.resolveAssets(OWNER, PACKAGE, [request.assetId]);
  assert.equal(view.contentType, MIME);
  assert.deepEqual([view.width, view.height], [1080, 1920]);
  assert.match(view.url, /^https:\/\/signed.example\//);
  assert.ok(bucket.requestedReads.every((entry) => entry.end !== undefined));
});

test("uncertain job submissions reconcile the existing job before polling", async () => {
  let jobRequest;
  const {media, calls, advance, upload, asset} = await setup(async (url, options) => {
    if (options.method === "POST") {
      jobRequest = JSON.parse(options.body);
      throw new Error("connection closed after job accepted");
    }
    if (url.includes("?")) return {jobs: [{name: JOB, labels: jobRequest.labels}]};
    return {name: JOB, state: "RUNNING"};
  });
  const request = await upload(video({audio: true, codec: "hvc1"}));
  await media.completeUpload(OWNER, request);
  await media.processPending();
  advance(MINUTE);
  await media.processPending();
  advance(MINUTE);
  await media.processPending();
  assert.equal(calls.filter((call) => call.options.method === "POST").length, 1);
  assert.equal((await asset(request)).jobName, JOB);
  assert.equal(jobRequest.config.elementaryStreams[1].audioStream.codec, "aac");
  assert.match(calls[1].url, /filter=.*inputUri/);
});

test("bad review output preserves the source and a verified retry restarts under a new path", async () => {
  const {media, calls, advance, bucket, upload, asset} = await setup(async (_url, options) =>
    ({name: JOB, state: options.method === "POST" ? "PENDING" : "SUCCEEDED"}));
  const request = await upload(video({audio: true, codec: "hvc1"}));
  await media.completeUpload(OWNER, request);
  await media.processPending();
  const wrongReview = request.storagePath.replace("source.mp4", "review-1/review.mp4");
  bucket.put(wrongReview, video({audio: false}), MIME);
  advance(MINUTE);
  await media.processPending();
  assert.equal((await asset(request)).status, "failed");
  assert.ok(bucket.files.has(request.storagePath));
  await assert.rejects(media.retryAsset(GUEST, request), {code: "forbidden"});
  await media.retryAsset(OWNER, request);
  await media.retryAsset(OWNER, request);
  await media.processPending();
  const latest = JSON.parse(calls.at(-1).options.body);
  assert.ok(latest.outputUri.endsWith("/review-2/"));
  const correctReview = wrongReview.replace("review-1", "review-2");
  bucket.put(correctReview, video({audio: true}), MIME);
  advance(MINUTE);
  await media.processPending();
  assert.equal((await asset(request)).status, "ready");
  assert.equal(bucket.files.has(request.storagePath), false);
  assert.equal(bucket.files.has(wrongReview), false);
  assert.ok(bucket.files.has(correctReview));
});

test("under-five-second browser-compatible MP4 takes a validated copy path", async () => {
  const {media, calls, bucket, upload, asset} = await setup();
  const short = await upload(video({duration: 2, audio: true}));
  await media.completeUpload(OWNER, short);
  await media.processPending();
  const ready = await asset(short);
  assert.equal(ready.status, "ready");
  assert.ok(bucket.files.has(ready.outputPath));
  assert.equal(bucket.files.has(short.storagePath), false);
  assert.equal(calls.length, 0);
  const unsupported = await upload(video({duration: 2, codec: "hvc1"}));
  await assert.rejects(media.completeUpload(OWNER, unsupported), /under 5 seconds/);
});

test("efficient browser-compatible MP4 is copied without encoding and large sources transcode", async () => {
  const {media, calls, bucket, upload, asset} = await setup(async () => ({name: JOB, state: "PENDING"}));
  const efficient = await upload(video({duration: 10, audio: true, payloadBytes: 1000000}));
  const large = await upload(video({duration: 10, audio: true, payloadBytes: 6000000}));
  await media.completeUpload(OWNER, efficient);
  await media.completeUpload(OWNER, large);
  await media.processPending();
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].options.body).inputUri, `gs://${bucket.name}/${large.storagePath}`);
  const copied = await asset(efficient);
  assert.equal(copied.status, "ready");
  assert.equal(bucket.files.has(efficient.storagePath), false);
  assert.equal(bucket.files.get(copied.outputPath).bytes.length, copied.size);
  assert.equal((await asset(large)).status, "processing");
});

test("review cleanup checks closure and holds the package lock until its deletion commits", async () => {
  const {media, firestore, pkg, now, bucket, upload, asset, advance} = await setup();
  const request = await upload(video({duration: 2}));
  await media.completeUpload(OWNER, request);
  await media.processPending();
  const {outputPath} = await asset(request);
  const firstDue = now() + MINUTE;
  // A stale job must not delete after a reopen has reset the package state.
  await pkg.update({status: "draft", purgeAfterMs: null, mediaCleanupDueAtMs: firstDue});
  advance(MINUTE);
  await media.cleanup();
  assert.ok(bucket.files.has(outputPath));
  await pkg.update({status: "approved", purgeAfterMs: firstDue, mediaCleanupDueAtMs: firstDue});
  let deletionStarting;
  let allowDeletion;
  const started = new Promise((resolve) => {
    deletionStarting = resolve;
  });
  const released = new Promise((resolve) => {
    allowDeletion = resolve;
  });
  bucket.onDelete(async (path) => {
    if (path === outputPath) {
      deletionStarting();
      await released;
    }
  });
  const cleanup = media.cleanup();
  await started;
  const workflow = createApprovalsService({firestore, now, resolveAssets: media.resolveAssets});
  const reopen = {action: "reopenPackage", packageId: PACKAGE, actionId: randomUUID()};
  await assert.rejects(workflow.execute(OWNER, reopen), {code: "media_cleanup_running"});
  const [duringDelete] = await media.resolveAssets(OWNER, PACKAGE, [request.assetId]);
  assert.equal(duringDelete.url, "");
  allowDeletion();
  await cleanup;
  assert.equal(bucket.files.has(outputPath), false);
  assert.equal((await asset(request)).status, "deleted");
  assert.equal((await workflow.execute(OWNER, reopen)).package.purgeAfterMs, null);
});

test("cleanup expires abandoned uploads and failed sources without deleting finalized non-video files", async () => {
  const {media, upload, advance, bucket, asset} = await setup();
  const pending = await upload(Buffer.from("abandoned"), "image/png");
  const rejected = await upload(Buffer.from("wrong format"), "image/png");
  const ready = await upload(PNG, "image/png");
  await assert.rejects(media.completeUpload(OWNER, rejected), {code: "invalid_media"});
  await media.completeUpload(OWNER, ready);
  advance(8 * DAY);
  await media.cleanup();
  assert.equal(bucket.files.has(pending.storagePath), false);
  assert.equal(bucket.files.has(rejected.storagePath), false);
  assert.ok(bucket.files.has(ready.storagePath));
  assert.equal((await asset(pending)).status, "deleted");
  assert.equal((await asset(rejected)).status, "failed");
  await assert.rejects(media.retryAsset(OWNER, rejected), {code: "asset_not_retryable"});
});

test("upload reservations are atomic, minimal, retryable, and hydrate legacy grants without extending expiry", async () => {
  const f = await setup();
  const command = {packageId: PACKAGE, actionId: randomUUID(), fileName: "Image.png", contentType: "image/png", size: PNG.length};
  const [first, retry] = await Promise.all([f.media.createUpload(OWNER, command), f.media.createUpload(OWNER, command)]);
  assert.deepEqual(first, retry);
  const record = await f.asset(first);
  const expected = {packageId: PACKAGE, uploaderUid: OWNER.uid, storagePath: first.storagePath, status: "uploading",
    size: PNG.length, maxBytes: record.maxBytes, contentType: "image/png", uploadExpiresAtMs: record.uploadExpiresAtMs};
  assert.deepEqual((await f.pkg.get()).data().uploadReservations, {[first.assetId]: expected});
  assert.equal((await f.pkg.get()).data().revision, 0);
  await f.pkg.update({uploadReservations: {}});
  f.advance(MINUTE);
  assert.deepEqual(await f.media.createUpload(OWNER, command), first);
  assert.deepEqual((await f.pkg.get()).data().uploadReservations, {[first.assetId]: expected});
  const second = {...command, actionId: randomUUID()};
  const third = {...command, actionId: randomUUID()};
  const uploads = await Promise.all([f.media.createUpload(OWNER, second), f.media.createUpload(OWNER, third)]);
  const reservations = (await f.pkg.get()).data().uploadReservations;
  assert.equal(Object.keys(reservations).length, 3);
  for (const entry of uploads) assert.equal(reservations[entry.assetId].storagePath, entry.storagePath);
  assert.equal((await f.pkg.get()).data().ownerUid, OWNER.uid);
});

test("upload retries cannot resurrect expired, completed, rejected or deleted grants", async () => {
  for (const state of ["expired", "ready", "processing", "failed", "deleted", "rejected"]) {
    const f = await setup();
    const command = {packageId: PACKAGE, actionId: randomUUID(), fileName: "Image.png", contentType: "image/png", size: PNG.length};
    const upload = await f.media.createUpload(OWNER, command);
    await f.pkg.update({uploadReservations: {}});
    const ref = f.firestore.collection(APPROVAL_ASSETS_COLLECTION).doc(upload.assetId);
    if (state === "expired") f.advance(DAY);
    else await ref.update(state === "rejected" ? {rejected: true} : {status: state});
    await assert.rejects(f.media.createUpload(OWNER, command), {code: state === "expired" ? "upload_expired" : "upload_not_pending"});
    assert.deepEqual((await f.pkg.get()).data().uploadReservations, {});
  }
});

test("pending upload cap prunes expired entries and allows an existing reservation retry at capacity", async () => {
  const f = await setup();
  const command = {packageId: PACKAGE, actionId: randomUUID(), fileName: "Image.png", contentType: "image/png", size: PNG.length};
  const first = await f.media.createUpload(OWNER, command);
  const original = (await f.pkg.get()).data().uploadReservations;
  const reservations = {...original};
  for (let n = 0; n < 99; n++) reservations[`other-${n}`] = {...original[first.assetId]};
  await f.pkg.update({uploadReservations: reservations});
  assert.deepEqual(await f.media.createUpload(OWNER, command), first);
  const next = {...command, actionId: randomUUID()};
  const before = (await f.firestore.collection(APPROVAL_ASSETS_COLLECTION).get()).size;
  await assert.rejects(f.media.createUpload(OWNER, next), {code: "too_many_pending_uploads"});
  assert.equal((await f.firestore.collection(APPROVAL_ASSETS_COLLECTION).get()).size, before);
  reservations["other-0"].uploadExpiresAtMs = f.now();
  await f.pkg.update({uploadReservations: reservations});
  const accepted = await f.media.createUpload(OWNER, next);
  const result = (await f.pkg.get()).data().uploadReservations;
  assert.equal(Object.keys(result).length, 100);
  assert.equal(result["other-0"], undefined);
  assert.equal(result[accepted.assetId].storagePath, accepted.storagePath);
});

test("completion and rejection remove only their pending authorization while preserving other uploads", async () => {
  const f = await setup();
  const ready = await f.upload(PNG, "image/png");
  const rejected = await f.upload(Buffer.from("invalid image"), "image/png");
  const pending = await f.upload(PNG, "image/png");
  await Promise.all([
    f.media.completeUpload(OWNER, ready),
    assert.rejects(f.media.completeUpload(OWNER, rejected), {code: "invalid_media"}),
  ]);
  const pkg = (await f.pkg.get()).data();
  assert.deepEqual(Object.keys(pkg.uploadReservations), [pending.assetId]);
  assert.equal(pkg.revision, 2);
  assert.equal((await f.asset(ready)).status, "ready");
  assert.equal((await f.asset(rejected)).rejected, true);
});

test("expired upload cleanup removes reservation atomically before source deletion", async () => {
  const f = await setup();
  const expired = await f.upload(PNG, "image/png");
  f.advance(DAY - MINUTE);
  const live = await f.upload(PNG, "image/png");
  f.advance(MINUTE);
  f.bucket.onDelete(async (path) => {
    if (path !== expired.storagePath) return;
    assert.equal((await f.asset(expired)).status, "deleted");
    assert.deepEqual(Object.keys((await f.pkg.get()).data().uploadReservations), [live.assetId]);
  });
  await f.media.cleanup();
  assert.equal(f.bucket.files.has(expired.storagePath), false);
  assert.deepEqual(Object.keys((await f.pkg.get()).data().uploadReservations), [live.assetId]);
  assert.equal((await f.pkg.get()).data().revision, 1);
});

test("concurrent issuance cannot overfill the pending reservation cap", async () => {
  const f = await setup();
  const command = {packageId: PACKAGE, actionId: randomUUID(), fileName: "Image.png", contentType: "image/png", size: PNG.length};
  const first = await f.media.createUpload(OWNER, command);
  const reservations = (await f.pkg.get()).data().uploadReservations;
  for (let n = 0; n < 98; n++) reservations[`other-${n}`] = {...reservations[first.assetId]};
  await f.pkg.update({uploadReservations: reservations});
  const outcomes = await Promise.allSettled([
    f.media.createUpload(OWNER, {...command, actionId: randomUUID()}),
    f.media.createUpload(OWNER, {...command, actionId: randomUUID()}),
  ]);
  assert.equal(outcomes.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(outcomes.find((result) => result.status === "rejected").reason.code, "too_many_pending_uploads");
  assert.equal(Object.keys((await f.pkg.get()).data().uploadReservations).length, 100);
  assert.equal((await f.firestore.collection(APPROVAL_ASSETS_COLLECTION).get()).size, 2);
});
