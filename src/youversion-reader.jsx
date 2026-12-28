import React, {useEffect, useState} from "react";
import {createRoot} from "react-dom/client";
import {BibleReader, YouVersionProvider} from "@youversion/platform-react-ui";

import {BiblePicker} from "./bible-picker.jsx";
import CHAPTERS from "../functions/bible-chapters.json";
import {readPosition, savePosition, validLocation} from "./bible-position.mjs";
import "./youversion-reader.css";

const DEFAULT_BOOK = "GEN";
const DEFAULT_CHAPTER = "1";

const BOOKS = [
  {code: "GEN", label: "Genesis", aliases: ["genesis", "gen"]},
  {code: "EXO", label: "Exodus", aliases: ["exodus", "exo", "exod"]},
  {code: "LEV", label: "Leviticus", aliases: ["leviticus", "lev"]},
  {code: "NUM", label: "Numbers", aliases: ["numbers", "num"]},
  {code: "DEU", label: "Deuteronomy", aliases: ["deuteronomy", "deut", "deu"]},
  {code: "JOS", label: "Joshua", aliases: ["joshua", "josh", "jos"]},
  {code: "JDG", label: "Judges", aliases: ["judges", "judg", "jdg"]},
  {code: "RUT", label: "Ruth", aliases: ["ruth", "rut"]},
  {code: "1SA", label: "1 Samuel", aliases: ["1 samuel", "1 sam", "1sa", "i samuel", "first samuel"]},
  {code: "2SA", label: "2 Samuel", aliases: ["2 samuel", "2 sam", "2sa", "ii samuel", "second samuel"]},
  {code: "1KI", label: "1 Kings", aliases: ["1 kings", "1 kgs", "1ki", "1 kin", "i kings", "first kings"]},
  {code: "2KI", label: "2 Kings", aliases: ["2 kings", "2 kgs", "2ki", "2 kin", "ii kings", "second kings"]},
  {code: "1CH", label: "1 Chronicles", aliases: ["1 chronicles", "1 chron", "1 chr", "1ch", "i chronicles", "first chronicles"]},
  {code: "2CH", label: "2 Chronicles", aliases: ["2 chronicles", "2 chron", "2 chr", "2ch", "ii chronicles", "second chronicles"]},
  {code: "EZR", label: "Ezra", aliases: ["ezra", "ezr"]},
  {code: "NEH", label: "Nehemiah", aliases: ["nehemiah", "neh"]},
  {code: "EST", label: "Esther", aliases: ["esther", "est"]},
  {code: "JOB", label: "Job", aliases: ["job"]},
  {code: "PSA", label: "Psalms", aliases: ["psalm", "psalms", "ps", "psa"]},
  {code: "PRO", label: "Proverbs", aliases: ["proverbs", "prov", "pro"]},
  {code: "ECC", label: "Ecclesiastes", aliases: ["ecclesiastes", "eccl", "ecc"]},
  {code: "SNG", label: "Song of Solomon", aliases: ["song of solomon", "song of songs", "song", "songs", "sos"]},
  {code: "ISA", label: "Isaiah", aliases: ["isaiah", "isa"]},
  {code: "JER", label: "Jeremiah", aliases: ["jeremiah", "jer"]},
  {code: "LAM", label: "Lamentations", aliases: ["lamentations", "lam"]},
  {code: "EZK", label: "Ezekiel", aliases: ["ezekiel", "ezek", "ezk"]},
  {code: "DAN", label: "Daniel", aliases: ["daniel", "dan"]},
  {code: "HOS", label: "Hosea", aliases: ["hosea", "hos"]},
  {code: "JOL", label: "Joel", aliases: ["joel", "jol"]},
  {code: "AMO", label: "Amos", aliases: ["amos", "amo"]},
  {code: "OBA", label: "Obadiah", aliases: ["obadiah", "obad", "oba"]},
  {code: "JON", label: "Jonah", aliases: ["jonah", "jon"]},
  {code: "MIC", label: "Micah", aliases: ["micah", "mic"]},
  {code: "NAM", label: "Nahum", aliases: ["nahum", "nah", "nam"]},
  {code: "HAB", label: "Habakkuk", aliases: ["habakkuk", "hab"]},
  {code: "ZEP", label: "Zephaniah", aliases: ["zephaniah", "zeph", "zep"]},
  {code: "HAG", label: "Haggai", aliases: ["haggai", "hag"]},
  {code: "ZEC", label: "Zechariah", aliases: ["zechariah", "zech", "zec"]},
  {code: "MAL", label: "Malachi", aliases: ["malachi", "mal"]},
  {code: "MAT", label: "Matthew", aliases: ["matthew", "matt", "mat", "mt"]},
  {code: "MRK", label: "Mark", aliases: ["mark", "mrk", "mk"]},
  {code: "LUK", label: "Luke", aliases: ["luke", "luk", "lk"]},
  {code: "JHN", label: "John", aliases: ["john", "jhn", "jn"]},
  {code: "ACT", label: "Acts", aliases: ["acts", "act"]},
  {code: "ROM", label: "Romans", aliases: ["romans", "rom"]},
  {code: "1CO", label: "1 Corinthians", aliases: ["1 corinthians", "1 cor", "1co", "i corinthians", "first corinthians"]},
  {code: "2CO", label: "2 Corinthians", aliases: ["2 corinthians", "2 cor", "2co", "ii corinthians", "second corinthians"]},
  {code: "GAL", label: "Galatians", aliases: ["galatians", "gal"]},
  {code: "EPH", label: "Ephesians", aliases: ["ephesians", "eph"]},
  {code: "PHP", label: "Philippians", aliases: ["philippians", "phil", "php"]},
  {code: "COL", label: "Colossians", aliases: ["colossians", "col"]},
  {code: "1TH", label: "1 Thessalonians", aliases: ["1 thessalonians", "1 thess", "1 thes", "1th", "i thessalonians", "first thessalonians"]},
  {code: "2TH", label: "2 Thessalonians", aliases: ["2 thessalonians", "2 thess", "2 thes", "2th", "ii thessalonians", "second thessalonians"]},
  {code: "1TI", label: "1 Timothy", aliases: ["1 timothy", "1 tim", "1ti", "i timothy", "first timothy"]},
  {code: "2TI", label: "2 Timothy", aliases: ["2 timothy", "2 tim", "2ti", "ii timothy", "second timothy"]},
  {code: "TIT", label: "Titus", aliases: ["titus", "tit"]},
  {code: "PHM", label: "Philemon", aliases: ["philemon", "phlm", "phm"]},
  {code: "HEB", label: "Hebrews", aliases: ["hebrews", "heb"]},
  {code: "JAS", label: "James", aliases: ["james", "jas", "jm"]},
  {code: "1PE", label: "1 Peter", aliases: ["1 peter", "1 pet", "1pe", "i peter", "first peter"]},
  {code: "2PE", label: "2 Peter", aliases: ["2 peter", "2 pet", "2pe", "ii peter", "second peter"]},
  {code: "1JN", label: "1 John", aliases: ["1 john", "1 jn", "1jn", "i john", "first john"]},
  {code: "2JN", label: "2 John", aliases: ["2 john", "2 jn", "2jn", "ii john", "second john"]},
  {code: "3JN", label: "3 John", aliases: ["3 john", "3 jn", "3jn", "iii john", "third john"]},
  {code: "JUD", label: "Jude", aliases: ["jude", "jud"]},
  {code: "REV", label: "Revelation", aliases: ["revelation", "revelations", "rev"]},
];

