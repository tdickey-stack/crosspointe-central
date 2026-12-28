// Sunday tabs share an in-memory location for a single sermon only.
const sundayPositions = new WeakMap();
const key = "central-everyday-bible-position-v1";

export function validLocation({book, chapter} = {}, counts) {
  return typeof book === "string" && Object.hasOwn(counts, book) &&
    typeof chapter === "string" && /^[1-9]\d{0,2}$/.test(chapter) &&
    Number(chapter) <= counts[book];
}

export function readPosition({everyday, container, reference}, counts) {
  try {
    const saved = everyday ? JSON.parse(localStorage.getItem(key)) :
      sundayPositions.get(container);
    if (!saved || (!everyday && saved.reference !== reference) ||
        !validLocation(saved, counts)) return null;
    return {book: saved.book, chapter: saved.chapter};
  } catch {
    return null;
  }
}

export function savePosition({everyday, container, reference}, location, counts) {
  if (!validLocation(location, counts)) return;
  const {book, chapter} = location;
  if (!everyday) {
    if (container) sundayPositions.set(container, {reference, book, chapter});
    return;
  }
  try {
    localStorage.setItem(key, JSON.stringify({book, chapter}));
  } catch {
    // Reading also works when browser storage is unavailable.
  }
}
