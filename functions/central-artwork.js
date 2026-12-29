import {randomUUID} from "node:crypto";

import {createPreviewPublishError_} from "./helpers/helpers.js";

const SECTIONS = new Set(["hubSettings", "thisSunday", "devotionals"]);
const STORAGE_PREFIX = "central-artwork/";
const UUID_V4 = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-" +
  "[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const URL_SUFFIX = new RegExp(
    String.raw`^${UUID_V4}\.webp\?alt=media&token=${UUID_V4}$`,
);

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_BASE64_LENGTH = Math.ceil(MAX_BYTES / 3) * 4;
const MAX_INPUT_PIXELS = 40_000_000;
const MAX_INPUT_DIMENSION = 16_384;
const MAX_OUTPUT_DIMENSION = 2200;
const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const PNG_ANIMATION_CHUNKS = new Set(["acTL", "fcTL", "fdAT"]);
const INVALID_IMAGE =
  "Choose a complete JPEG, PNG, or WebP image up to 40 megapixels.";
const INPUT_TOO_LARGE = "Artwork must be 10 MB or smaller.";

function artworkError(message) {
  return createPreviewPublishError_("invalid-payload", message);
}

function readImageDataUrl(dataUrl) {
  const prefix = typeof dataUrl === "string" &&
    /^data:image\/(jpeg|png|webp);base64,/.exec(dataUrl);
  if (!prefix) {
    throw artworkError("Choose a JPEG, PNG, or WebP image to upload.");
  }

  if (dataUrl.length - prefix[0].length > MAX_BASE64_LENGTH) {
    throw artworkError(INPUT_TOO_LARGE);
  }
  const encoded = dataUrl.slice(prefix[0].length);
  if (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw artworkError(INVALID_IMAGE);
  }
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > MAX_BYTES) {
    throw artworkError(INPUT_TOO_LARGE);
  }
  if (bytes.toString("base64") !== encoded) {
    throw artworkError(INVALID_IMAGE);
  }
  return {bytes, format: prefix[1]};
}

function isCompletePng(bytes) {
  if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return false;
  }
  // libvips can otherwise read an animated PNG as a single still frame.
  for (let offset = PNG_SIGNATURE.length; offset + 12 <= bytes.length;) {
    const chunkSize = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const next = offset + 12 + chunkSize;
    if (next > bytes.length) return false;
    if (PNG_ANIMATION_CHUNKS.has(type)) {
      throw artworkError("Choose a still image for the artwork.");
    }
    if (type === "IEND") return chunkSize === 0 && next === bytes.length;
    offset = next;
  }
  return false;
}

function isCompleteImage(bytes, format) {
  if (bytes.length < 12) return false;
  if (format === "png") return isCompletePng(bytes);
  if (format === "jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
  }
  return bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP" &&
    bytes.readUInt32LE(4) === bytes.length - 8;
}

async function normalizeArtwork(dataUrl) {
  const {bytes, format} = readImageDataUrl(dataUrl);
  if (!isCompleteImage(bytes, format)) throw artworkError(INVALID_IMAGE);

  const {default: sharp} = await import("sharp");
  try {
    const image = sharp(bytes, {
      failOn: "warning",
      limitInputPixels: MAX_INPUT_PIXELS,
    });
    const metadata = await image.metadata();
    if (metadata.format !== format || !metadata.width || !metadata.height) {
      throw artworkError(INVALID_IMAGE);
    }
    if (metadata.width * metadata.height > MAX_INPUT_PIXELS) {
      throw artworkError(INVALID_IMAGE);
    }
    if (metadata.pages > 1) {
      throw artworkError("Choose a still image for the artwork.");
    }
    if (metadata.width > MAX_INPUT_DIMENSION ||
        metadata.height > MAX_INPUT_DIMENSION) {
      throw artworkError("Artwork must be at most 16,384 pixels on each side.");
    }
    return await image.autoOrient().resize({
      width: MAX_OUTPUT_DIMENSION,
      height: MAX_OUTPUT_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    }).webp({quality: 86}).toBuffer();
  } catch (error) {
    if (error.code === "invalid-payload") throw error;
    throw artworkError(INVALID_IMAGE);
  }
}

function artworkStorageDirectory(section) {
  return STORAGE_PREFIX + section + "/";
}

function storageUrlPrefix(bucketName) {
  const emulatorHost = String(
      process.env.FIREBASE_STORAGE_EMULATOR_HOST || "",
  ).trim();
  const origin = emulatorHost ?
    "http://" + emulatorHost : "https://firebasestorage.googleapis.com";
  return origin + "/v0/b/" + encodeURIComponent(bucketName) + "/o/";
}

/**
 * Checks the canonical URL shape emitted by the upload for this bucket and
 * section. Storage serves the object only when its download token matches.
 *
 * @param {string} value The submitted artwork URL.
 * @param {string} section The Central Admin section that owns the artwork.
 * @param {string} bucketName The configured Firebase Storage bucket.
 * @return {boolean} Whether the URL belongs to this artwork directory.
 */
export function isCentralArtworkUrl(value, section, bucketName) {
  if (!SECTIONS.has(section) || typeof value !== "string" ||
      typeof bucketName !== "string" || !bucketName) {
    return false;
  }
  const prefix = storageUrlPrefix(bucketName) +
    encodeURIComponent(artworkStorageDirectory(section));
  if (!value.startsWith(prefix)) return false;
  const suffix = value.slice(prefix.length);
  const match = URL_SUFFIX.exec(suffix);
  return Boolean(match && match[0] === suffix);
}

/**
 * Stores processed artwork after the caller authorizes editing this section.
 *
 * @param {object} options Upload arguments.
 * @return {Promise<object>} The stored object path and public download URL.
 */
export async function uploadCentralArtwork({admin, actor, section, dataUrl}) {
  if (!SECTIONS.has(section)) {
    throw artworkError("Choose a supported artwork section.");
  }
  const image = await normalizeArtwork(dataUrl);
  const bucket = admin.storage().bucket();
  const storagePath = artworkStorageDirectory(section) + randomUUID() + ".webp";
  const downloadToken = randomUUID();
  await bucket.file(storagePath).save(image, {
    resumable: false,
    preconditionOpts: {ifGenerationMatch: 0},
    metadata: {
      contentType: "image/webp",
      cacheControl: "public, max-age=31536000, immutable",
      metadata: {
        firebaseStorageDownloadTokens: downloadToken,
        uploadedByUid: String(actor && actor.uid || "").trim(),
      },
    },
  });
  return {
    imageUrl: storageUrlPrefix(bucket.name) + encodeURIComponent(storagePath) +
      "?alt=media&token=" + downloadToken,
    storagePath,
  };
}
