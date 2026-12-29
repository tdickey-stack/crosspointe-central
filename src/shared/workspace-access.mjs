const permissions = new Set(["view", "propose", "edit", "approve", "admin"]);
const legacyAccess = {
  annualPlanner: "planner",
  planner: "studio",
  studio: "settings",
};

function normalizePermission(value) {
  const permission = String(value ?? "").trim().toLowerCase();
  return permissions.has(permission) ? permission : "none";
}

export function workspacePermission(pageAccess, key) {
  if (!pageAccess || typeof pageAccess !== "object") return "none";
  if (Object.hasOwn(pageAccess, key)) return normalizePermission(pageAccess[key]);
  const legacyKey = legacyAccess[key];
  return legacyKey ? workspacePermission(pageAccess, legacyKey) : "none";
}

export function canOpenCentralAdmin(user, profile) {
  if (profile?.active !== true || !Object.values(profile.pageAccess || {}).some(
      value => normalizePermission(value) !== "none",
  )) return false;
  const email = String(user?.email ?? "").trim().toLowerCase();
  return email.endsWith("@crosspointe.tv") || email === "tylerdickey17@gmail.com";
}