const BOOK_LOOKUP = buildBookLookup_();
const BOOK_KEYS = Object.keys(BOOK_LOOKUP).sort((a, b) => b.length - a.length);

function buildBookLookup_() {
  const lookup = {};

  BOOKS.forEach((book) => {
    book.aliases.forEach((alias) => {
      lookup[normalizeReferenceInput_(alias)] = book.code;
    });
  });

  return lookup;
}

function normalizeReferenceInput_(value) {
  return String(value || "")
      .toLowerCase()
      .replace(/[.]/g, "")
      .replace(/[–—]/g, "-")
      .replace(/\s+/g, " ")
      .trim();
}

function parseReferenceInput_(value) {
  const cleanedReference = String(value || "")
      .replace(/[–—]/g, "-")
      .replace(/\(([^)]*)\)\s*$/g, "")
      .replace(/\s+/g, " ")
      .trim();

  if (!cleanedReference) return null;

  const normalizedReference = normalizeReferenceInput_(cleanedReference);

  for (const bookKey of BOOK_KEYS) {
    if (normalizedReference !== bookKey &&
      !normalizedReference.startsWith(bookKey + " ")) {
      continue;
    }

    const remainder = normalizedReference.slice(bookKey.length).trim();
    const chapterMatch = remainder.match(/^(\d+)/);
    if (!chapterMatch) return null;

    return {
      book: BOOK_LOOKUP[bookKey],
      chapter: chapterMatch[1],
      displayReference: cleanedReference,
    };
  }

  return null;
}

function normalizeVersionId_(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 2692;
}

const PREFERENCE_KEY = "central-reader-translation";
const TRANSLATIONS = {ESV: "English Standard Version"};
// These are links to the publisher-hosted reading experience. Do not
// request these editions from Central's API until cleared for in-app use.
const BIBLE_LINKS = {NLT: 116, CSB: 1713, NKJV: 114, KJV: 1, NET: 107};

