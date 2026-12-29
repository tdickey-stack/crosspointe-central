import {ESV} from "./bible-versions.mjs";

const STORAGE_KEY = "central-devotional-translation-v1";
let memory;

function validVersion(id) {
  return id === ESV.id || (Number.isSafeInteger(id) && id > 0);
}

// Store only the edition and picker metadata. Do not save reading locations
// or Scripture text, or change the standalone and Sunday readers' settings.
export function passagePreference({id, abbreviation, language, recent} = {}) {
  const useSdk = validVersion(id) && id !== ESV.id && typeof abbreviation === "string" &&
    abbreviation.trim() && typeof language === "string" && /^[a-z0-9-]+$/i.test(language);
  const active = useSdk ? id : ESV.id;
  const history = Array.isArray(recent) ? recent.filter(validVersion) : [];
  return {
    id: active,
    abbreviation: useSdk ? abbreviation.trim() : ESV.abbreviation,
    language: useSdk ? language : "en",
    recent: [...new Set([active, ...history])].slice(0, 3),
  };
}

export function readPassagePreference() {
  try {
    return passagePreference(memory || JSON.parse(localStorage.getItem(STORAGE_KEY)) || {});
  } catch {
    return passagePreference();
  }
}

export function savePassagePreference(value) {
  const next = passagePreference(value);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    memory = null;
  } catch {
    // Preserve the choice across devotional and passage screens for this visit.
    memory = next;
  }
  return next;
}

// The parser has already validated book/chapter bounds. A null end on an
// intermediate chapter means through its last verse in the selected edition.
export function passageSections({book, chapter, endChapter = chapter, verse, endVerse}) {
  return Array.from({length: endChapter - chapter + 1}, (_, index) => ({
    book,
    chapter: chapter + index,
    first: index === 0 ? verse ?? null : null,
    last: chapter + index === endChapter ? endVerse ?? (chapter === endChapter ? verse : null) : null,
  }));
}

export function selectVerses(verses, {first, last}) {
  // Never label a truncated range as the complete requested passage.
  if ([first, last].some(endpoint => endpoint != null &&
      !verses.some(({number}) => Number(number) === endpoint))) return [];
  return verses.filter(({number}) =>
    (first == null || number >= first) && (last == null || number <= last));
}

// Use YouVersion's documented single-chapter USFM ranges. Only a partial
// first chapter needs a verse index to discover the translation's endpoint.
export function chapterReference({book, chapter, first, last}, verseIndex) {
  const code = book + "." + chapter;
  const start = first ?? 1;
  let end = last;
  if (verseIndex) {
    const prefix = code + ".";
    let hasFirst = first == null;
    let hasLast = last == null;
    let finalVerse = 0;
    for (const verse of verseIndex) {
      if (!verse.passage_id?.startsWith(prefix)) continue;
      const label = verse.passage_id.slice(prefix.length);
      const match = label.match(/^(\d+)[ab]?(?:[-–](\d+)[ab]?)?$/);
      if (!match) continue;
      const from = Number(match[1]);
      const to = Number(match[2] || match[1]);
      if (from <= first && first <= to) hasFirst = true;
      if (from <= last && last <= to) hasLast = true;
      finalVerse = Math.max(finalVerse, to);
    }
    if (!hasFirst || !hasLast) return null;
    end ??= finalVerse;
  }
  if (last == null && start === 1) return code;
  if (end == null || end < start) return null;
  return code + "." + start + (start === end ? "" : "-" + end);
}

// The server is the source of truth for ESV rights, attribution, and quota.
// Fetch each needed chapter once, keep only the requested verses in React,
// and surface a failure instead of presenting a silently incomplete reading.
export async function fetchPassage({sections, version, signal, fetchImpl = fetch}) {
  const unavailable = `We couldn’t load ${version}. Try again or choose another translation.`;
  const chapters = await Promise.all(sections.map(async section => {
    const {book, chapter} = section;
    const query = new URLSearchParams({version, book, chapter});
    let response;
    let data;
    try {
      response = await fetchImpl(`/api/bible-chapter?${query}`, {signal, cache: "no-store"});
      data = await response.json();
    } catch {
      throw new Error(unavailable);
    }
    if (!response.ok || !Array.isArray(data?.verses) || !data.verses.length) {
      const error = new Error(typeof data?.error === "string" && data.error || unavailable);
      error.limit = data?.code === "ESV_DISPLAY_LIMIT";
      throw error;
    }
    const verses = selectVerses(data.verses, section);
    if (!verses.length) throw new Error(`This passage isn’t available in ${version}.`);
    return {chapter, verses, copyright: data.copyright};
  }));
  if (chapters.reduce((sum, row) => sum + row.verses.length, 0) > 500) {
    throw Object.assign(new Error("This passage exceeds the ESV display limit."), {limit: true});
  }
  return chapters;
}
