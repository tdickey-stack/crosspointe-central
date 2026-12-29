import React, {useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {createRoot} from "react-dom/client";
import {usePassage, useVersion, useVerses} from "@youversion/platform-react-hooks";
import {BibleReader, BibleTextView, YouVersionProvider} from "@youversion/platform-react-ui";

import {BiblePicker} from "./bible-picker.jsx";
import {BOOKS} from "../functions/scripture.js";
import {
  chapterReference, fetchPassage, passagePreference, passageSections,
  readPassagePreference, savePassagePreference,
} from "./passage-reader.mjs";
import CHAPTERS from "../functions/bible-chapters.json";
import {readPosition, savePosition, validLocation} from "./bible-position.mjs";
import "./youversion-reader.css";

const DEFAULT_BOOK = "GEN";
const DEFAULT_CHAPTER = "1";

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

function ChapterText({version, book, chapter, label, sections, page}) {
  const [chapters, setChapters] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const bookName = BOOKS.find(item => item.code === book).label;
  const reference = label || bookName + " " + chapter;

  useEffect(() => {
    const request = new AbortController();
    const visible = page != null ? [sections[page]] : sections || [{book, chapter}];
    fetchPassage({sections: visible, version, signal: request.signal}).then(data => {
      if (!request.signal.aborted) setChapters(data);
    }).catch(reason => {
      if (!request.signal.aborted) setError(reason);
    });
    return () => request.abort();
  }, [version, book, chapter, sections, page, attempt]);

  if (error) {
    return (
      <div className="cp-chapter-status" role="alert">
        <p>{error.message}</p>
        {error.limit ? (
          <a data-analytics-ignore="" href={`https://www.esv.org/${encodeURIComponent(reference)}/`}
            target="_blank" rel="noopener noreferrer">Read on ESV.org</a>
        ) : (
          <button type="button" onClick={() => {
            setError(null);
            setAttempt(attempt + 1);
          }}>Try again</button>
        )}
      </div>
    );
  }
  if (!chapters) return <div className="cp-chapter-status" role="status">Loading {version}…</div>;

  return (
    <article data-nosnippet="" translate="no" className="cp-chapter-text"
      tabIndex={label ? undefined : 0} aria-label={`${reference} (${version})`}>
      {!label && <h3>{reference} ({version})</h3>}
      {chapters.map(row => (
        <React.Fragment key={row.chapter}>
          {chapters.length > 1 && <h3>{bookName} {row.chapter}</h3>}
          <p>{row.verses.map(({number, text}, index) => (
            <span key={index}><sup>{number}</sup> {text} </span>
          ))}</p>
        </React.Fragment>
      ))}
      <footer>
        {chapters[0].copyright}{" "}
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

export function ScriptureReader({appKey, reference, versionId, title, helperText, theme, everyday, container}) {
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

function EsvPassage({passage}) {
  const [sections] = useState(() => passageSections(passage));
  const [index, setIndex] = useState(0);
  const nav = useRef(null);
  // In short books, a multi-chapter excerpt can exceed the ESV half-book
  // limit. Use the same single-chapter display as the regular reader there.
  const paged = sections.length > 1 && CHAPTERS[passage.book] < sections.length * 4;
  return <>
    {paged && (
      <div className="cp-passage-pages" ref={nav} role="group" aria-label="Chapters in this passage">
        {sections.map(({chapter}, i) => <button key={chapter} type="button"
          aria-current={i === index ? "page" : undefined} onClick={() => setIndex(i)}>
          {passage.bookName} {chapter}
        </button>)}
      </div>
    )}
    <ChapterText key={index} version="ESV" book={passage.book}
      label={passage.label} sections={sections} page={paged ? index : null} />
    {paged && index < sections.length - 1 && (
      <button type="button" className="cp-passage-next" onClick={() => {
        setIndex(index + 1);
        nav.current.querySelectorAll("button")[index + 1].focus();
      }}>Continue to {passage.bookName} {sections[index + 1].chapter} →</button>
    )}
  </>;
}

function SdkPassageError({retry}) {
  return <div className="cp-chapter-status" role="alert">
    <p>We couldn’t load this passage. Try again or choose another translation.</p>
    <button type="button" onClick={retry}>Try again</button>
  </div>;
}

function SdkChapter({section, versionId, theme}) {
  const needsIndex = !chapterReference(section);
  const index = useVerses(versionId, section.book, section.chapter, {enabled: needsIndex});
  const reference = chapterReference(section, index.verses?.data);
  if (needsIndex && index.loading) return <div role="status">Loading verses…</div>;
  if (!reference || index.error || index.verses?.next_page_token) {
    return <SdkPassageError retry={index.refetch} />;
  }
  return <SdkVerses {...{reference, versionId, theme}} />;
}

function SdkVerses({reference, versionId, theme}) {
  const state = usePassage({versionId, usfm: reference});
  if (state.error || (!state.loading && !state.passage?.content)) {
    return <SdkPassageError retry={state.refetch} />;
  }
  return <BibleTextView {...{reference, versionId, theme}} passageState={state}
    fontSize={18} lineHeight={1.75} showVerseNumbers renderNotes={false} />;
}

function SdkPassage({passage, versionId, theme}) {
  const {version, error, loading, refetch} = useVersion(versionId);
  if (loading) return <div className="cp-chapter-status" role="status">Loading translation…</div>;
  if (error || !version) return <SdkPassageError retry={refetch} />;
  return (
    <article className="cp-chapter-text" data-nosnippet="" translate="no"
      aria-label={passage.label + " (" + version.abbreviation + ")"}>
      {passageSections(passage).map(section => (
        <React.Fragment key={section.chapter}>
          {passage.endChapter !== passage.chapter && <h3>{passage.bookName} {section.chapter}</h3>}
          <div dir="auto" lang={version.language_tag}>
            <SdkChapter {...{section, versionId, theme}} />
          </div>
        </React.Fragment>
      ))}
      <footer>
        {version.copyright || version.localized_title || version.title}{" "}
        {/^https?:\/\//i.test(version.publisher_url) &&
          <a data-analytics-ignore="" href={version.publisher_url} target="_blank"
            rel="noopener noreferrer">Publisher</a>}
        <div>Provided by <a data-analytics-ignore="" href="https://www.bible.com/"
          target="_blank" rel="noopener noreferrer">YouVersion</a></div>
      </footer>
    </article>
  );
}

// The devotional and passage are separate screens. Open the SDK picker only
// on demand, without mounting a second reader or changing the Bible position.
function usePassageEdition(appKey) {
  const [preference, setPreference] = useState(readPassagePreference);
  const edition = appKey ? preference : passagePreference();
  function change(id, language, abbreviation) {
    if (id !== edition.id) {
      setPreference(savePassagePreference({id, language, abbreviation, recent: edition.recent}));
    }
  }
  return {edition, change};
}

function PassagePicker({appKey, theme, edition, change}) {
  const [open, setOpen] = useState(false);
  const {id, abbreviation, language, recent} = edition;
  if (!appKey) return <span className="cp-passage-translation">{abbreviation}</span>;
  const resolvedTheme = theme === "dark" ? "dark" : "light";
  return <>
    <button type="button" className="cp-passage-translation" aria-haspopup="dialog"
      aria-label={`Change Bible translation, currently ${abbreviation}`} onClick={() => setOpen(true)}>
      <bdi>{abbreviation}</bdi>
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none"
        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 6l4 4 4-4"/>
      </svg>
    </button>
    {open && createPortal(
      <YouVersionProvider appKey={appKey} theme={resolvedTheme}>
        <BiblePicker initialLanguage={language} theme={resolvedTheme} active={id}
          recent={recent} choose={(...args) => {
            setOpen(false);
            change(...args);
          }} dismiss={() => setOpen(false)} />
      </YouVersionProvider>, document.body)}
  </>;
}

export function PassageTranslation({appKey, theme}) {
  const selection = usePassageEdition(appKey);
  return <PassagePicker {...{appKey, theme}} {...selection} />;
}

export function PassageReader({appKey, passage, theme}) {
  const selection = usePassageEdition(appKey);
  const {id} = selection.edition;
  const resolvedTheme = theme === "dark" ? "dark" : "light";
  return <div className="cp-passage">
    <div className="cp-passage-heading">
      <h2>{passage.label}</h2>
      <PassagePicker {...{appKey, theme}} {...selection} />
    </div>
    {id === "ESV" ? <EsvPassage key={passage.code} passage={passage} /> : (
      <YouVersionProvider appKey={appKey} theme={resolvedTheme}>
        <SdkPassage key={id + ":" + passage.code} versionId={id}
          passage={passage} theme={resolvedTheme} />
      </YouVersionProvider>
    )}
  </div>;
}
