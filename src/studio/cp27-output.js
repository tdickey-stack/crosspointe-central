import {collectionWarnings, setName, usesPhoto} from "./cp27-model.js";
import {readStudioImage} from "./uploads.js";

// Signed Storage URLs stay out of exported SVGs. An uploaded photo goes through
// the same decode and validation path as an image selected on this computer.
async function loadPhoto(source, path) {
  let url = source;
  if (path) {
    const location = new URL(source);
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);
    const fromStorage =
      location.origin === "https://firebasestorage.googleapis.com" ||
      (local &&
        ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname) &&
        location.protocol === "http:");
    if (!fromStorage || !decodeURIComponent(location.pathname).endsWith("/o/" + path)) {
      throw Error("Reopen the project to refresh the uploaded photo.");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(location, {signal: controller.signal, credentials: "omit"});
      if (!response.ok) throw Error("Studio could not load the uploaded photo.");
      url = await readStudioImage(await response.blob());
    } finally {
      clearTimeout(timer);
    }
  }
  if (!/^data:image\/(jpeg|png|webp);base64,/u.test(url))
    throw Error("Choose a JPG, PNG, or WebP photo.");
  const image = new Image();
  image.src = url;
  await image.decode();
  return {url, w: image.naturalWidth, h: image.naturalHeight};
}

const photos = new Map();
function uploadedPhoto(card) {
  const url = card.backgroundImage;
  if (!photos.has(url)) {
    if (photos.size >= 3) photos.delete(photos.keys().next().value);
    photos.set(
      url,
      loadPhoto(url, card.backgroundImageStoragePath).catch((error) => {
        photos.delete(url);
        throw error;
      }),
    );
  }
  return photos.get(url);
}

export async function collectionArtwork(content) {
  const [warning] = collectionWarnings(content);
  if (warning) throw new Error(warning);
  const {renderArtwork} = await import("./cp27-render.js");
  const card = content.cards[content.active];
  const custom = usesPhoto(card) && card.backgroundImage ? await uploadedPhoto(card) : null;
  return renderArtwork({...card, custom}, content.format);
}

export async function collectionFile(project, kind = "png", filenameBase = "") {
  const {active, cards} = project.content;
  const {svg, width, height} = await collectionArtwork(project.content);
  const card = cards[active];
  const slug =
    [card.one, card.two]
      .join(" ")
      .trim()
      .replace(/[’']/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "Graphic";
  const base =
    filenameBase ||
    ["CP27", setName(active), slug, card.art, width + "x" + height].join("_") +
      (card.plate ? "_Art" : "");
  const blob =
    kind === "svg"
      ? new Blob([svg], {type: "image/svg+xml;charset=utf-8"})
      : await (await import("./cp27-render.js")).artworkPng(svg);
  return {blob, width, height, filename: base + "." + kind};
}

export function downloadCollectionFile({blob, filename}) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
