/* eslint-disable max-len */

const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const MAX_VIDEO_DURATION = 20 * 60;
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_IMAGE_DIMENSION = 16_384;
const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const JPEG_SIGNATURE = Buffer.from("ffd8ff", "hex");
const IMAGE_FORMATS = {"image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp"};
const PNG_ANIMATION_CHUNKS = new Set(["acTL", "fcTL", "fdAT"]);
const MP4_BRANDS = new Set([
  "isom", "iso2", "iso3", "iso4", "iso5", "iso6", "iso7", "iso8", "iso9",
  "mp41", "mp42", "avc1", "dash", "M4V ", "MSNV", "cmfc", "cmfs",
]);

export class MediaValidationError extends Error {}

function requireMedia(condition, message = "The file does not match its declared format.") {
  if (!condition) throw new MediaValidationError(message);
}

export function isVideo(contentType) {
  return contentType.startsWith("video/");
}

async function readBytes(file, start, length) {
  const [bytes] = await file.download({
    start,
    end: start + length - 1,
    validation: false,
    decompress: false,
  });
  requireMedia(bytes.length === length, "The file is incomplete.");
  return bytes;
}

function readBoxHeader(bytes, offset, remaining) {
  requireMedia(bytes.length >= offset + 8);
  const declaredSize = bytes.readUInt32BE(offset);
  const type = bytes.toString("latin1", offset + 4, offset + 8);
  let headerSize = 8;
  let size = declaredSize || remaining;
  if (declaredSize === 1) {
    requireMedia(bytes.length >= offset + 16);
    size = Number(bytes.readBigUInt64BE(offset + 8));
    headerSize = 16;
  }
  requireMedia(Number.isSafeInteger(size) && size >= headerSize && size <= remaining);
  return {type, size, headerSize};
}

function* boxes(bytes, start = 0) {
  for (let offset = start; offset < bytes.length;) {
    const {size, type, headerSize} = readBoxHeader(bytes, offset, bytes.length - offset);
    yield {type, bytes: bytes.subarray(offset + headerSize, offset + size)};
    offset += size;
  }
}

function box(bytes, type) {
  for (const child of boxes(bytes)) {
    if (child.type === type) return child.bytes;
  }
  return Buffer.alloc(0);
}

function readTime(header) {
  requireMedia(header.length >= 20 && (header[0] === 0 || header[0] === 1));
  const large = header[0] === 1;
  requireMedia(!large || header.length >= 32);
  const timescale = header.readUInt32BE(large ? 20 : 12);
  const duration = large ? Number(header.readBigUInt64BE(24)) : header.readUInt32BE(16);
  requireMedia(timescale > 0 && Number.isSafeInteger(duration));
  return {timescale, duration: duration / timescale};
}

function readSampleTiming(table, timescale) {
  requireMedia(table.length >= 8);
  const count = table.readUInt32BE(4);
  requireMedia(count > 0 && count <= (table.length - 8) / 8);
  let samples = 0;
  let ticks = 0;
  let shortestDelta = Infinity;
  for (let offset = 8; offset < 8 + count * 8; offset += 8) {
    const sampleCount = table.readUInt32BE(offset);
    const delta = table.readUInt32BE(offset + 4);
    samples += sampleCount;
    ticks += sampleCount * delta;
    if (sampleCount && delta) shortestDelta = Math.min(shortestDelta, delta);
  }
  requireMedia(samples > 0 && ticks > 0 && Number.isSafeInteger(ticks));
  return {duration: ticks / timescale, frameRate: timescale / shortestDelta};
}

function readVideoTrack(trackHeader, description) {
  requireMedia(trackHeader[0] === 0 || trackHeader[0] === 1);
  const matrixStart = trackHeader[0] === 1 ? 52 : 40;
  requireMedia(trackHeader.length >= matrixStart + 44 && description.bytes.length >= 78);
  const codecWidth = description.bytes.readUInt16BE(24);
  const codecHeight = description.bytes.readUInt16BE(26);
  const displayWidth = trackHeader.readUInt32BE(matrixStart + 36) / 65536 || codecWidth;
  const displayHeight = trackHeader.readUInt32BE(matrixStart + 40) / 65536 || codecHeight;
  const rotated = Math.abs(trackHeader.readInt32BE(matrixStart + 4)) >
    Math.abs(trackHeader.readInt32BE(matrixStart));
  requireMedia(displayWidth > 0 && displayHeight > 0 && codecWidth > 0 && codecHeight > 0);
  const avcConfig = box(description.bytes.subarray(78), "avcC");
  return {
    width: Math.round(rotated ? displayHeight : displayWidth),
    height: Math.round(rotated ? displayWidth : displayHeight),
    displayWidth,
    displayHeight,
    codecWidth,
    codecHeight,
    codec: description.type,
    browserAvc: ["avc1", "avc3"].includes(description.type) && avcConfig[0] === 1 &&
      [66, 77, 88, 100].includes(avcConfig[1]),
  };
}

