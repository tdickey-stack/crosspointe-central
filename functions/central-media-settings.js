import {createPreviewPublishError_} from "./helpers/helpers.js";
import {isCentralArtworkUrl} from "./central-artwork.js";

const DEFAULT_IMAGES = new Set([
  "/studio-assets/cp27/photo-0.jpg",
  "/studio-assets/cp27/photo-2.jpg",
  "/studio-assets/cp27/photo-5.jpg",
]);
const DESTINATIONS = new Set([
  "#home", "#bible", "#notes", "#groups", "#next-step", "#next-steps",
  "#events", "#upcoming-events", "#registrations", "#resources",
  "#serve-needs", "#current-campaigns",
]);

function invalid(message) {
  throw createPreviewPublishError_("invalid-payload", message);
}

function text(value, max, required, message) {
  if (value == null && !required) return "";
  if (typeof value !== "string") invalid(message);
  const result = value.trim();
  if ((required && !result) || result.length > max) invalid(message);
  return result;
}

function buttonUrl(value) {
  // Control characters and backslashes make URLs ambiguous.
  // eslint-disable-next-line no-control-regex
  if (typeof value !== "string" || /[\u0000-\u0020\u007f\\]/.test(value)) {
    invalid("Choose a valid HTTPS link or supported page section");
  }
  const url = value.trim();
  if (url.length > 2048) invalid("Choose a shorter button link");
  if (DESTINATIONS.has(url)) return url;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && parsed.hostname &&
        !parsed.username && !parsed.password && /^https:\/\//i.test(url)) {
      return url;
    }
  } catch (_) {
    // Report malformed links using the same actionable message.
  }
  invalid("Choose a valid HTTPS link or supported page section");
}

function slide(value, bucketName) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    invalid("Check each homepage slide");
  }
  const image = text(value.image_url, 2048, true, "Choose a slide image");
  if (!DEFAULT_IMAGES.has(image) &&
      !isCentralArtworkUrl(image, "hubSettings", bucketName)) {
    invalid("Choose an uploaded slide image");
  }
  const buttons = value.buttons == null ? [] : value.buttons;
  if (!Array.isArray(buttons) || buttons.length > 2) {
    invalid("Choose up to two buttons per slide");
  }
  return {
    eyebrow: text(
        value.eyebrow, 60, false, "Keep the eyebrow within 60 characters",
    ),
    heading: text(
        value.heading, 90, true, "Enter a heading up to 90 characters",
    ),
    accent: text(
        value.accent, 30, false, "Keep the accent within 30 characters",
    ),
    description: text(
        value.description, 360, false,
        "Keep the description within 360 characters",
    ),
    image_url: image,
    buttons: buttons.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        invalid("Check each slide button");
      }
      return {
        label: text(
            item.label, 40, true, "Enter a button label up to 40 characters",
        ),
        url: buttonUrl(item.url),
      };
    }),
  };
}

export function mediaFields(section, source, bucketName, options = {}) {
  const key = section === "hubSettings" ? "hero_slides" :
    section === "thisSunday" ? "series_image_url" : "";
  if (!key || !source || typeof source !== "object" ||
      !Object.prototype.hasOwnProperty.call(source, key)) return {};
  try {
    if (section === "hubSettings") {
      if (!Array.isArray(source[key]) || source[key].length > 10) {
        invalid("Choose up to ten homepage slides");
      }
      return {[key]: source[key].map((item) => slide(item, bucketName))};
    }
    if (typeof source[key] !== "string") invalid("Choose a series image");
    const image = text(source[key], 2048, false, "Choose a series image");
    if (image && !isCentralArtworkUrl(image, section, bucketName)) {
      invalid("Choose an uploaded series image");
    }
    return {[key]: image};
  } catch (error) {
    if (options.read === true && error && error.code === "invalid-payload") {
      return {};
    }
    throw error;
  }
}
