// These numbers are stable storage and approval IDs. Append new designs rather
// than inserting them into an existing set, even when the display order changes.
export const CP27_ID = "crosspointe-2027";
export const foundationRows = [
  [15, 16, 17],
  [18, 19, 20],
];
export const topicRows = [[0, 5, 10], [1, 6, 11], [2, 7, 12], [3, 8, 13], [4, 9, 14], ...foundationRows];
const setColumn = (index) => topicRows.find((row) => row.includes(index)).indexOf(index);
export function setCards(index) {
  const column = setColumn(index);
  return topicRows.map((row) => row[column]);
}
export const changeSet = (index, column) => topicRows.find((row) => row.includes(index))[column];
const presets = [
  {
    id: "Next Steps",
    art: "type",
    one: "Next",
    two: "Steps",
    lead: "Not sure where to start?",
    action: "Text NEXT to 405-374-4740",
    color: "Charcoal",
    photo: 0,
  },
  {
    id: "Starting Pointe",
    art: "block",
    one: "Starting",
    two: "Pointe",
    lead: "Curious about membership?",
    action: "Sign up at the Welcome Center",
    color: "Paper",
    photo: 1,
  },
  {
    id: "Pointe Groups",
    art: "photo",
    one: "Pointe",
    two: "Groups",
    lead: "Find a group that fits your week.",
    action: "crosspointe.tv/small-groups",
    color: "Blush",
    photo: 2,
  },
  {
    id: "Connection Pointe",
    art: "type",
    one: "Connection",
    two: "Pointe",
    lead: "Looking for a place to serve?",
    action: "Meet our ministry teams",
    color: "Red",
    photo: 3,
  },
  {
    id: "New here?",
    art: "photo",
    one: "New",
    two: "here?",
    lead: "We’d love to meet you.",
    action: "Visit the Welcome Center",
    color: "Paper",
    photo: 4,
  },
];
const sets = ["Everyday", "Men", "Women"];
const variants = [
  {
    id: "Next Steps",
    one: "Next",
    two: "Steps",
    lead: "Ready to take a step of faith?",
    action: "Text NEXT to 405-374-4740",
    photo: 5,
    art: "cover",
    color: "Charcoal",
    mono: true,
    face: "condensed",
  },
  {
    id: "Starting Pointe",
    one: "Starting",
    two: "Pointe",
    lead: "Explore membership over a meal.",
    action: "Sign up at the Welcome Center",
    photo: 1,
    art: "poster",
    color: "Paper",
    face: "condensed",
  },
  {
    id: "Men’s Groups",
    one: "Men’s",
    two: "Groups",
    lead: "Study the Bible and pray together.",
    action: "crosspointe.tv/small-groups",
    photo: 9,
    art: "cover",
    color: "Charcoal",
    face: "condensed",
  },
  {
    id: "Connection Pointe",
    one: "Connection",
    two: "Pointe",
    lead: "Put your skills to work.",
    action: "Meet our ministry teams",
    photo: 8,
    art: "poster",
    color: "Red",
    mono: true,
    face: "condensed",
  },
  {
    id: "New here?",
    one: "New",
    two: "here?",
    lead: "Come say hello this Sunday.",
    action: "Visit the Welcome Center",
    photo: 4,
    art: "cover",
    color: "Charcoal",
    face: "condensed",
  },
  {
    id: "Next Steps",
    one: "Next",
    two: "Steps",
    lead: "Ready to take a step of faith?",
    action: "Text NEXT to 405-374-4740",
    photo: 0,
    art: "cover",
    color: "Wine",
    face: "standard",
  },
  {
    id: "Starting Pointe",
    one: "Starting",
    two: "Pointe",
    lead: "Explore membership over a meal.",
    action: "Sign up at the Welcome Center",
    photo: 11,
    art: "poster",
    color: "Blush",
    face: "standard",
  },
  {
    id: "Women’s Groups",
    one: "Women’s",
    two: "Groups",
    lead: "Study the Bible and pray together.",
    action: "crosspointe.tv/small-groups",
    photo: 17,
    art: "cover",
    color: "Wine",
    face: "standard",
  },
  {
    id: "Connection Pointe",
    one: "Connection",
    two: "Pointe",
    lead: "Put your skills to work.",
    action: "Meet our ministry teams",
    photo: 12,
    art: "poster",
    color: "Paper",
    face: "condensed",
  },
  {
    id: "New here?",
    one: "New",
    two: "here?",
    lead: "Come say hello this Sunday.",
    action: "Visit the Welcome Center",
    photo: 13,
    art: "poster",
    color: "Red",
    face: "standard",
  },
];
const invitation = {
  id: "Foundations",
  art: "cohort",
  one: "Foundations",
  two: "Sign up today",
  lead: "Explore faith together for six weeks.",
  action: "crosspointe.tv/foundations",
};
const continuation = {
  id: "After Foundations",
  art: "cohort",
  one: "After Foundations",
  two: "Keep meeting?",
  lead: "Your cohort can become a Pointe Group.",
  action: "Talk privately with your facilitator.",
};
presets.push(
  ...variants,
  {...invitation, color: "Paper", face: "condensed", photo: 18},
  {...invitation, color: "Charcoal", face: "condensed", photo: 15, mono: true},
  {...invitation, color: "Blush", face: "standard", photo: 2},
  {...continuation, color: "Red", face: "condensed", photo: 19, mono: true},
  {...continuation, color: "Paper", face: "condensed", photo: 7},
  {...continuation, color: "Wine", face: "standard", photo: 11},
);
const photoNames = [
  "Embrace",
  "Greeting at the doors",
  "Around the table",
  "Bicycle delivery",
  "Two friends",
  "Baptism hug",
  "Front entrance",
  "Two men talking",
  "Bicycle repair",
  "Prayer",
  "Campus outreach",
  "Sunday welcome",
  "Serving together",
  "Better together",
  "Praying together",
  "Conversation",
  "Workshop",
  "Table conversation",
  "Group discussion",
  "Around the room",
];
function cropDefaults(d, f) {
  const wide = f === "Screen";
  const i = d.photo;
  if (d.custom || d.backgroundImageStoragePath || d.backgroundImage) return {px: 0.5, py: 0.5, zoom: 1};
  if (d.art === "cohort")
    return {
      px: wide ? ({18: 0.41, 15: 0.47, 2: 0.52, 19: 0.6, 7: 0.82, 11: 0.15}[i] ?? 0.5) : 0.5,
      py: wide ? 0.4 : ({18: 0.32, 15: 0.23, 2: 0.5, 19: 0.33, 7: 0.2, 11: 0.05}[i] ?? 0.4),
      zoom: 1,
    };
  if (d.art === "photo")
    return {
      px: wide ? ([0.29, 0, 1, 1, 0.24][i] ?? 0.5) : 0.5,
      py: wide ? 0.5 : ([0.14, 0, 0.42, 0, 0][i] ?? 0.35),
      zoom: 1,
    };
  if (d.art === "poster")
    return {
      px: wide ? ({1: 0, 4: 0.23, 8: 0.74, 12: 0.3, 11: 0.12, 13: 0.41}[i] ?? 0.5) : 0.5,
      py: wide
        ? ({11: 0.38, 13: 0.41}[i] ?? 0.5)
        : ({1: 0.16, 8: 0, 11: 0.025, 12: 0.34, 13: 0.04}[i] ?? 0.4),
      zoom: 1,
    };
  return {
    px: wide ? ({4: 0.05, 5: 0.49, 7: 0.76, 0: 0, 9: 0.27, 2: 0.85, 17: 0.45}[i] ?? 0.5) : 0.5,
    py: wide ? 0.34 : i === 2 || i === 17 ? 0.55 : 0.06,
    zoom: 1,
  };
}