function readDescriptor(bytes, offset) {
  if (offset + 2 > bytes.length) return null;
  const tag = bytes[offset++];
  let size = 0;
  for (let i = 0; i < 4 && offset < bytes.length; i++) {
    const part = bytes[offset++];
    size = size * 128 + (part & 0x7f);
    if (!(part & 0x80)) {
      return offset + size <= bytes.length ? {tag, bytes: bytes.subarray(offset, offset + size)} : null;
    }
  }
  return null;
}

function audioCodecFor(description) {
  if (description.type !== "mp4a" || description.bytes.length < 28) return description.type;
  const version = description.bytes.readUInt16BE(8);
  const childOffset = version === 1 ? 44 : version === 2 ? 64 : 28;
  const extensions = description.bytes.subarray(childOffset);
  const directDescriptor = box(extensions, "esds");
  const esds = directDescriptor.length ? directDescriptor : box(box(extensions, "wave"), "esds");
  const descriptor = readDescriptor(esds, 4);
  if (descriptor?.tag !== 3 || descriptor.bytes.length < 3) return description.type;
  const flags = descriptor.bytes[2];
  let index = 3;
  if (flags & 0x80) index += 2;
  if (flags & 0x40) index += 1 + descriptor.bytes[index];
  if (flags & 0x20) index += 2;
  const decoder = readDescriptor(descriptor.bytes, index);
  if (decoder?.tag !== 4 || decoder.bytes.length < 13) return description.type;
  const objectType = decoder.bytes[0];
  if ([0x66, 0x67, 0x68].includes(objectType)) return "aac";
  const config = readDescriptor(decoder.bytes, 13);
  return objectType === 0x40 && config?.tag === 5 && [1, 2, 3, 4, 5, 29].includes(config.bytes[0] >> 3) ?
    "aac" : description.type;
}

function readMovie(movie, allowance) {
  const {duration} = readTime(box(movie, "mvhd"));
  let longestTrack = duration;
  let video;
  let audioCodec = "";
  let audioTracks = 0;
  let videoTracks = 0;
  for (const {type, bytes: track} of boxes(movie)) {
    if (type !== "trak") continue;
    const media = box(track, "mdia");
    const handler = box(media, "hdlr").toString("latin1", 8, 12);
    if (handler !== "vide" && handler !== "soun") continue;
    const timing = readTime(box(media, "mdhd"));
    const table = box(box(media, "minf"), "stbl");
    const description = boxes(box(table, "stsd"), 8).next().value;
    requireMedia(description);
    const sampleTiming = readSampleTiming(box(table, "stts"), timing.timescale);
    longestTrack = Math.max(longestTrack, timing.duration, sampleTiming.duration);
    if (handler === "soun") {
      audioTracks++;
      audioCodec ||= audioCodecFor(description);
      continue;
    }
    videoTracks++;
    if (!video) video = {...readVideoTrack(box(track, "tkhd"), description), frameRate: sampleTiming.frameRate};
  }
  requireMedia(video && duration > 0, "MP4/MOV uploads must contain a playable video track.");
  requireMedia(longestTrack <= MAX_VIDEO_DURATION + allowance + 0.1 && duration <= MAX_VIDEO_DURATION + allowance,
      "Video uploads must be 20 minutes or shorter.");
  return {...video, duration, audioCodec, audioTracks, videoTracks};
}