function ExternalChapters({book, chapter}) {
  if (!validLocation({book, chapter}, CHAPTERS)) return null;
  const name = BOOKS.find((item) => item.code === book).label;
  return (
    <details className="cp-bible-links">
      <summary>Read {name} {chapter} on Bible.com</summary>
      <div>
        {Object.entries(BIBLE_LINKS).map(([code, id]) => (
          <a key={code} data-analytics-ignore="" target="_blank" rel="noopener noreferrer"
            aria-label={`Open ${name} ${chapter} in ${code} on Bible.com`}
            href={`https://www.bible.com/bible/${id}/${book}.${chapter}.${code}`}>{code} ↗</a>
        ))}
      </div>
    </details>
  );
}

function loadPreference() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFERENCE_KEY));
    return {
      recent: Array.isArray(saved?.recent) ? saved.recent.slice(0, 3) : [],
      language: typeof saved?.language === "string" && saved.language || "en",
      version: Object.prototype.hasOwnProperty.call(TRANSLATIONS, saved?.version) ? saved.version : "",
      youVersionId: Number.isSafeInteger(saved?.youVersionId) && saved.youVersionId > 0 ?
        saved.youVersionId : null,
    };
  } catch {
    return {};
  }
}

function ChapterText({version, book, chapter}) {
  const [passage, setPassage] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    const query = new URLSearchParams({version, book, chapter});
    const unavailable = `We couldn’t load ${version}. Try again or choose another translation.`;
    async function load() {
      try {
        const response = await fetch(`/api/bible-chapter?${query}`, {
          signal: request.signal,
          cache: "no-store",
        });
        const data = await response.json();
        if (request.signal.aborted) return;
        if (!response.ok || !Array.isArray(data.verses) || !data.verses.length) {
          setError({
            message: typeof data.error === "string" && data.error || unavailable,
            limit: data.code === "ESV_DISPLAY_LIMIT",
          });
          return;
        }
        setPassage(data);
      } catch {
        if (!request.signal.aborted) setError({message: unavailable});
      }
    }
    load();
    return () => request.abort();
  }, [version, book, chapter, attempt]);

  if (error) {
    return (
      <div className="cp-chapter-status" role="alert">
        <p>{error.message}</p>
        {error.limit ? (
          <a data-analytics-ignore="" href={`https://www.esv.org/${encodeURIComponent(BOOKS.find((b) => b.code === book).label + " " + chapter)}/`}
            target="_blank" rel="noopener noreferrer">Read on ESV.org</a>
        ) : (
          <button type="button" onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}>Try again</button>
        )}
      </div>
    );
  }
  if (!passage) return <div className="cp-chapter-status" role="status">Loading {version}…</div>;

  const reference = `${BOOKS.find((item) => item.code === book).label} ${chapter} (${version})`;
  return (
    <article data-nosnippet="" translate="no" className="cp-chapter-text" tabIndex={0} aria-label={reference}>
      <h3>{reference}</h3>
      <p>{passage.verses.map(({number, text}, index) => (
        <span key={index}><sup>{number}</sup> {text} </span>
      ))}</p>
      <footer>
        {passage.copyright}{" "}
        {version === "ESV" && <a href="https://www.esv.org/" target="_blank" rel="noopener noreferrer">ESV.org</a>}
        {" · "}<a href="/terms#esv-copyright" target="_blank" rel="noopener noreferrer">Copyright</a>
      </footer>
    </article>
  );
}

function ChapterReader({openPicker, version, book, chapter, setBook, setChapter}) {
  const index = BOOKS.findIndex((item) => item.code === book);
  const limit = CHAPTERS[book];
  function move(step) {
    const next = Number(chapter) + step;
    if (next > limit || next < 1) {
      const adjacent = BOOKS[index + step]?.code;
      if (!adjacent) return;
      setBook(adjacent);
      setChapter(step > 0 ? "1" : String(CHAPTERS[adjacent]));
    } else {
      setChapter(String(next));
    }
  }

  return (
    <div className="cp-chapter">
      <div className="cp-chapter-nav">
        <button type="button" aria-label="Previous chapter" disabled={index === 0 && Number(chapter) === 1}
          onClick={() => move(-1)}>‹</button>
        <select aria-label="Book" value={book} onChange={(event) => {
          setBook(event.target.value);
          setChapter("1");
        }}>
          {BOOKS.map(({code, label}) => <option key={code} value={code}>{label}</option>)}
        </select>
        <select aria-label="Chapter" value={chapter} onChange={(event) => setChapter(event.target.value)}>
          {Array.from({length: limit}, (_, i) => <option key={i}>{i + 1}</option>)}
        </select>
        <button type="button" aria-label="Next chapter"
          disabled={index === BOOKS.length - 1 && Number(chapter) === limit}
          onClick={() => move(1)}>›</button>
        <button type="button" className="cp-version-trigger" aria-label="Change Bible version"
          disabled={!openPicker} onClick={openPicker}>{version}</button>
      </div>
      <ChapterText key={`${version}:${book}:${chapter}`} version={version} book={book} chapter={chapter} />
    </div>
  );
}

