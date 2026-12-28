// Server only. Never log requests, response bodies, or provider errors.
import {createHash} from "node:crypto";

const BOOKS = {
  "GEN": "Genesis", "EXO": "Exodus", "LEV": "Leviticus", "NUM": "Numbers",
  "DEU": "Deuteronomy", "JOS": "Joshua", "JDG": "Judges", "RUT": "Ruth",
  "1SA": "1 Samuel", "2SA": "2 Samuel", "1KI": "1 Kings", "2KI": "2 Kings",
  "1CH": "1 Chronicles", "2CH": "2 Chronicles", "EZR": "Ezra",
  "NEH": "Nehemiah", "EST": "Esther", "JOB": "Job", "PSA": "Psalm",
  "PRO": "Proverbs", "ECC": "Ecclesiastes", "SNG": "Song of Solomon",
  "ISA": "Isaiah", "JER": "Jeremiah", "LAM": "Lamentations", "EZK": "Ezekiel",
  "DAN": "Daniel", "HOS": "Hosea", "JOL": "Joel", "AMO": "Amos",
  "OBA": "Obadiah", "JON": "Jonah", "MIC": "Micah", "NAM": "Nahum",
  "HAB": "Habakkuk", "ZEP": "Zephaniah", "HAG": "Haggai", "ZEC": "Zechariah",
  "MAL": "Malachi", "MAT": "Matthew", "MRK": "Mark", "LUK": "Luke",
  "JHN": "John", "ACT": "Acts", "ROM": "Romans", "1CO": "1 Corinthians",
  "2CO": "2 Corinthians", "GAL": "Galatians", "EPH": "Ephesians",
  "PHP": "Philippians", "COL": "Colossians", "1TH": "1 Thessalonians",
  "2TH": "2 Thessalonians", "1TI": "1 Timothy", "2TI": "2 Timothy",
  "TIT": "Titus", "PHM": "Philemon", "HEB": "Hebrews", "JAS": "James",
  "1PE": "1 Peter", "2PE": "2 Peter", "1JN": "1 John", "2JN": "2 John",
  "3JN": "3 John", "JUD": "Jude", "REV": "Revelation",
};
const SINGLE_CHAPTERS = {"OBA": 21, "PHM": 25, "2JN": 13, "3JN": 15, "JUD": 25};
const API_BIBLE = "https://rest.api.bible/v1/bibles";
const ESV_NOTICE = "(ESV) Scripture quotations are from the ESV® Bible " +
    "(The Holy Bible, English Standard Version®), © 2001 by Crossway, a " +
    "publishing ministry of Good News Publishers. Used by permission. " +
    "All rights reserved. The ESV text may not be quoted in any publication " +
    "made available to the public by a Creative Commons license. The ESV " +
    "may not be translated into any other language. Users may not copy or " +
    "download more than 500 verses of the ESV Bible or more than one half " +
    "of any book of the ESV Bible.";
const NET_NOTICE = "(NET) Scripture quoted by permission. Quotations " +
    "designated (NET) are from the NET Bible® copyright ©1996, 2019 " +
    "by Biblical Studies Press, L.L.C. http://netbible.com " +
    "All rights reserved.";

class ReaderError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function check(condition, code = "PROVIDER_ERROR") {
  if (!condition) throw new ReaderError(code);
}