const formats = {Screen: [1920, 1080], Portrait: [1080, 1350], Square: [1080, 1080], Story: [1080, 1920]};
const palettes = {
  Wine: {
    bg: "#64242e",
    fg: "#fff8ec",
    logo: "White",
    accent: "#ef3e2d",
    dark: "#481522",
    faint: "#a12c37",
    tint: "#fac8c3",
  },
  Charcoal: {
    bg: "#27272a",
    fg: "#fff8ec",
    logo: "White",
    accent: "#ef3e2d",
    dark: "#18171b",
    faint: "#723337",
    tint: "#fac8c3",
  },
  Paper: {
    bg: "#fff8ec",
    fg: "#27272a",
    logo: "Red",
    accent: "#ef3e2d",
    dark: "#fffaf1",
    faint: "#fac8c3",
    tint: "#64242e",
  },
  Blush: {
    bg: "#fac8c3",
    fg: "#41171d",
    logo: "Black",
    accent: "#ef3e2d",
    dark: "#fed1ca",
    faint: "#f89088",
    tint: "#64242e",
  },
  Red: {
    bg: "#ef3e2d",
    fg: "#fff8ec",
    logo: "White",
    accent: "#64242e",
    dark: "#f8432a",
    faint: "#a81e1d",
    tint: "#ffffff",
  },
};