function ScriptureReader({appKey, reference, versionId, title, helperText, theme, everyday, container}) {
  const [initial] = useState(() =>
    readPosition({everyday, container, reference}, CHAPTERS) ||
    (!everyday && parseReferenceInput_(reference)));
  const [book, setBook] = useState(initial?.book || DEFAULT_BOOK);
  const [chapter, setChapter] = useState(() => {
    const n = Number(initial?.chapter);
    return n > 0 && n <= CHAPTERS[book] ? String(n) : DEFAULT_CHAPTER;
  });
  const [preference, setPreference] = useState(loadPreference);
  const version = preference.version || "";
  const resolvedTheme = theme === "dark" ? "dark" : "light";

  useEffect(() => {
    savePosition({everyday, container, reference}, {book, chapter}, CHAPTERS);
  }, [everyday, container, reference, book, chapter]);

  function remember(change) {
    const next = {...preference, ...change};
    setPreference(next);
    try {
      localStorage.setItem(PREFERENCE_KEY, JSON.stringify(next));
    } catch {
      // Storage may be disabled. The current reader still keeps the choice.
    }
  }

  const [pickerOpen, setPickerOpen] = useState(false);
  const id = preference.youVersionId || normalizeVersionId_(versionId);
  const active = version || id;
  const recent = [...new Set([active, ...(preference.recent || [])])].slice(0, 3);
  function openPicker() { setPickerOpen(true); }

  function choose(next, language) {
    setPickerOpen(false);
    if (next === active) return;
    const external = typeof next === "string";
    // Some YouVersion editions also include introductions and additional books.
    if (external && !validLocation({book, chapter}, CHAPTERS)) {
      if (!CHAPTERS[book]) setBook(DEFAULT_BOOK);
      setChapter(DEFAULT_CHAPTER);
    }
    remember({
      version: external ? next : "",
      youVersionId: external ? id : next,
      language,
      recent: [next, ...recent.filter(value => value !== next)].slice(0, 3),
    });
  }

  const reader = (
    <div className="yv-reader-host">
      {version ? (
        <ChapterReader {...{version, book, chapter, setBook, setChapter, openPicker: appKey ? openPicker : null}} />
      ) : appKey ? (
        <div className="yv-reader-frame">
          <BibleReader.Root
            defaultBook={book}
            defaultChapter={chapter}
            versionId={id}
            onBookChange={setBook}
            onChapterChange={setChapter}
            onVersionChange={next => choose(next, preference.language || "en")}
            onVersionPickerPress={openPicker}
            background={resolvedTheme}
            fontSize={16}
            lineHeight={1.65}
          >
            <BibleReader.Toolbar border="bottom" />
            <BibleReader.Content />
          </BibleReader.Root>
        </div>
      ) : (
        <FallbackReader title={title} reference={reference}
          message="YouVersion is unavailable.">
          <button type="button" onClick={() => choose("ESV", "en")}>Read ESV</button>
        </FallbackReader>
      )}
    </div>
  );

  return (
    <div className="yv-reader-shell">
      {helperText && <p className="yv-reader-copy">{helperText}</p>}
      {appKey ? (
        <YouVersionProvider appKey={appKey} theme={resolvedTheme}>
          {reader}
          {pickerOpen && <BiblePicker initialLanguage={preference.language || "en"}
            theme={resolvedTheme} {...{recent, active, choose}} dismiss={() => setPickerOpen(false)} />}
        </YouVersionProvider>
      ) : reader}
      <ExternalChapters book={book} chapter={chapter} />
    </div>
  );
}

function FallbackReader({reference, title, helperText, message, children}) {
  return (
    <div className="yv-reader-shell">
      {helperText ? (
        <p className="yv-reader-copy">{helperText}</p>
      ) : null}

      <div className="yv-reader-fallback">
        {title ? <strong>{title}</strong> : null}
        {reference ? <p>{reference}</p> : null}
        <p>{message}</p>
        {children}
      </div>
    </div>
  );
}

export function mountYouVersionReader(container, options) {
  if (!container) {
    return function() {};
  }

  const root = createRoot(container);

  root.render(<ScriptureReader {...options} container={container} />);

  return function() {
    root.unmount();
  };
}