async function request(fetchImpl, url, headers = {}) {
  const response = await fetchImpl(url, {
    headers: {Accept: "application/json", ...headers},
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  check(response.status !== 429, "PROVIDER_LIMIT");
  check(![401, 403, 404].includes(response.status), "VERSION_UNAVAILABLE");
  check(response.ok);
  return response.json();
}

function clean(value) {
  check(typeof value === "string" && value.trim());
  return value.replace(/\s+/g, " ").trim();
}

async function esv(fetchImpl, reference, key) {
  check(key, "VERSION_UNAVAILABLE");
  const params = new URLSearchParams({
    "q": reference,
    "include-passage-references": "false",
    "include-headings": "false",
    "include-footnotes": "false",
    "include-verse-numbers": "true",
    "include-first-verse-numbers": "true",
    "include-short-copyright": "true",
    "include-copyright": "false",
  });
  const result = await request(fetchImpl,
      "https://api.esv.org/v3/passage/text/?" + params,
      {Authorization: "Token " + key});
  check(result.passages?.length === 1);
  const passage = clean(result.passages[0]).replace(/\s*\(ESV\)$/, "");
  const parts = passage.split(/\[(\d+)\]/);
  const verses = [];
  for (let i = 1; i < parts.length; i += 2) {
    const prefix = i === 1 ? parts[0] : "";
    verses.push({number: Number(parts[i]), text: clean(prefix + parts[i+1])});
  }
  return {verses, copyright: ESV_NOTICE};
}

async function net(fetchImpl, book, chapter) {
  // "Jude 1" is an ambiguous reference in single-chapter books.
  const range = SINGLE_CHAPTERS[book] ? ":1-" + SINGLE_CHAPTERS[book] : "";
  const params = new URLSearchParams({
    passage: BOOKS[book] + " " + chapter + range,
    type: "json",
    formatting: "plain",
  });
  const data = await request(fetchImpl, "https://labs.bible.org/api/?" + params);
  check(Array.isArray(data));
  const verses = data.map((row) => {
    check(Number(row.chapter) === chapter && /^\d+$/.test(row.verse));
    return {number: Number(row.verse), text: clean(row.text)};
  });
  return {verses, copyright: NET_NOTICE};
}

// Only cache license metadata, never passages or credentials. Coalesce cold
// starts and refresh after key rotation or a license change.
let catalog;
async function edition(fetchImpl, key, version) {
  const hash = createHash("sha256").update(key).digest("hex");
  if (!catalog || catalog.hash !== hash || catalog.fetchImpl !== fetchImpl ||
      catalog.expires <= Date.now()) {
    const pending = request(fetchImpl, API_BIBLE + "?language=eng",
        {"api-key": key}).then(({data}) => {
      check(Array.isArray(data));
      return data;
    });
    catalog = {hash, fetchImpl, expires: Date.now() + 3600000, pending};
    pending.catch(() => {
      if (catalog.pending === pending) catalog = null;
    });
  }
  const rows = await catalog.pending;
  const item = rows.find((entry) =>
    [entry.abbreviation, entry.abbreviationLocal].some((abbr) =>
      String(abbr).toUpperCase().replace(/^ENG/, "") === version));
  check(item?.id && /^[\w-]+$/.test(item.id), "VERSION_UNAVAILABLE");
  return item.id;
}

// API.Bible JSON is a tree of paragraphs and nested inline formatting.
// Preserve word boundaries and do not render provider HTML or study notes.
function readBlocks(blocks) {
  check(Array.isArray(blocks));
  const verses = [];
  let current;
  function visit(block) {
    if (block.name === "note") return;
    if (block.name === "verse") {
      if (block.attrs?.eid) return;
      const label = String(block.attrs?.number);
      check(/^\d+[ab]?(?:[-–]\d+[ab]?)?$/.test(label));
      current = {number: /^\d+$/.test(label) ? Number(label) : label, text: ""};
      verses.push(current);
    } else if (block.type === "text") {
      check(typeof block.text === "string");
      if (current) current.text += block.text;
    } else if (Array.isArray(block.items)) {
      if (block.name === "para" && current) current.text += " ";
      block.items.forEach(visit);
    }
  }
  blocks.forEach(visit);
  return verses.filter((row) => row.text.trim()).map(({number, text}) =>
    ({number, text: clean(text)}));
}

async function apiBible(fetchImpl, version, chapterId, key) {
  check(key, "VERSION_UNAVAILABLE");
  const id = await edition(fetchImpl, key, version);
  const url = API_BIBLE + "/" + id + "/chapters/" + chapterId +
      "?content-type=json&include-titles=false&include-verse-numbers=true" +
      "&include-notes=false&include-chapter-numbers=false";
  const {data, meta} = await request(fetchImpl, url, {"api-key": key});
  check(data.id === chapterId && data.bibleId === id);
  return {
    verses: readBlocks(data.content),
    copyright: version === "KJV" && !data.copyright ?
      "King James Version (KJV), public domain in the United States." :
      clean(data.copyright),
    trackingId: clean(meta.fumsToken),
  };
}

export async function readChapter({
  version, book, chapter, apiBibleKey, esvKey, fetchImpl = fetch, reserve,
}) {
  try {
    check(Object.hasOwn(BOOKS, book) && Number.isInteger(chapter) &&
      chapter >= 1 && chapter <= 150);
    let result;
    if (version === "ESV") {
      // Displaying a whole chapter here would exceed half the book.
      check(!SINGLE_CHAPTERS[book] &&
        !(book === "HAG" && chapter === 2), "ESV_DISPLAY_LIMIT");
      check(esvKey, "VERSION_UNAVAILABLE");
      check(typeof reserve === "function" && await reserve(), "PROVIDER_LIMIT");
      result = await esv(fetchImpl, BOOKS[book] + " " + chapter, esvKey);
    } else if (version === "NET") {
      result = await net(fetchImpl, book, chapter);
    } else {
      check(["NLT", "CSB", "NKJV", "KJV"].includes(version),
          "VERSION_UNAVAILABLE");
      result = await apiBible(fetchImpl, version, book + "." + chapter,
          apiBibleKey);
    }
    check(result.verses.length && result.verses.length <= 500 &&
      result.verses.every(({number}) => Number.parseInt(number, 10) >= 0));
    return result;
  } catch (error) {
    if (error instanceof ReaderError) throw error;
    throw new ReaderError("PROVIDER_ERROR");
  }
}
