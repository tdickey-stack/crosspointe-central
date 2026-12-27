import {Temporal} from "temporal-polyfill";

const CENTRAL_TIME_ZONE = "America/Chicago";
const MATCH_WINDOW = 10 * 60 * 1000;
const centralDateTime = new Intl.DateTimeFormat("en-US", {
  timeZone:CENTRAL_TIME_ZONE, timeZoneName:"short", month:"short", day:"numeric", year:"numeric",
  hour:"numeric", minute:"2-digit",
});

export const reelPlatforms = {facebook:"Facebook", instagram:"Instagram"};
export const minCaptionLength = 10;
export const maxCaptionLength = 2200;
export const scheduledTime = value => centralDateTime.format(new Date(value));
export const matchingWindowEnded = (scheduledAt, now = Date.now()) => Date.parse(scheduledAt) + MATCH_WINDOW < now;

export function planRequest({platforms, caption, localTime, videoId}, now = Date.now()) {
  if (!videoId) throw new Error("Choose the YouTube video you want to link.");
  if (!platforms.length) throw new Error("Choose Facebook, Instagram or both.");
  if (caption.trim().replace(/\s+/g, " ").length < minCaptionLength || caption.length > maxCaptionLength) {
    throw new Error("Enter the full Reel caption using 10 to 2,200 characters.");
  }
  let time;
  try {
    time = Temporal.PlainDateTime.from(localTime).toZonedDateTime(CENTRAL_TIME_ZONE, {disambiguation:"reject"});
  } catch {
    throw new Error("Choose a valid date and time in Central time. Some times are unavailable during daylight saving changes.");
  }
  if (time.epochMilliseconds <= now) throw new Error("Choose a future Reel publish time.");
  return {action:"plan", platforms, caption, videoId, scheduledAt:new Date(time.epochMilliseconds).toISOString()};
}
