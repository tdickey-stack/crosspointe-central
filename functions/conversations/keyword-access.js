// Shared by Central Admin, the workspace clients and the API. Legacy profiles
// used Planner access. An explicit value (including "none") always replaces it.
export function getKeywordManagerPageAccess_(pages) {
  if (!pages || typeof pages !== "object") return "none";
  for (const key of ["keywordManager", "planner", "studio", "settings"]) {
    if (Object.hasOwn(pages, key)) {
      const value = pages[key];
      return ["view", "propose", "edit", "approve", "admin"].includes(value) ?
        value : "none";
    }
  }
  return "none";
}

export function canEditKeywords(pages) {
  return ["edit", "approve", "admin"].includes(
      getKeywordManagerPageAccess_(pages));
}
