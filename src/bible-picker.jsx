import React, {useEffect, useRef, useState} from "react";
import {useLanguages, useOrganizations, useVersions} from "@youversion/platform-react-hooks";
import {ESV, versionGroups} from "./bible-versions.mjs";

function LanguageList({onChoose, search, language}) {
  const {languages, loading: loadingNames, error: nameError, refetch: retryNames} = useLanguages({fields: ["id", "display_names"], page_size: "*"});
  const {versions, error, loading, refetch} = useVersions("*", undefined, {
    fields: ["id", "language_tag"], page_size: "*",
  });
  const names = new Map(languages?.data.map(l => [l.id, l.display_names]));
  const tags = new Set(["en", ...(versions?.data || []).map(v => v.language_tag).filter(Boolean)]);
  const choices = [...tags].map(id => ({
    id, label: names.get(id)?.en || (id === "en" ? "English" : id), local: names.get(id)?.[id],
  })).filter(l => [l.label, l.local, l.id].some(s => s?.toLowerCase().includes(search.trim().toLowerCase())))
      .sort((a, b) => a.label.localeCompare(b.label));
  return <>
    {choices.map(({id, label, local}) => (
      <button key={id} type="button" aria-pressed={language === id} onClick={() => onChoose(id)}>
        {label} {local !== label && <small>{local}</small>}
      </button>
    ))}
    {(loading || loadingNames) && <p role="status">Loading languages…</p>}
    {error && <button type="button" onClick={refetch}>Retry loading languages</button>}
    {nameError && <button type="button" onClick={retryNames}>Retry loading language names</button>}
    {!loading && !loadingNames && !nameError && !error && !choices.length && <p role="status">No languages found.</p>}
  </>;
}

function VersionList({language, search, recent, active, choose}) {
  const {versions, loading, error, refetch} = useVersions(language);
  const groups = versionGroups(versions?.data || [], language, recent, search);
  const {organizations} = useOrganizations((versions?.data || []).map(v => v.organization_id));
  function row(v) {
    const publisher = v === ESV ? "Crossway" : organizations.get(v.organization_id)?.name;
    return (
      <button key={v.id} type="button" aria-pressed={v.id === active} onClick={() => choose(v.id, language, v.localized_abbreviation || v.abbreviation)}>
        <strong>{v.localized_abbreviation || v.abbreviation}</strong>
        <span>{publisher && <small>{publisher}</small>}{v.localized_title || v.title}</span>
      </button>
    );
  }
  return <>
    {!!groups.recent.length && <><h3>Recently Used Versions</h3>{groups.recent.map(row)}</>}
    {!!groups.featured.length && <><h3>Featured Versions</h3>{groups.featured.map(row)}</>}
    {!!groups.others.length && <><h3>All Versions</h3>{groups.others.map(row)}</>}
    {loading && <p role="status">Loading versions…</p>}
    {error && <button type="button" onClick={refetch}>Retry loading YouVersion translations</button>}
    {!loading && !error && !groups.recent.length && !groups.featured.length && !groups.others.length &&
      <p role="status">No versions found. Try another name or language.</p>}
  </>;
}

export function BiblePicker({initialLanguage, dismiss, theme, ...props}) {
  const dialog = useRef(null);
  const list = useRef(null);
  const [language, setLanguage] = useState(initialLanguage);
  const [languages, setLanguages] = useState(false);
  const [search, setSearch] = useState("");
  function changePanel(showLanguages) {
    setSearch("");
    setLanguages(showLanguages);
  }
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  const title = languages ? "Select Language" : "Bible Versions";
  return (
    <dialog ref={dialog} className="cp-versions" data-theme={theme} aria-label={title}
      onCancel={dismiss} onClick={event => { if (event.target === dialog.current) dismiss(); }}>
      <div>
        <header>
          {languages && <button type="button" aria-label="Back to Bible versions" onClick={() => changePanel(false)}>‹</button>}
          <h2>{title}</h2>
          {!languages && <button type="button" aria-label="Select language" onClick={() => changePanel(true)}>
            {language === "en" ? "English" : language.toUpperCase()} ⌄
          </button>}
          <button type="button" aria-label="Close" onClick={dismiss}>×</button>
        </header>
        <div ref={list} className="cp-version-list" key={language + languages}>
          {languages ? <LanguageList {...{language, search}} onChoose={id => {
            setLanguage(id);
            changePanel(false);
          }} /> : <VersionList {...{language, search, ...props}} />}
        </div>
        <footer>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>
          </svg>
          <input type="search" placeholder="Search" aria-label={languages ? "Search languages" : "Search versions"}
            value={search} onChange={e => { list.current.scrollTop = 0; setSearch(e.target.value); }} />
        </footer>
      </div>
    </dialog>
  );
}