export {presets, formats, palettes, sets, photoNames, cropDefaults};
export const layouts = {
  type: "Slanted type",
  block: "Color block",
  photo: "Photo split",
  cover: "Full photo",
  poster: "Angled poster",
  cohort: "Cohort",
};
export const logos = {
  full: "Full logo",
  bug: "CrossPointe Bug",
  "bug-white": "Bug · White ink",
};
export const usesPhoto = (card) => ["photo", "cover", "poster", "cohort"].includes(card.art);
export const setName = (index) => sets[setColumn(index)];
export const thumb = (index) => "/studio-assets/cp27/thumb-" + index + ".jpg";
export const copyLimits = {one: 38, two: 38, lead: 72, action: 72};
const indexIn = (value, list) => Number.isInteger(value) && value >= 0 && value < list.length;
const numberIn = (value, min, max, fallback) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

function normalizeCard(value, index) {
  const base = presets[index];
  const input = value || {};
  const card = {
    id: base.id,
    art: typeof input.art === "string" && Object.hasOwn(layouts, input.art) ? input.art : base.art,
    color:
      typeof input.color === "string" && Object.hasOwn(palettes, input.color) ? input.color : base.color,
    face: ["condensed", "standard"].includes(input.face) ? input.face : base.face || "standard",
    logo: typeof input.logo === "string" && Object.hasOwn(logos, input.logo) ? input.logo : "full",
    photo: indexIn(input.photo, photoNames) ? input.photo : base.photo,
    mono: typeof input.mono === "boolean" ? input.mono : Boolean(base.mono),
    grain: input.grain !== false,
    plate: input.plate === true,
    crops: {},
    backgroundImageStoragePath:
      typeof input.backgroundImageStoragePath === "string" ? input.backgroundImageStoragePath : "",
    backgroundImage: typeof input.backgroundImage === "string" ? input.backgroundImage : "",
  };
  for (const [key, limit] of Object.entries(copyLimits)) {
    const text = typeof input[key] === "string" ? input[key] : base[key];
    card[key] = text
      .replace(/[\u0000-\u001f]/g, " ")
      .slice(0, limit)
      .replace(/[\ud800-\udbff]$/u, "");
  }
  for (const format of Object.keys(formats)) {
    const crop = input.crops?.[format];
    if (!crop) continue;
    const fallback = cropDefaults(card, format);
    card.crops[format] = {
      px: numberIn(crop.px, 0, 1, fallback.px),
      py: numberIn(crop.py, 0, 1, fallback.py),
      zoom: numberIn(crop.zoom, 1, 2.7, 1),
    };
  }
  return card;
}

export function normalizeCollection(content = {}) {
  return {
    active: indexIn(content?.active, presets) ? content.active : 5,
    format:
      typeof content?.format === "string" && Object.hasOwn(formats, content.format)
        ? content.format
        : "Screen",
    cards: presets.map((_, i) => normalizeCard(content?.cards?.[i], i)),
  };
}

export function editCard(content, changes, index = content.active) {
  const cards = content.cards.slice();
  cards[index] = normalizeCard(changes ? {...cards[index], ...changes} : null, index);
  return {...content, cards};
}

export function activeArtwork(content) {
  const {active, format, cards} = content;
  const {backgroundImage, backgroundImageStoragePath, crops, logo, ...fields} = cards[active];
  // Keep existing approval fingerprints when the artwork hasn't changed.
  if (!fields.plate && logo !== "full") fields.logo = logo;
  return {
    active,
    format,
    ...fields,
    crop: crops[format],
    image: backgroundImageStoragePath || backgroundImage,
  };
}

export function collectionWarnings(content) {
  const card = content.cards[content.active];
  if (!card.plate && !card.one.trim() && !card.two.trim()) return ["Add a headline or select Art only."];
  if (usesPhoto(card) && card.backgroundImageStoragePath && !card.backgroundImage)
    return ["This photo is unavailable. Choose another photo or reopen the project."];
  return [];
}

export function collectionSource({active, format}) {
  return {
    key: "cp27-" + active + "-" + format.toLowerCase(),
    label: [setName(active), presets[active].id, format].join(" · "),
    type: "image",
  };
}