async function inspectVideo(file, size, {durationAllowance, requireMp4}) {
  let movie;
  let format;
  let hasMediaData = false;
  let boxCount = 0;
  for (let offset = 0; offset < size;) {
    requireMedia(++boxCount <= 256, "The video container could not be read.");
    const header = await readBytes(file, offset, Math.min(16, size - offset));
    const {size: boxSize, type, headerSize} = readBoxHeader(header, 0, size - offset);
    if (type === "ftyp") {
      requireMedia(!format && boxSize <= 1024 && boxSize >= headerSize + 8);
      const bytes = await readBytes(file, offset + headerSize, boxSize - headerSize);
      const major = bytes.toString("latin1", 0, 4);
      if (major === "qt  ") format = "video/quicktime";
      else if (MP4_BRANDS.has(major)) format = "video/mp4";
      else throw new MediaValidationError("Upload an MP4 or QuickTime MOV video.");
    }
    if (type === "moov") {
      requireMedia(!movie && boxSize <= MAX_METADATA_BYTES && boxSize > headerSize,
          "The video has an unsupported metadata layout.");
      movie = await readBytes(file, offset + headerSize, boxSize - headerSize);
    }
    if (type === "mdat" && boxSize > headerSize) hasMediaData = true;
    offset += boxSize;
  }
  const containerType = format || "video/quicktime";
  requireMedia(movie && hasMediaData && (!requireMp4 || containerType === "video/mp4"),
      "Upload a complete MP4 or QuickTime MOV video.");
  return {containerType, ...readMovie(movie, durationAllowance)};
}

function assertStaticPng(bytes) {
  // APNG can be decoded as a single PNG frame by libvips, so check the container for animation chunks.
  for (let offset = PNG_SIGNATURE.length; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    requireMedia(size <= bytes.length - offset - 12, "The PNG image is incomplete.");
    requireMedia(!PNG_ANIMATION_CHUNKS.has(type), "Upload a still image for review.");
    offset += 12 + size;
    if (type === "IEND") {
      requireMedia(size === 0 && offset === bytes.length, "The PNG image has an invalid ending.");
      return;
    }
  }
  throw new MediaValidationError("The PNG image is incomplete.");
}

async function inspectImage(file, size, contentType) {
  const [bytes] = await file.download({decompress: false});
  requireMedia(bytes.length === size, "The image is incomplete.");
  const format = IMAGE_FORMATS[contentType];
  if (format === "png") {
    requireMedia(bytes.subarray(0, 8).equals(PNG_SIGNATURE));
    assertStaticPng(bytes);
  } else if (format === "jpeg") {
    requireMedia(bytes.subarray(0, 3).equals(JPEG_SIGNATURE));
  } else {
    requireMedia(format === "webp" && bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP" && bytes.readUInt32LE(4) === bytes.length - 8);
  }

  const {default: sharp} = await import("sharp");
  try {
    const image = sharp(bytes, {failOn: "warning", limitInputPixels: MAX_IMAGE_PIXELS});
    const {format: decodedFormat, width, height, orientation, pages = 1} = await image.metadata();
    requireMedia(decodedFormat === format);
    requireMedia(pages === 1, "Upload a still image for review.");
    requireMedia(width > 0 && height > 0 && width <= MAX_IMAGE_DIMENSION && height <= MAX_IMAGE_DIMENSION &&
      width * height <= MAX_IMAGE_PIXELS, "Images must be at most 40 megapixels and 16,384 pixels on each side.");
    // Pixel-derived statistics force a full decode without retaining a raw output buffer.
    await image.stats();
    return orientation >= 5 && orientation <= 8 ? {width: height, height: width} : {width, height};
  } catch (error) {
    if (error instanceof MediaValidationError) throw error;
    throw new MediaValidationError("Upload a complete, readable image within the 40-megapixel limit.");
  }
}

export async function inspectMedia(file, size, contentType, {durationAllowance = 0, requireMp4 = false} = {}) {
  if (isVideo(contentType)) return inspectVideo(file, size, {durationAllowance, requireMp4});
  if (contentType === "application/pdf") {
    const header = await readBytes(file, 0, Math.min(size, 8));
    requireMedia(/^%PDF-\d\.\d/.test(header.toString("latin1")));
    const [bytes] = await file.download({decompress: false});
    const {PDFDocument} = await import("pdf-lib");
    try {
      const pdf = await PDFDocument.load(bytes, {updateMetadata: false, throwOnInvalidObject: true});
      const pageCount = pdf.getPageCount();
      requireMedia(pageCount > 0);
      return {pageCount};
    } catch {
      throw new MediaValidationError("Upload a readable, unencrypted PDF with at least one page.");
    }
  }
  return inspectImage(file, size, contentType);
}
