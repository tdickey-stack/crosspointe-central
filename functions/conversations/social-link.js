// Keep the editor's character savings in sync with the delivered URL.
// A lowercase prefix separates social codes from uppercase SMS keywords.
export const linkPrefix = "https://central.crosspointe.tv/k/";
export const socialExample = linkPrefix + "•••••••••";

export function socialSavings(url) {
  return typeof url === "string" && !url.startsWith(linkPrefix) ?
    Math.max(0, url.length - socialExample.length) : 0;
}
