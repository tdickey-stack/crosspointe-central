export const ESV = {id: "ESV", abbreviation: "ESV", title: "English Standard Version", language_tag: "en"};

export function versionGroups(versions, language, recent, search) {
  const query = search.trim().toLowerCase();
  const rows = versions.filter(v => Number.isSafeInteger(v.id) && v.id > 0 &&
    v.language_tag === language);
  if (language === "en") rows.push(ESV);
  const matches = rows.filter(v =>
    [v.abbreviation, v.localized_abbreviation, v.title, v.localized_title]
        .some(value => value?.toLowerCase().includes(query)));
  const featured = language === "en" && !query ? ["ESV", 2692, 111] : [];
  const remaining = matches.filter(v => !recent.includes(v.id));
  return {
    recent: recent.map(id => matches.find(v => v.id === id)).filter(Boolean),
    featured: featured.map(id => remaining.find(v => v.id === id)).filter(Boolean),
    others: remaining.filter(v => !featured.includes(v.id))
        .sort((a, b) => (a.localized_title || a.title).localeCompare(b.localized_title || b.title)),
  };
}
