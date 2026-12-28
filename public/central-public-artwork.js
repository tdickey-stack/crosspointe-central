// A Hosting preview shares the production backend. Keep its test artwork and
// slide order on this browser, and require an explicit preview link to use it.
export function devHosting(location = globalThis.location) {
  return /^crosspointe-central--dev-[a-z0-9-]+\.(?:web\.app|firebaseapp\.com)$/.test(location?.hostname);
}

export const destinations = {
  "#home": "Home", "#next-steps": "Next Steps", "#groups": "Groups", "#events": "Events",
  "#notes": "Sermon notes", "#bible": "Bible", "#registrations": "Registrations",
  "#resources": "Resources", "#serve-needs": "Serve needs", "#current-campaigns": "Campaigns",
  "#next-step": "Next Steps", "#upcoming-events": "Upcoming events",
};

export function validButtonUrl(value) {
  if (Object.hasOwn(destinations, value)) return true;
  if (typeof value !== "string" || value.length > 2048 || !/^https:\/\//i.test(value) ||
      /[\x00-\x20\x7f\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}

export function artworkSource(value, section, location = globalThis.location) {
  if (typeof value !== "string" || !value) return "";
  if (section === "hubSettings" && /^\/studio-assets\/cp27\/photo-(0|2|5)\.jpg$/.test(value)) return value;
  if (devHosting(location) && /^data:image\/(?:jpeg|webp|png);base64,/.test(value)) return value;
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"];
    const emulator = local.includes(location?.hostname) && local.includes(url.hostname);
    if ((!emulator && url.origin !== "https://firebasestorage.googleapis.com") || url.username || url.password) return "";
    const parts = decodeURIComponent(url.pathname).split("/");
    return parts.length === 8 && parts[1] === "v0" && parts[2] === "b" && parts[4] === "o" &&
      parts[5] === "central-artwork" && parts[6] === section && /^[0-9a-f-]+\.webp$/.test(parts[7]) ? url.href : "";
  } catch { return ""; }
}

export function slideProblem(slides) {
  for (const [index, slide] of slides.entries()) {
    const name = "Slide " + (index + 1);
    if (!slide.heading.trim()) return name + " needs a heading.";
    if (!artworkSource(slide.image_url, "hubSettings")) return name + " needs a photo.";
    for (const [key, limit] of Object.entries({eyebrow: 60, heading: 90, accent: 30, description: 360})) {
      if (slide[key].length > limit) return name + " needs a shorter " + key + " (" + limit + " characters).";
    }
    for (const button of slide.buttons) {
      if (!button.label.trim() || button.label.length > 40 || !validButtonUrl(button.url)) {
        return name + " needs a label and an HTTPS link or Central page for each button.";
      }
    }
  }
  return "";
}

export async function previewRecord(section, value) {
  if (!devHosting()) return null;
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("central-artwork-preview", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("drafts", value === undefined ? "readonly" : "readwrite");
      const store = tx.objectStore("drafts");
      const request = value === undefined ? store.get(section) :
        value === null ? store.delete(section) : store.put(value, section);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function applyArtworkPreview(data, location = globalThis.location) {
  if (!devHosting(location)) return;
  const mode = new URLSearchParams(location.search).get("artworkPreview");
  if (!["home", "sunday"].includes(mode)) return;
  const [home, sunday] = await Promise.all(["hubSettings", "thisSunday"].map(key => previewRecord(key)));
  if (home) data.settings = {...data.settings, hero_slides: home.hero_slides};
  if (sunday) data.sunday = {...data.sunday, series_image_url: sunday.series_image_url};
  data.sundayMode = {...data.sundayMode, enabled: mode === "sunday"};
}
